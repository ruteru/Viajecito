import { WebSocket, WebSocketServer } from 'ws';
import { DRIVER_FIELDS, BA, CREDS, DEST, kycFor, makeEnv, random, T0 } from '../p2p/testkit';
import { Writer, concat, toHex, utf8 } from '../p2p/bytes';
import { sign } from '../p2p/crypto';
import {
  MeshRouter,
  MemoryHub,
  ViajecitoNode,
  PublicStore,
  buildRelayInfo,
  encodeRecord,
  newIdentity,
  verifyRecord,
} from '../p2p';
import { METHOD, TIMING } from '../core';
import {
  C_CAST,
  C_JOIN,
  C_SEND,
  MultiCarrier,
  R_HELLO,
  RelayCarrier,
  RelayHub,
  RelaySet,
  ROLE,
  WS_OPTIONS,
  attachRelay,
  callerCells,
  cellsAround,
  encodeJoin,
  helloMessage,
  isAllowedRelayEndpoint,
  listenerCells,
  operatorBucket,
  selectRelays,
  wsClientSocket,
} from './index';
import { MemoryNet } from './memorySocket';

const rand = () => 0.5;
const SECRETS = ['GOMEZ', 'PEREZ', 'ANA MARIA', 'JUAN', '30123456', '20111222'];
const contains = (hay, needle) => Buffer.from(hay).includes(Buffer.from(needle));

function relay(net, url, hubOpts = {}) {
  const identity = newIdentity(random);
  const hub = new RelayHub({ identity, ...hubOpts });
  net.listen(url, hub);
  return { identity, hub, url, pubHex: toHex(identity.pub) };
}
const carrier = (net, { url = 'wss://r1', role, cells, expected = null, id = random(16) }) =>
  new RelayCarrier({
    url,
    openSocket: (u) => net.connect(u),
    id,
    role,
    cells,
    expectedRelayPub: expected,
  });

describe('area cells', () => {
  it('a rider announces one cell, a driver on duty listens in nine', () => {
    expect(callerCells(-34.6, -58.38)).toHaveLength(1);
    const l = listenerCells(-34.6, -58.38);
    expect(l).toHaveLength(9);
    expect(l).toContain(callerCells(-34.6, -58.38)[0]);
    expect(cellsAround(callerCells(0, 0)[0], 1).length).toBeLessThanOrEqual(9);
    expect(new Set(l).size).toBe(9);
  });
});

describe('a relay is a dumb pipe with rooms', () => {
  it('callers see the listeners of their cell and nothing else; listeners learn callers only when called; riders never see each other', () => {
    const net = new MemoryNet();
    relay(net, 'wss://r1');
    const driver = carrier(net, { role: ROLE.LISTENER, cells: listenerCells(BA.lat, BA.lng) });
    const rider = carrier(net, { role: ROLE.CALLER, cells: callerCells(BA.lat, BA.lng) });
    const rider2 = carrier(net, { role: ROLE.CALLER, cells: callerCells(BA.lat, BA.lng) });
    const farRider = carrier(net, { role: ROLE.CALLER, cells: callerCells(-31.4, -64.2) }); // Cordoba
    net.flush();
    expect(rider.neighbors()).toEqual([driver.addr]);
    expect(rider2.neighbors()).toEqual([driver.addr]);
    expect(farRider.neighbors()).toEqual([]);
    expect(driver.neighbors()).toEqual([]); // nobody has spoken yet
    expect(rider.neighbors()).not.toContain(rider2.addr);

    const got = [];
    driver.onMessage((b, from) => got.push([toHex(b), from]));
    rider.send(driver.addr, Uint8Array.of(1, 2, 3));
    net.flush();
    expect(got).toEqual([['010203', rider.addr]]);
    expect(driver.neighbors()).toEqual([rider.addr]); // introduced when it spoke
    expect(driver.neighbors()).not.toContain(rider2.addr);

    const back = [];
    rider.onMessage((b) => back.push(toHex(b)));
    driver.send(rider.addr, Uint8Array.of(9));
    net.flush();
    expect(back).toEqual(['09']);
  });

  it('forwards bytes untouched and an observer of the relay learns nothing but sizes and timing', () => {
    const net = new MemoryNet();
    relay(net, 'wss://r1');
    const seen = [];
    net.tap((b) => seen.push(b));
    const d = carrier(net, { role: ROLE.LISTENER, cells: listenerCells(BA.lat, BA.lng) });
    const r = carrier(net, { role: ROLE.CALLER, cells: callerCells(BA.lat, BA.lng) });
    net.flush();
    const payload = random(1000);
    const got = [];
    d.onMessage((b) => got.push(b));
    r.send(d.addr, payload);
    net.flush();
    expect(got[0]).toEqual(payload);
    expect(seen.some((b) => contains(b, payload))).toBe(true); // it carried it verbatim, and did not need to understand it
  });

  it('refuses unknown or duplicate ids, malformed joins, too many cells and a first frame that is not a join', () => {
    const net = new MemoryNet();
    const { hub } = relay(net, 'wss://r1');
    const id = random(16);
    const a = carrier(net, { role: ROLE.CALLER, cells: callerCells(BA.lat, BA.lng), id });
    net.flush();
    const dup = carrier(net, { role: ROLE.CALLER, cells: callerCells(BA.lat, BA.lng), id });
    const closed = [];
    dup.onClose((r) => closed.push(r));
    net.flush();
    expect(closed).toEqual(['CLOSED']);
    expect(a.closed).toBe(false);

    const raw = (frame) => {
      const s = net.connect('wss://r1');
      let isClosed = false;
      s.onclose = () => (isClosed = true);
      s.onopen = () => s.send(frame);
      net.flush();
      return isClosed;
    };
    expect(raw(Uint8Array.of(0x42, 1, 2))).toBe(true); // not a JOIN
    expect(
      raw(
        encodeJoin({
          id: random(16),
          role: ROLE.CALLER,
          cells: Array.from({ length: 10 }, (_, i) => i),
        }),
      ),
    ).toBe(true); // 10 cells
    expect(raw(encodeJoin({ id: random(16), role: 9, cells: [1] }))).toBe(true);
    expect(raw(encodeJoin({ id: random(16), role: ROLE.CALLER, cells: [0xffffffff] }))).toBe(true); // not a real cell
    expect(raw(new Uint8Array(80_000))).toBe(true); // oversized
    expect(hub.stats.rejected).toBeGreaterThanOrEqual(5);
  });

  it('cannot be used to reach phones you were not introduced to', () => {
    const net = new MemoryNet();
    const { hub } = relay(net, 'wss://r1');
    const a = carrier(net, { role: ROLE.CALLER, cells: callerCells(BA.lat, BA.lng) });
    const b = carrier(net, { role: ROLE.CALLER, cells: callerCells(BA.lat, BA.lng) });
    net.flush();
    const got = [];
    b.onMessage((x) => got.push(x));
    // a talks to b by id (callers never see each other): the relay refuses to forward
    a.peers.add(b.addr);
    a.send(b.addr, Uint8Array.of(1));
    net.flush();
    expect(got).toEqual([]);
    expect(hub.stats.dropped).toBeGreaterThan(0);
  });

  it('rate limits a client that floods, and disconnects it if it keeps going', () => {
    const net = new MemoryNet();
    let now = 0;
    const { hub } = relay(net, 'wss://r1', {
      nowMs: () => now,
      limits: { burst: 20, perSecond: 5, maxStrikes: 10 },
    });
    const flooder = carrier(net, { role: ROLE.CALLER, cells: callerCells(BA.lat, BA.lng) });
    const closed = [];
    flooder.onClose((r) => closed.push(r));
    net.flush();
    for (let i = 0; i < 200; i++) flooder.broadcast(Uint8Array.of(i));
    net.flush();
    expect(hub.stats.dropped).toBeGreaterThanOrEqual(10); // each excess frame is dropped...
    expect(closed).toEqual(['CLOSED']); // ...and after 10 strikes the flooder is disconnected
    expect(hub.stats.rejected).toBe(1);
  });

  it('tells the others when a phone leaves', () => {
    const net = new MemoryNet();
    relay(net, 'wss://r1');
    const d = carrier(net, { role: ROLE.LISTENER, cells: listenerCells(BA.lat, BA.lng) });
    const r = carrier(net, { role: ROLE.CALLER, cells: callerCells(BA.lat, BA.lng) });
    net.flush();
    const gone = [];
    r.onPeerGone((p) => gone.push(p));
    d.leave();
    net.flush();
    expect(gone).toEqual([d.addr]);
    expect(r.neighbors()).toEqual([]);
  });
});

describe('the relay is identified by its KEY, so DNS never has to be trusted', () => {
  it('connects when the pinned key matches and exposes the key when none was pinned', () => {
    const net = new MemoryNet();
    const r1 = relay(net, 'wss://r1');
    const ok = carrier(net, { role: ROLE.CALLER, cells: [1], expected: r1.identity.pub });
    const tofu = carrier(net, { role: ROLE.CALLER, cells: [1] });
    net.flush();
    expect(ok.ready && ok.relayKey).toBe(r1.pubHex);
    expect(tofu.relayKey).toBe(r1.pubHex);
  });

  it('refuses a server that answers on the right name with the wrong key (a hijacked or spoofed domain)', () => {
    const net = new MemoryNet();
    relay(net, 'wss://relay.example.org'); // the impostor, now sitting at the name we were told to use
    const honest = newIdentity(random); // the key we pinned
    const c = carrier(net, {
      url: 'wss://relay.example.org',
      role: ROLE.CALLER,
      cells: [1],
      expected: honest.pub,
    });
    const reasons = [];
    c.onClose((r) => reasons.push(r));
    net.flush();
    expect(reasons).toEqual(['RELAY_KEY_MISMATCH']);
    expect(c.ready).toBe(false);
    expect(c.neighbors()).toEqual([]);
  });

  it("a recorded HELLO cannot be replayed to another client: the proof covers that client's id", () => {
    const net = new MemoryNet();
    const real = newIdentity(random);
    const victimId = random(16);
    const recorded = concat(Uint8Array.of(R_HELLO), real.pub, sign(real, helloMessage(victimId)));
    net.listen('wss://evil', {
      accept: (sock) => ({ receive: () => sock.send(recorded), closed: () => {} }),
    });
    const c = carrier(net, {
      url: 'wss://evil',
      role: ROLE.CALLER,
      cells: [1],
      expected: real.pub,
    });
    const reasons = [];
    c.onClose((r) => reasons.push(r));
    net.flush();
    expect(reasons).toEqual(['BAD_HELLO']);
  });
});

// ---- two people find each other and ride, through a relay, with no DNS and no server logic -----------------------------

function phone(net, { role, cells, fields, env, relays }) {
  const id = newIdentity(random);
  const sessionId = random(16);
  const set = new RelaySet({
    id: sessionId,
    role,
    cells,
    openSocket: (u) => net.connect(u),
    candidates: () =>
      relays.map((r) => ({ operator: r.pubHex, endpoint: r.url, source: 'bootstrap' })),
    nowSec: env.nowSec,
    rand,
    count: relays.length,
  });
  set.fill();
  const router = new MeshRouter({
    carrier: set.multi,
    nowSec: env.nowSec,
    admission: env.admission(),
  });
  const node = new ViajecitoNode({
    ...kycFor(id, { fields }),
    identity: id,
    carrier: router,
    random,
    nowSec: env.nowSec,
  });
  return { id, set, router, node };
}

function driveATrip(net, a) {
  const { rider, driver } = a;
  driver.node.driverPolicy = { acceptedMethods: [1, 2, 3], prepayPct: 0 };
  driver.node.onRideRequest = (h) => driver.node.offer(h, CREDS);
  let offer;
  rider.node.onOffer = (o) => (offer = o);
  let ds;
  driver.node.onSession = (s) => (ds = s);
  net.flush();
  rider.node.requestRide(BA);
  net.flush();
  const rs = rider.node.accept(offer, { pickup: BA, dropoff: DEST });
  net.flush();
  ds.proposeFare({ amountPesos: 5000, method: METHOD.CASH, timing: TIMING.ON_ARRIVAL });
  net.flush();
  rs.acceptFare();
  net.flush();
  ds.submitPin(rs.pin);
  net.flush();
  rs.observePlate('AB123CD');
  const gate = rs.tryStart({
    observedPlate: 'AB123CD',
    trustedContacts: [{ name: 'Mama', phone: '+5491155550000' }],
  });
  net.flush();
  return { rs, ds, gate };
}

describe('two people find each other and take a trip through a relay', () => {
  it('works end to end: discovery, admission, identity, fare, start, trip, record', () => {
    const env = makeEnv();
    const net = new MemoryNet();
    const r1 = relay(net, 'wss://relay.one.example.org');
    const seen = [];
    net.tap((b) => seen.push(b));
    const driver = phone(net, {
      role: ROLE.LISTENER,
      cells: listenerCells(BA.lat, BA.lng),
      fields: DRIVER_FIELDS,
      env,
      relays: [r1],
    });
    const rider = phone(net, {
      role: ROLE.CALLER,
      cells: callerCells(BA.lat, BA.lng),
      env,
      relays: [r1],
    });
    net.flush();
    expect(rider.router.neighbors()).toEqual([driver.set.multi.addr]); // found, and admitted as an official build

    const { rs, ds, gate } = driveATrip(net, { rider, driver });
    expect(gate).toEqual({ ok: true });
    expect(rs.state).toBe('ACTIVE');
    expect(ds.state).toBe('ACTIVE');
    ds.location(BA.lat, BA.lng);
    rs.end();
    net.flush();
    const v = verifyRecord(rs.exportRecord());
    expect(v.ok).toBe(true);

    // what the relay operator could have logged: no names, document numbers, plates, photos or locations in clear
    const logged = seen.reduce((n, b) => n + b.length, 0);
    expect(logged).toBeGreaterThan(1000);
    for (const frame of seen) {
      for (const s of SECRETS.concat(['AB123CD'])) expect(contains(frame, s)).toBe(false);
      expect(contains(frame, rs.peerIdentity.photo)).toBe(false);
    }
    expect(contains(encodeRecord(rs.exportRecord()), 'PEREZ')).toBe(false);
  });

  it('a rider with no driver in its cell finds nobody, and a driver in another city never hears it', () => {
    const env = makeEnv();
    const net = new MemoryNet();
    const r1 = relay(net, 'wss://relay.one.example.org');
    const cordoba = phone(net, {
      role: ROLE.LISTENER,
      cells: listenerCells(-31.4, -64.2),
      fields: DRIVER_FIELDS,
      env,
      relays: [r1],
    });
    const rider = phone(net, {
      role: ROLE.CALLER,
      cells: callerCells(BA.lat, BA.lng),
      env,
      relays: [r1],
    });
    net.flush();
    expect(rider.router.neighbors()).toEqual([]);
    const heard = [];
    cordoba.node.onRideRequest = (h) => heard.push(h);
    rider.node.requestRide(BA); // broadcast to nobody
    net.flush();
    expect(heard).toEqual([]);
  });
});

describe('several independent relays: losing one loses nothing', () => {
  it('keeps the trip alive when a relay dies, and replaces it with another independent one', () => {
    const env = makeEnv();
    const net = new MemoryNet();
    const A = relay(net, 'wss://relay.a-one.example.org');
    const B = relay(net, 'wss://relay.b-two.example.net');
    const C = relay(net, 'wss://relay.c-three.example.com');
    const mk = (role, cells, fields) => {
      const id = newIdentity(random);
      const set = new RelaySet({
        id: random(16),
        role,
        cells,
        openSocket: (u) => net.connect(u),
        candidates: () =>
          [A, B, C].map((r) => ({ operator: r.pubHex, endpoint: r.url, source: 'bootstrap' })),
        nowSec: env.nowSec,
        rand,
        count: 2,
      });
      set.fill();
      const router = new MeshRouter({
        carrier: set.multi,
        nowSec: env.nowSec,
        admission: env.admission(),
      });
      const node = new ViajecitoNode({
        ...kycFor(id, { fields }),
        identity: id,
        carrier: router,
        random,
        nowSec: env.nowSec,
      });
      return { id, set, router, node };
    };
    const driver = mk(ROLE.LISTENER, listenerCells(BA.lat, BA.lng), DRIVER_FIELDS);
    const rider = mk(ROLE.CALLER, callerCells(BA.lat, BA.lng));
    net.flush();
    expect(rider.set.status()).toMatchObject({ relays: 2, degraded: false });
    expect(rider.set.status().endpoints).toEqual([A.url, B.url]);

    const { rs, ds } = driveATrip(net, { rider, driver });
    expect(rs.state).toBe('ACTIVE');

    net.kill(A.url); // one of the two relays goes down in the middle of the trip
    net.flush();
    expect(rider.set.status().endpoints.sort()).toEqual([B.url, C.url].sort()); // C replaced A
    expect(rider.set.failures.get(A.url).count).toBe(1);
    net.flush();

    ds.location(BA.lat + 0.001, BA.lng); // still flows, over B
    net.flush();
    expect(rs.theirs.entries.some((e) => e.body[0] === 1)).toBe(true);
    expect(rs.state).toBe('ACTIVE');
  });

  it('warns (degraded) when all the relays it can find belong to one operator', () => {
    const env = makeEnv();
    const net = new MemoryNet();
    const only = relay(net, 'wss://relay.one.example.org');
    const set = new RelaySet({
      id: random(16),
      role: ROLE.CALLER,
      cells: [1],
      openSocket: (u) => net.connect(u),
      candidates: () => [{ operator: only.pubHex, endpoint: only.url, source: 'bootstrap' }],
      nowSec: env.nowSec,
      rand,
      count: 3,
    });
    set.fill();
    net.flush();
    expect(set.status()).toMatchObject({ relays: 1, degraded: true });
  });

  it('a peer reachable through two relays is one neighbour, and survives losing either', () => {
    const net = new MemoryNet();
    const A = relay(net, 'wss://relay.a-one.example.org');
    const B = relay(net, 'wss://relay.b-two.example.net');
    const id = random(16);
    const multi = new MultiCarrier(toHex(id));
    for (const r of [A, B])
      multi.add(
        carrier(net, { url: r.url, role: ROLE.CALLER, cells: callerCells(BA.lat, BA.lng), id }),
      );
    const did = random(16);
    for (const r of [A, B])
      carrier(net, {
        url: r.url,
        role: ROLE.LISTENER,
        cells: listenerCells(BA.lat, BA.lng),
        id: did,
      });
    const ups = [];
    multi.onPeerUp((p) => ups.push(p));
    const gone = [];
    multi.onPeerGone((p) => gone.push(p));
    net.flush();
    expect(multi.neighbors()).toEqual([toHex(did)]);
    expect(ups).toHaveLength(1); // not twice
    net.kill(A.url);
    net.flush();
    expect(gone).toEqual([]); // still reachable through B
    net.kill(B.url);
    net.flush();
    expect(gone).toEqual([toHex(did)]);
  });
});

describe('choosing relays', () => {
  it('accepts wss only; plain ws only to localhost in development; nothing with credentials', () => {
    expect(isAllowedRelayEndpoint('wss://relay.example.org')).toBe(true);
    expect(isAllowedRelayEndpoint('wss://relay.example.org:8443/ws')).toBe(true);
    expect(isAllowedRelayEndpoint('ws://relay.example.org')).toBe(false);
    expect(isAllowedRelayEndpoint('ws://localhost:8080')).toBe(false);
    expect(isAllowedRelayEndpoint('ws://localhost:8080', { allowLocalDev: true })).toBe(true);
    expect(isAllowedRelayEndpoint('ws://evil.example.org', { allowLocalDev: true })).toBe(false);
    expect(isAllowedRelayEndpoint('wss://user:pass@relay.example.org')).toBe(false);
    expect(isAllowedRelayEndpoint('https://relay.example.org')).toBe(false);
    expect(isAllowedRelayEndpoint('not a url')).toBe(false);
    expect(isAllowedRelayEndpoint('wss://relay.example.org:99999')).toBe(false);
  });

  it('buckets by registrable domain, including .com.ar', () => {
    expect(operatorBucket('wss://a.relay.example.org')).toBe('example.org');
    expect(operatorBucket('wss://relay.coop.com.ar')).toBe('coop.com.ar');
    expect(operatorBucket('wss://10.20.30.40:8443')).toBe('10.20');
  });

  const cand = (name, source = 'gossip', operator = `op-${name}`) => ({
    operator,
    endpoint: `wss://relay.${name}.org`,
    source,
  });

  it('prefers pinned over bootstrap over gossip, and never picks two relays of the same operator or domain', () => {
    const candidates = [
      cand('g1'),
      cand('g2'),
      cand('b1', 'bootstrap'),
      cand('p1', 'pinned'),
      { ...cand('g3'), operator: 'op-p1', endpoint: 'wss://x.p1.org' },
    ];
    const { chosen } = selectRelays({ candidates, count: 3, nowSec: T0, rand });
    expect(chosen.map((c) => c.endpoint)).toEqual([
      'wss://relay.p1.org',
      'wss://relay.b1.org',
      'wss://relay.g1.org',
    ]);
    expect(new Set(chosen.map((c) => c.operator)).size).toBe(3);
  });

  it('reports degraded when it cannot find two independent operators', () => {
    expect(selectRelays({ candidates: [cand('a')], count: 3, nowSec: T0, rand }).degraded).toBe(
      true,
    );
    expect(
      selectRelays({ candidates: [cand('a'), cand('b')], count: 3, nowSec: T0, rand }).degraded,
    ).toBe(false);
    expect(selectRelays({ candidates: [], count: 3, nowSec: T0, rand })).toEqual({
      chosen: [],
      degraded: true,
    });
    const sameOwner = [cand('a', 'gossip', 'same'), { ...cand('b'), operator: 'same' }];
    expect(selectRelays({ candidates: sameOwner, count: 3, nowSec: T0, rand }).chosen).toHaveLength(
      1,
    );
  });

  it('backs off from failing relays exponentially and skips ones already connected', () => {
    const failures = new Map([['wss://relay.a.org', { count: 2, lastAt: T0 }]]);
    const c = [cand('a'), cand('b')];
    expect(
      selectRelays({ candidates: c, count: 2, failures, nowSec: T0 + 30, rand }).chosen.map(
        (x) => x.operator,
      ),
    ).toEqual(['op-b']);
    expect(
      selectRelays({ candidates: c, count: 2, failures, nowSec: T0 + 120 + 1, rand }).chosen,
    ).toHaveLength(2); // 30 * 2^2 = 120 s
    expect(
      selectRelays({
        candidates: c,
        count: 2,
        exclude: new Set(['wss://relay.b.org']),
        nowSec: T0,
        rand,
      }).chosen.map((x) => x.operator),
    ).toEqual(['op-a']);
  });

  it('ignores candidates with endpoints it would never connect to', () => {
    const bad = [
      { operator: null, endpoint: 'ws://plain.example.org', source: 'gossip' },
      cand('ok'),
    ];
    expect(selectRelays({ candidates: bad, count: 3, nowSec: T0, rand }).chosen).toHaveLength(1);
  });
});

describe('relay announcements travel as signed public items', () => {
  const today = () => new Date(T0 * 1000).toISOString().slice(0, 10);

  it('are signed by the relay key, newest per endpoint wins, forged ones are refused', () => {
    const op = newIdentity(random);
    const store = new PublicStore(() => T0);
    const frame = buildRelayInfo(op, 'wss://relay.example.org', 'AMBA', today());
    expect(store.add(frame)).toBe('new');
    expect(store.add(frame)).toBe('dup');
    expect(store.relays()).toEqual([
      {
        operator: toHex(op.pub),
        endpoint: 'wss://relay.example.org',
        region: 'AMBA',
        since: today(),
      },
    ]);
    const forged = Uint8Array.from(frame);
    forged[forged.length - 1] ^= 1;
    expect(store.add(forged)).toBe('invalid');
    // an announcement for a different endpoint or a different region does not replace the other endpoint
    store.add(buildRelayInfo(op, 'wss://relay2.example.org', 'AMBA', today()));
    expect(store.relays()).toHaveLength(2);
  });

  it('expire after 30 days unless refreshed', () => {
    const op = newIdentity(random);
    const store = new PublicStore(() => T0);
    store.add(buildRelayInfo(op, 'wss://relay.example.org', 'AMBA', today()));
    expect(store.relays()).toHaveLength(1);
    store.nowSec = () => T0 + 31 * 86_400;
    expect(store.relays()).toEqual([]);
  });

  it('replicate between phones, so discovery bootstraps itself once you reach anyone', () => {
    const env = makeEnv();
    const hub = new MemoryHub({ fullMesh: false });
    const a = new MeshRouter({
      carrier: hub.join('a'),
      nowSec: env.nowSec,
      admission: env.admission(),
    });
    const b = new MeshRouter({
      carrier: hub.join('b'),
      nowSec: env.nowSec,
      admission: env.admission(),
    });
    hub.connect('a', 'b');
    hub.flush();
    const op = newIdentity(random);
    a.publish(buildRelayInfo(op, 'wss://relay.example.org', 'AMBA', today()));
    hub.flush();
    expect(b.store.relays().map((r) => r.endpoint)).toEqual(['wss://relay.example.org']);
  });
});

describe('over real WebSockets', () => {
  const eventually = async (fn, ms = 3000) => {
    const end = Date.now() + ms;
    while (Date.now() < end) {
      if (fn()) return;
      await new Promise((r) => setTimeout(r, 10));
    }
    throw new Error('timed out waiting');
  };
  let wss;
  let url;
  let relayId;
  const sockets = [];
  beforeAll(async () => {
    relayId = newIdentity(random);
    wss = new WebSocketServer({ port: 0, host: '127.0.0.1', ...WS_OPTIONS });
    attachRelay(wss, new RelayHub({ identity: relayId }));
    await new Promise((r) => wss.on('listening', r));
    url = `ws://127.0.0.1:${wss.address().port}`;
  });
  afterAll(async () => {
    sockets.forEach((c) => c.leave());
    await new Promise((r) => wss.close(r));
  });
  const open = wsClientSocket(WebSocket);
  const real = (o) => {
    const c = new RelayCarrier({ url, openSocket: open, id: random(16), ...o });
    sockets.push(c);
    return c;
  };

  it('two phones meet through a real relay and exchange bytes', async () => {
    const d = real({
      role: ROLE.LISTENER,
      cells: listenerCells(BA.lat, BA.lng),
      expectedRelayPub: relayId.pub,
    });
    const r = real({
      role: ROLE.CALLER,
      cells: callerCells(BA.lat, BA.lng),
      expectedRelayPub: relayId.pub,
    });
    await eventually(() => d.ready && r.ready && r.neighbors().length === 1);
    const got = [];
    d.onMessage((b, from) => got.push([toHex(b), from]));
    r.send(d.addr, Uint8Array.of(7, 8, 9));
    await eventually(() => got.length === 1);
    expect(got).toEqual([['070809', r.addr]]);
    const back = [];
    r.onMessage((b) => back.push(toHex(b)));
    d.send(r.addr, random(500));
    await eventually(() => back.length === 1);
  });

  it('a real socket to a server with the wrong key is refused', async () => {
    const c = real({ role: ROLE.CALLER, cells: [5], expectedRelayPub: newIdentity(random).pub });
    const reasons = [];
    c.onClose((x) => reasons.push(x));
    await eventually(() => reasons.length === 1);
    expect(reasons).toEqual(['RELAY_KEY_MISMATCH']);
  });

  it('a whole trip runs over real sockets', async () => {
    const env = makeEnv();
    const mk = (role, cells, fields) => {
      const id = newIdentity(random);
      const c = real({ role, cells, id: random(16), expectedRelayPub: relayId.pub });
      const router = new MeshRouter({ carrier: c, nowSec: env.nowSec, admission: env.admission() });
      const node = new ViajecitoNode({
        ...kycFor(id, { fields }),
        identity: id,
        carrier: router,
        random,
        nowSec: env.nowSec,
      });
      return { id, c, router, node };
    };
    const driver = mk(ROLE.LISTENER, listenerCells(BA.lat, BA.lng), DRIVER_FIELDS);
    const rider = mk(ROLE.CALLER, callerCells(BA.lat, BA.lng));
    await eventually(() => rider.router.neighbors().length === 1);
    driver.node.driverPolicy = { acceptedMethods: [1, 2, 3], prepayPct: 0 };
    driver.node.onRideRequest = (h) => driver.node.offer(h, CREDS);
    let offer;
    rider.node.onOffer = (o) => (offer = o);
    let ds;
    driver.node.onSession = (s) => (ds = s);
    rider.node.requestRide(BA);
    await eventually(() => offer);
    const rs = rider.node.accept(offer, { pickup: BA, dropoff: DEST });
    await eventually(() => ds && rs.identityVerified && ds.identityVerified);
    expect(rs.peerIdentity.fullName).toBe('JUAN PEREZ');
    expect(ds.peerIdentity.fullName).toBe('ANA MARIA GOMEZ');
    ds.location(BA.lat, BA.lng);
    await eventually(() => rs.theirs.entries.some((e) => e.body[0] === 1));
  });
});

// keep the unused protocol constants referenced so a rename is caught here
expect([C_JOIN, C_SEND, C_CAST].length).toBe(3);
void Writer;
void utf8;
