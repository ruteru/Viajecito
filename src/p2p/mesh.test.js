import { DRIVER_FIELDS, kycFor, makeEnv, random, T0 } from './testkit';
import { METHOD, TIMING } from '../core';
import {
  MemoryHub,
  MeshRouter,
  ViajecitoNode,
  Writer,
  buildRelayInfo,
  newIdentity,
  toHex,
  verifyRecord,
  MAX_PER_SIGNER,
  T_DATA,
} from './index';

const CREDS = {
  name: 'Juan Pérez',
  plate: 'AB123CD',
  licenseClass: 'D1',
  vehicleType: 1,
  make: 'TOYOTA',
  model: 'COROLLA',
  licenseExpires: '2027-12-31',
  vtvExpires: '2027-12-31',
  insuranceExpires: '2027-12-31',
};
const BA = { lat: -34.6037, lng: -58.3816 };
const DEST = { lat: -34.5875, lng: -58.4305 };
const CONTACTS = [{ name: 'Mamá', phone: '+5491155550000' }];

const contains = (hay, needle) => {
  outer: for (let i = 0; i + needle.length <= hay.length; i++) {
    for (let j = 0; j < needle.length; j++) if (hay[i + j] !== needle[j]) continue outer;
    return true;
  }
  return false;
};

/** Build a partial-mesh network. `edges` like ['R-A','A-B','B-D']. Names starting with R/D get a full node. */
function mesh(edges, { riders = ['R'], drivers = ['D'] } = {}) {
  const hub = new MemoryHub({ fullMesh: false });
  const clock = { t: T0 };
  const nowSec = () => clock.t;
  const env = makeEnv({ clock });
  const wire = [];
  hub.tap((b, from, to) => wire.push({ b, from, to }));
  const names = [...new Set(edges.flatMap((e) => e.split('-')))];
  const routers = {};
  for (const n of names) {
    routers[n] = new MeshRouter({ carrier: hub.join(n), nowSec, admission: env.admission() });
  }
  for (const e of edges) hub.connect(...e.split('-'));
  hub.flush(); // neighbours prove their builds to each other

  const ids = {};
  const nodes = {};
  const sessions = {};
  const offers = {};
  for (const n of [...riders, ...drivers]) {
    ids[n] = newIdentity(random);
    nodes[n] = new ViajecitoNode({
      ...kycFor(ids[n], { fields: drivers.includes(n) ? DRIVER_FIELDS : undefined }),
      identity: ids[n],
      carrier: routers[n],
      random,
      nowSec,
    });
  }
  for (const r of riders) {
    offers[r] = [];
    nodes[r].onOffer = (o) => offers[r].push(o);
    nodes[r].onSession = (s) => (sessions[r] = s);
  }
  for (const d of drivers) {
    nodes[d].driverPolicy = { acceptedMethods: [1, 2, 3], prepayPct: 0 }; // payment rules: payments.test.js
    nodes[d].onRideRequest = (h) => nodes[d].offer(h, CREDS);
    nodes[d].onSession = (s) => (sessions[d] = s);
  }
  return { env, hub, clock, wire, routers, nodes, ids, sessions, offers };
}

function trip(w, rider, driver) {
  w.nodes[rider].requestRide(BA);
  w.hub.flush();
  const offer = w.offers[rider].find((o) => toHex(o.driverPub) === toHex(w.ids[driver].pub));
  w.nodes[rider].accept(offer, { pickup: BA, dropoff: DEST });
  w.hub.flush();
  return { rs: w.sessions[rider], ds: w.sessions[driver] };
}

function start({ rs, ds }, w) {
  ds.proposeFare({ amountPesos: 5000, method: METHOD.CASH, timing: TIMING.ON_ARRIVAL });
  w.hub.flush();
  rs.acceptFare();
  w.hub.flush();
  ds.submitPin(rs.pin);
  w.hub.flush();
  rs.observePlate('AB123CD');
  const g = rs.tryStart({
    observedPlate: 'AB123CD',
    trustedContacts: CONTACTS,
  });
  w.hub.flush();
  return g;
}

describe('private trip over relays that learn nothing', () => {
  it('works through two relays; relays keep only an opaque circuit', () => {
    const w = mesh(['R-A', 'A-B', 'B-D']);
    const t = trip(w, 'R', 'D');
    expect(t.ds).toBeDefined();
    expect(start(t, w)).toEqual({ ok: true });
    for (let i = 0; i < 15; i++) {
      w.clock.t += 5;
      t.ds.location(BA.lat + i * 1e-4, BA.lng);
    }
    w.hub.flush();
    t.rs.end();
    w.hub.flush();
    expect(t.rs.state).toBe('ENDED');
    expect(verifyRecord(t.rs.exportRecord()).ok).toBe(true);
    expect(verifyRecord(t.ds.exportRecord()).ok).toBe(true);

    // The relays carried the trip but hold no trip data: only "rider is behind R, driver behind B".
    const tripHex = toHex(t.rs.tripId);
    expect(w.routers.A.circuits.get(tripHex)).toMatchObject({ riderSide: 'R', driverSide: 'B' });
    expect(w.routers.B.circuits.get(tripHex)).toMatchObject({ riderSide: 'A', driverSide: 'D' });
    expect(w.routers.A.stats.relayed).toBeGreaterThan(15);

    // Everything every hop ever saw: no names, plates, identity keys, exact locations.
    const enc = new TextEncoder();
    const exact = new Writer()
      .i32(Math.round(BA.lat * 1e5))
      .i32(Math.round(BA.lng * 1e5))
      .finish();
    const secrets = [enc.encode('AB123CD'), enc.encode('Juan'), w.ids.R.pub, w.ids.D.pub, exact];
    for (const { b } of w.wire) for (const s of secrets) expect(contains(b, s)).toBe(false);
  });

  it('a request travels at most 4 hops', () => {
    const near = mesh(['R-A', 'A-B', 'B-C', 'C-D']); // driver 4 hops away
    near.nodes.R.requestRide(BA);
    near.hub.flush();
    expect(near.offers.R.length).toBe(1);

    const far = mesh(['R-A', 'A-B', 'B-C', 'C-E', 'E-D']); // 5 hops away
    far.nodes.R.requestRide(BA);
    far.hub.flush();
    expect(far.offers.R.length).toBe(0);
  });

  it('floods do not loop on a ring', () => {
    const w = mesh(['R-A', 'A-B', 'B-C', 'C-A', 'C-D']);
    w.nodes.R.requestRide(BA);
    w.hub.flush();
    const requests = w.wire.filter((x) => x.b[0] === 0x20);
    expect(requests.length).toBeLessThanOrEqual(2 * 5); // each node forwards a request once
    expect(w.offers.R.length).toBe(1);
  });

  it('many trips share the same relays without crossing', () => {
    const w = mesh(['R1-A', 'R2-A', 'A-B', 'B-D1', 'B-D2'], {
      riders: ['R1', 'R2'],
      drivers: ['D1', 'D2'],
    });
    const t1 = trip(w, 'R1', 'D1');
    const t2 = trip(w, 'R2', 'D2');
    expect(w.offers.R1.length).toBe(2); // both drivers answered each rider
    expect(start(t1, w)).toEqual({ ok: true });
    expect(start(t2, w)).toEqual({ ok: true });
    t1.ds.location(BA.lat, BA.lng);
    t2.ds.location(BA.lat + 0.01, BA.lng);
    w.hub.flush();
    expect(t1.rs.theirs.entries.some((e) => e.body[0] === 1)).toBe(true);
    expect(t2.rs.theirs.entries.some((e) => e.body[0] === 1)).toBe(true);
    expect(w.routers.B.circuits.get(toHex(t1.rs.tripId)).driverSide).toBe('D1');
    expect(w.routers.B.circuits.get(toHex(t2.rs.tripId)).driverSide).toBe('D2');
    expect(verifyRecord(t1.rs.exportRecord()).driver.pub).toBe(toHex(w.ids.D1.pub));
    expect(verifyRecord(t2.rs.exportRecord()).driver.pub).toBe(toHex(w.ids.D2.pub));
  });

  it('a stranger cannot inject frames into someone else’s circuit', () => {
    const w = mesh(['R-A', 'A-B', 'B-D', 'X-A']);
    w.routers.X = w.routers.X; // attacker is just a neighbour of relay A
    const t = trip(w, 'R', 'D');
    start(t, w);
    const before = w.routers.A.stats.dropped;
    const bogus = new Writer()
      .u8(T_DATA)
      .raw(t.rs.tripId)
      .varint(1)
      .raw(new Uint8Array(20))
      .finish();
    w.hub.peers.get('X'); // X has a carrier via hub; send through its router
    w.routers.X.send('A', bogus);
    w.hub.flush();
    expect(w.routers.A.stats.dropped).toBe(before + 1);
    expect(t.ds.state).toBe('ACTIVE');
  });

  it('circuits are forgotten after the trip goes idle', () => {
    const w = mesh(['R-A', 'A-B', 'B-D']);
    const t = trip(w, 'R', 'D');
    start(t, w);
    t.rs.end();
    w.hub.flush();
    w.clock.t += 2000;
    w.routers.A._sweep(true);
    expect(w.routers.A.circuits.size).toBe(0);
  });
});

describe('liveness through relays', () => {
  it('keep-alives hold a quiet trip together', () => {
    const w = mesh(['R-A', 'A-B', 'B-D']);
    const t = trip(w, 'R', 'D');
    start(t, w);
    for (let i = 0; i < 20; i++) {
      w.clock.t += 10; // 200 s of silence from the humans
      w.nodes.R.tick();
      w.nodes.D.tick();
      w.hub.flush();
    }
    expect(t.rs.state).toBe('ACTIVE');
    expect(t.ds.state).toBe('ACTIVE');
    expect(t.rs.mine.entries.length).toBeLessThan(10); // pings are not recorded
  });

  it('a dead relay is detected by silence and flagged as an incident', () => {
    const w = mesh(['R-A', 'A-B', 'B-D']);
    const t = trip(w, 'R', 'D');
    start(t, w);
    w.routers.B.leave();
    expect(t.rs.state).toBe('ACTIVE'); // the peer is not our neighbour: no instant signal
    for (let i = 0; i < 6; i++) {
      w.clock.t += 10;
      w.nodes.R.tick();
      w.nodes.D.tick();
      w.hub.flush();
    }
    expect(t.rs.state).toBe('PEER_LOST');
    expect(t.rs.incident).toBe(true);
    expect(t.ds.state).toBe('PEER_LOST');
  });
});

describe('public data replicated on every phone', () => {
  // the only public data is the announcement of a relay: nothing about people travels in it
  const relay = (operator = newIdentity(random), endpoint = 'wss://relay.example.org') =>
    buildRelayInfo(operator, endpoint, 'AMBA', '2026-12-21');

  it('an announcement published anywhere reaches every node, and late joiners catch up', () => {
    const w = mesh(['R-A', 'A-B', 'B-D', 'B-E']);
    expect(w.routers.A.publish(relay())).toBe('new');
    w.hub.flush();
    for (const n of ['R', 'A', 'B', 'D', 'E']) expect(w.routers[n].store.ids().length).toBe(1);

    const late = new MeshRouter({
      carrier: w.hub.join('LATE'),
      nowSec: () => w.clock.t,
      admission: w.env.admission(),
    });
    w.hub.connect('LATE', 'E');
    w.hub.flush();
    expect(late.store.ids().length).toBe(1);
  });

  it('forged or tampered items are not stored nor forwarded', () => {
    const w = mesh(['R-A', 'A-B', 'B-D']);
    const bad = Uint8Array.from(relay());
    bad[bad.length - 1] ^= 1;
    expect(w.routers.A.publish(bad)).toBe('invalid');
    w.routers.R.send('A', bad); // arriving from the network, not from us
    w.hub.flush();
    expect(w.routers.B.store.ids().length).toBe(0);
  });

  it('one signer cannot fill everyone’s storage', () => {
    const w = mesh(['R-A', 'A-B'], { riders: [], drivers: [] });
    const operator = newIdentity(random);
    for (let i = 0; i < MAX_PER_SIGNER + 20; i++) {
      w.routers.A.publish(relay(operator, `wss://relay-${i}.example.org`));
    }
    w.hub.flush();
    expect(w.routers.A.store.ids().length).toBe(MAX_PER_SIGNER);
    expect(w.routers.B.store.ids().length).toBe(MAX_PER_SIGNER);
  });

  it('relays are discoverable network-wide, and nothing about a person is ever public', () => {
    const w = mesh(['R-A', 'A-B'], { riders: [], drivers: [] });
    const operator = newIdentity(random);
    w.routers.B.publish(relay(operator));
    w.hub.flush();
    expect(w.routers.R.store.relays()).toEqual([
      {
        operator: toHex(operator.pub),
        endpoint: 'wss://relay.example.org',
        region: 'AMBA',
        since: '2026-12-21',
      },
    ]);
    expect(w.routers.R.store.revokedBy).toBeUndefined(); // there is no list of banned people to consult
  });
});
