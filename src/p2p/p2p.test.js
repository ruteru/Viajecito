import { DRIVER_FIELDS, kycFor, makeEnv, random, T0 } from './testkit';
import { METHOD, TIMING } from '../core';
import { buildRequest, parseRequest } from './codec';
import {
  MemoryHub,
  ViajecitoNode,
  decodeRecord,
  encodeRecord,
  newIdentity,
  openSealed,
  seal,
  toHex,
  verifyRecord,
  areaCell,
  cellsAreNear,
  Reader,
  Writer,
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

function world() {
  const hub = new MemoryHub();
  const clock = { t: T0 };
  const nowSec = () => clock.t;
  const env = makeEnv({ clock });
  const wire = [];
  hub.tap((b) => wire.push(b));

  const riderId = newIdentity(random);
  const driverId = newIdentity(random);
  const rider = new ViajecitoNode({
    ...kycFor(riderId),
    identity: riderId,
    carrier: hub.join('rider'),
    random,
    nowSec,
    admission: env.admission(),
  });
  const driver = new ViajecitoNode({
    ...kycFor(driverId, { fields: DRIVER_FIELDS }),
    identity: driverId,
    carrier: hub.join('driver'),
    random,
    nowSec,
    admission: env.admission(),
  });
  driver.driverPolicy = { acceptedMethods: [1, 2, 3], prepayPct: 0 }; // payment rules are tested in payments.test.js

  const w = { env, hub, clock, wire, riderId, driverId, rider, driver, offers: [] };
  rider.onOffer = (o) => w.offers.push(o);
  driver.onRideRequest = (h) => driver.offer(h, CREDS);
  driver.onSession = (s) => (w.driverSession = s);
  return w;
}

/** Runs the handshake and returns both sessions. */
function connect(w) {
  w.rider.requestRide(BA);
  w.hub.flush();
  w.hub.flush();
  w.riderSession = w.rider.accept(w.offers[0], { pickup: BA, dropoff: DEST });
  w.hub.flush();
  return w;
}

const contains = (hay, needle) => {
  outer: for (let i = 0; i + needle.length <= hay.length; i++) {
    for (let j = 0; j < needle.length; j++) if (hay[i + j] !== needle[j]) continue outer;
    return true;
  }
  return false;
};

function startTrip(w, { plate = 'AB123CD' } = {}) {
  // The fare is agreed before the trip (SAF-091): the driver proposes, the rider accepts exactly that.
  w.driverSession.proposeFare({
    amountPesos: 5000,
    method: METHOD.CASH,
    timing: TIMING.ON_ARRIVAL,
  });
  w.hub.flush();
  w.riderSession.acceptFare();
  w.hub.flush();
  w.driverSession.submitPin(w.riderSession.pin);
  w.hub.flush();
  w.riderSession.observePlate(plate);
  const gate = w.riderSession.tryStart({
    observedPlate: plate,
    trustedContacts: CONTACTS,
  });
  w.hub.flush();
  return gate;
}

describe('crypto primitives', () => {
  it('sealed box opens only for the recipient and detects tampering', () => {
    const me = newIdentity(random);
    const other = newIdentity(random);
    const aad = Uint8Array.of(1, 2, 3);
    const { blob } = seal(me.pub, Uint8Array.of(9, 9, 9), aad, random);
    expect(Array.from(openSealed(me, blob, aad).plaintext)).toEqual([9, 9, 9]);
    expect(() => openSealed(other, blob, aad)).toThrow();
    expect(() => openSealed(me, blob, Uint8Array.of(7))).toThrow();
    const bad = Uint8Array.from(blob);
    bad[40] ^= 1;
    expect(() => openSealed(me, bad, aad)).toThrow();
  });

  it('area cells are coarse and neighbours are detected', () => {
    expect(cellsAreNear(areaCell(-34.6, -58.38), areaCell(-34.62, -58.4))).toBe(true);
    expect(cellsAreNear(areaCell(-34.6, -58.38), areaCell(-31.4, -64.2))).toBe(false);
  });

  it('reader rejects truncated and oversized input', () => {
    expect(() => new Reader(Uint8Array.of(0x80)).varint()).toThrow();
    expect(() => new Reader(Uint8Array.of(200, 1)).blob(100)).toThrow();
    expect(new Reader(new Writer().varint(300).finish()).varint()).toBe(300);
  });
});

describe('handshake and safe start', () => {
  it('two connected devices complete a trip end to end', () => {
    const w = connect(world());
    expect(w.driverSession).toBeDefined();
    expect(w.driverSession.trip.pickup).toEqual({ lat: BA.lat, lng: BA.lng }); // exact pickup only after accept
    expect(startTrip(w)).toEqual({ ok: true });
    expect(w.riderSession.state).toBe('ACTIVE');
    expect(w.driverSession.state).toBe('ACTIVE');

    for (let i = 0; i < 25; i++) {
      w.clock.t += 5;
      w.driverSession.location(BA.lat + i * 1e-4, BA.lng);
      w.riderSession.location(BA.lat + i * 1e-4, BA.lng);
    }
    w.hub.flush();
    w.riderSession.sos(BA.lat, BA.lng);
    w.hub.flush();
    expect(w.driverSession.incident).toBe(true);

    w.riderSession.end();
    w.hub.flush();
    expect(w.riderSession.state).toBe('ENDED');
    expect(w.driverSession.state).toBe('ENDED');
  });

  it('is tiny on the wire', () => {
    const w = connect(world());
    startTrip(w);
    w.wire.length = 0;
    w.driverSession.location(BA.lat, BA.lng);
    expect(w.wire[0].length).toBeLessThanOrEqual(40);
    const req = w.wire.length; // sanity
    expect(req).toBe(1);
  });

  it("carries the vehicle, the distance and the rider's offer, and the driver's price is signed", () => {
    const w = world();
    let heard;
    w.driver.onRideRequest = (h) => {
      heard = h;
      w.driver.offer(h, CREDS, { pricePesos: 5400 });
    };
    w.rider.requestRide({ ...BA, vehicle: 2, km: 7.4, offerPesos: 5300 });
    w.hub.flush();
    w.hub.flush();
    expect(heard.req).toMatchObject({ vehicle: 2, km: 7.4, offerHundreds: 53 });
    expect(w.offers[0].pricePesos).toBe(5400);
  });

  it("without an explicit price the driver takes the rider's offer", () => {
    const w = world();
    w.rider.requestRide({ ...BA, offerPesos: 4200 });
    w.hub.flush();
    w.hub.flush();
    expect(w.offers[0].pricePesos).toBe(4200);
  });

  it('refuses a request whose price was changed after signing', () => {
    const eph = newIdentity(random);
    const good = buildRequest(eph, 1, 100, { vehicle: 1, km: 5, offerHundreds: 50 });
    expect(parseRequest(good)).toMatchObject({ offerHundreds: 50 });
    const bad = good.slice();
    bad[bad.length - 64 - 1] ^= 1; // the price field
    expect(parseRequest(bad)).toBeNull();
    expect(() => buildRequest(eph, 1, 100, { offerHundreds: 70000 })).toThrow('bad ride');
  });

  it('the broadcast request is 110 bytes and the whole handshake stays small', () => {
    const w = world();
    w.rider.requestRide(BA);
    expect(w.wire[0].length).toBe(110);
    w.hub.flush();
    w.hub.flush();
    w.rider.accept(w.offers[0], { pickup: BA, dropoff: DEST });
    w.hub.flush();
    // Only the handshake messages (the identity exchange that follows is measured separately below).
    const handshakeTypes = [0x02, 0x03, 0x04, 0x05];
    const handshake = w.wire
      .filter((b) => b[0] === 0x20 || handshakeTypes.includes(b[0]))
      .reduce((n, b) => n + b.length, 0);
    expect(handshake).toBeLessThan(1300); // + a ~134 B build proof each way (more with platform attestation)
  });

  it("a driver's credentials are signed by the driver's own key: a record with altered credentials does not verify", () => {
    const w = connect(world());
    startTrip(w);
    const rec = w.riderSession.exportRecord();
    expect(verifyRecord(rec).ok).toBe(true);
    const forged = { ...rec, offerPlain: Uint8Array.from(rec.offerPlain) };
    forged.offerPlain[40] ^= 1; // inside the name the driver published
    expect(verifyRecord(forged).ok).toBe(false);
  });

  it('wrong plate blocks the ride and keeps the record as an incident', () => {
    const w = connect(world());
    const gate = startTrip(w, { plate: 'ZZ999ZZ' });
    expect(gate.failures).toContain('PLATE_MISMATCH');
    expect(w.riderSession.state).toBe('AWAITING_PICKUP');
    expect(w.riderSession.incident).toBe(true);
  });

  it('a driver cannot brute-force the PIN', () => {
    const w = connect(world());
    const wrong = w.riderSession.pin === '0000' ? '0001' : '0000';
    for (let i = 0; i < 3; i++) w.driverSession.submitPin(wrong);
    w.hub.flush();
    expect(w.riderSession.state).toBe('ABORTED');
  });
});

describe('privacy on the wire', () => {
  it('an observer of every byte learns no name, plate, identity key or exact location', () => {
    const w = connect(world());
    startTrip(w);
    w.driverSession.location(BA.lat, BA.lng);
    w.riderSession.sos(BA.lat, BA.lng);
    w.riderSession.end();
    w.hub.flush();
    const all = w.wire;
    const enc = new TextEncoder();
    const exactPickup = new Writer()
      .i32(Math.round(BA.lat * 1e5))
      .i32(Math.round(BA.lng * 1e5))
      .finish();
    const secrets = [
      enc.encode('AB123CD'),
      enc.encode('Juan'),
      w.riderId.pub,
      w.driverId.pub,
      exactPickup,
    ];
    for (const s of secrets) for (const frame of all) expect(contains(frame, s)).toBe(false);
  });
});

describe('active attacks on a trip', () => {
  it('rejects replayed and tampered frames', () => {
    const w = connect(world());
    startTrip(w);
    w.wire.length = 0;
    w.driverSession.location(BA.lat, BA.lng);
    w.hub.flush();
    const frame = w.wire[0];
    const errors = [];
    w.riderSession.onEvent = (e) => e.type === 'ERROR' && errors.push(e.reason);
    const before = w.riderSession.theirs.entries.length;

    w.rider.handle(frame, 'driver'); // replay
    const flipped = Uint8Array.from(frame);
    flipped[flipped.length - 1] ^= 1;
    w.riderSession.recvSeq -= 1; // pretend it is the expected one again, then it must fail auth
    w.rider.handle(flipped, 'driver');

    expect(errors).toEqual(['SEQUENCE', 'AUTH']); // replay is out of order; the flipped bit fails authentication
    expect(w.riderSession.theirs.entries.length).toBe(before);
  });

  it('a third party without the keys cannot inject into a session', () => {
    const w = connect(world());
    startTrip(w);
    const errors = [];
    w.riderSession.onEvent = (e) => e.type === 'ERROR' && errors.push(e.reason);
    const forged = Uint8Array.from(w.wire[w.wire.length - 1]);
    forged[forged.length - 3] ^= 0xff;
    w.rider.handle(forged, 'attacker');
    expect(errors.length).toBeGreaterThan(0);
  });

  it('stale requests are ignored and nothing starts without a live counterpart', () => {
    const w = world();
    w.clock.t += 0;
    const staleId = newIdentity(random);
    const stale = new ViajecitoNode({
      ...kycFor(staleId),
      identity: staleId,
      carrier: w.hub.join('late'),
      random,
      nowSec: () => T0 + 500,
      admission: w.env.admission(),
    });
    const heard = [];
    stale.onRideRequest = (h) => heard.push(h);
    w.rider.requestRide(BA);
    w.hub.flush();
    expect(heard).toEqual([]);
    expect(w.rider.sessions.size).toBe(0);
    expect(w.driver.sessions.size).toBe(0);
  });

  it('losing the peer stops the session and flags an incident', () => {
    const w = world();
    connect(w);
    startTrip(w);
    const events = [];
    w.riderSession.onEvent = (e) => events.push(e.type);
    w.driver.carrier.leave();
    expect(w.riderSession.state).toBe('PEER_LOST');
    expect(w.riderSession.incident).toBe(true);
    expect(events).toContain('ALERT');
    expect(w.riderSession.location(BA.lat, BA.lng)).toBe(false); // nothing is sent into the void
  });
});

describe('evidence record (accountable, not surveilled)', () => {
  function finishedTrip() {
    const w = connect(world());
    startTrip(w);
    for (let i = 0; i < 12; i++) {
      w.clock.t += 5;
      w.driverSession.location(BA.lat + i * 1e-4, BA.lng);
    }
    w.hub.flush();
    w.riderSession.end();
    w.hub.flush();
    return w;
  }

  it('both participants hold the same verifiable record, with no server involved', () => {
    const w = finishedTrip();
    const rr = verifyRecord(w.riderSession.exportRecord());
    const dr = verifyRecord(w.driverSession.exportRecord());
    expect(rr.problems).toEqual([]);
    expect(dr.problems).toEqual([]);
    expect(rr.ok && dr.ok).toBe(true);
    expect(rr.timeline.map((e) => e.name)).toEqual(dr.timeline.map((e) => e.name));
    expect(rr.tripId).toBe(dr.tripId);
    expect(rr.riderPub).toBe(toHex(w.riderId.pub));
    expect(rr.driver.pub).toBe(toHex(w.driverId.pub));
    expect(rr.pickup).toEqual({ lat: BA.lat, lng: BA.lng });
    expect(rr.timeline.some((e) => e.name === 'START_ACK')).toBe(true);
    expect(rr.timeline.filter((e) => e.name === 'LOC')).toHaveLength(12);
    expect(rr.coverage.driver.lastSigned).toBeGreaterThan(-1);
  });

  it('survives archival encoding', () => {
    const w = finishedTrip();
    const bytes = encodeRecord(w.driverSession.exportRecord());
    expect(verifyRecord(decodeRecord(bytes)).ok).toBe(true);
  });

  it('detects edits to positions, even by a participant', () => {
    const w = finishedTrip();
    const rec = w.riderSession.exportRecord();
    const driverLoc = rec.driver.entries.find((e) => e.body[0] === 1);
    driverLoc.body = Uint8Array.from(driverLoc.body);
    driverLoc.body[driverLoc.body.length - 1] ^= 1; // nudge a coordinate by ~1 m
    const v = verifyRecord(rec);
    expect(v.ok).toBe(false);
    expect(v.problems.join(' ')).toMatch(/checkpoint .* does not match/);
  });

  it('detects forged identities and deleted entries', () => {
    const w = finishedTrip();
    const rec = w.riderSession.exportRecord();
    const deleted = { ...rec, driver: { ...rec.driver, entries: rec.driver.entries.slice(1) } };
    expect(verifyRecord(deleted).ok).toBe(false);
    const forged = { ...rec, offerPlain: Uint8Array.from(rec.offerPlain) };
    forged.offerPlain[40] ^= 1;
    expect(verifyRecord(forged).ok).toBe(false);
  });

  it('marks SOS trips as incidents and keeps them', () => {
    const w = connect(world());
    startTrip(w);
    w.driverSession.sos(BA.lat, BA.lng);
    w.hub.flush();
    expect(w.riderSession.exportRecord().incident).toBe(true);
    expect(w.driverSession.exportRecord().incident).toBe(true);
  });
});

describe('device identity', () => {
  it('is created once and then reloaded from storage', async () => {
    const mem = new Map();
    const store = { get: async (k) => mem.get(k) ?? null, set: async (k, v) => void mem.set(k, v) };
    const { loadOrCreateIdentity } = require('./index');
    const a = await loadOrCreateIdentity(store, random);
    const b = await loadOrCreateIdentity(store, random);
    expect(toHex(a.pub)).toBe(toHex(b.pub));
    mem.set('viajecito.identity.v1', 'garbage'); // corrupted storage must not crash or reuse junk
    const c = await loadOrCreateIdentity(store, random);
    expect(c.pub.length).toBe(32);
  });
});
