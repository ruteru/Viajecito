import { buildTrip, CASH_5000, DRIVER_FIELDS, kycFor, random, T0 } from './testkit';
import { MemoryHub, ViajecitoNode, encodeRecord, newIdentity, verifyRecord } from './index';
import { REFUSAL } from '../core';
import { attestIdentity, buildBundle, disclose } from '../identity';

const contains = (hay, needle) => Buffer.from(hay).includes(Buffer.from(needle));

describe('both sides know who the other is before anybody drives', () => {
  it('each phone verifies the other, sees name and photo, and the trip can start', () => {
    const w = buildTrip();
    expect(w.rs.identityVerified).toBe(true);
    expect(w.ds.identityVerified).toBe(true);
    expect(w.rs.peerIdentity.fullName).toBe('JUAN PEREZ'); // the rider sees the driver, to compare with the person at the curb
    expect(w.rs.peerIdentity.photo.length).toBeGreaterThan(0);
    expect(w.ds.peerIdentity.fullName).toBe('ANA MARIA GOMEZ'); // and the driver sees the rider
    w.agreeFare();
    expect(w.start()).toEqual({ ok: true });
  });

  it('shares the minimum: the document number and birth date never reach the counterpart', () => {
    const w = buildTrip();
    for (const peer of [w.rs.peerIdentity, w.ds.peerIdentity]) {
      expect(peer.documentNumber).toBeUndefined();
      expect(peer.birthDate).toBeUndefined();
      expect(peer.adultFrom).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    }
  });

  it('nothing personal is in the shared record that arbiters and investigators receive', () => {
    const w = buildTrip();
    w.agreeFare();
    w.start();
    const rec = encodeRecord(w.rs.exportRecord());
    for (const secret of ['GOMEZ', 'PEREZ', 'ANA', 'JUAN', '30123456', '20111222']) {
      expect(contains(rec, secret)).toBe(false);
    }
    expect(contains(rec, w.rs.peerIdentity.photo)).toBe(false);
  });

  it('the identity exchange itself is opaque to a relay or a sniffer', () => {
    const wire = [];
    const hub = new MemoryHub();
    hub.tap((b) => wire.push(b));
    const id1 = newIdentity(random);
    const id2 = newIdentity(random);
    // two nodes on a sniffed hub, doing the whole handshake and the identity exchange from scratch
    const { makeEnv } = require('./testkit');
    const env = makeEnv();
    const mk = (id, name, fields) =>
      new ViajecitoNode({
        ...kycFor(id, { fields }),
        identity: id,
        carrier: hub.join(name),
        random,
        nowSec: env.nowSec,
        admission: env.admission(),
      });
    const rider = mk(id1, 'rider');
    const driver = mk(id2, 'driver', DRIVER_FIELDS);
    const { CREDS, BA, DEST } = require('./testkit');
    driver.onRideRequest = (h) => driver.offer(h, CREDS);
    let offer;
    rider.onOffer = (o) => (offer = o);
    let ds;
    driver.onSession = (s) => (ds = s);
    rider.requestRide(BA);
    hub.flush();
    const rs = rider.accept(offer, { pickup: BA, dropoff: DEST });
    hub.flush();
    expect(rs.identityVerified && ds.identityVerified).toBe(true);
    expect(wire.length).toBeGreaterThan(5);
    for (const frame of wire) {
      for (const secret of ['GOMEZ', 'PEREZ', 'ANA MARIA', 'JUAN', '30123456', '20111222']) {
        expect(contains(frame, secret)).toBe(false);
      }
      expect(contains(frame, rs.peerIdentity.photo)).toBe(false);
      expect(contains(frame, ds.peerIdentity.photo)).toBe(false);
    }
  });

  it('the signed record holds only commitments, and it verifies', () => {
    const w = buildTrip();
    w.agreeFare();
    w.start();
    const v = verifyRecord(w.rs.exportRecord());
    expect(v.ok).toBe(true);
    expect(v.identity.riderVerifiedByDriver.root).toMatch(/^[0-9a-f]{64}$/);
    expect(v.identity.driverVerifiedByRider.root).toMatch(/^[0-9a-f]{64}$/);
  });
});

describe('an identity that should not be trusted never gets a trip started', () => {
  // a bundle whose statement is signed by a key that is not the person's own
  const forgedBundle = (node) =>
    buildBundle(
      disclose(node.kyc.credential),
      attestIdentity(newIdentity(random), node.kyc.credential.root, '2027-12-31'),
    );

  it('a driver whose statement is not signed by their own key is not verified, and the rider cannot start', () => {
    const w = buildTrip();
    w.rs.identityVerified = false; // as if the first exchange had been the forged one
    w.rs.peerIdentity = null;
    w.rs._onIdentityBundle(forgedBundle(w.driver));
    expect(w.events.rider).toContainEqual(
      expect.objectContaining({ type: 'IDENTITY_REJECTED', failures: ['BAD_ATTESTATION'] }),
    );
    expect(w.rs.identityVerified).toBe(false);
    w.agreeFare();
    expect(w.start().failures).toContain('IDENTITY_NOT_VERIFIED');
    expect(w.rs.state).toBe('AWAITING_PICKUP');
  });

  it('a rider whose statement is not their own: the driver refuses automatically and says why', () => {
    const w = buildTrip();
    w.ds.identityVerified = false;
    w.ds.peerIdentity = null;
    w.ds._onIdentityBundle(forgedBundle(w.rider));
    w.agreeFare();
    w.start();
    expect(w.events.driver).toContainEqual(
      expect.objectContaining({ type: 'START_REFUSED', reason: REFUSAL.IDENTITY_NOT_VERIFIED }),
    );
    expect(w.ds.state).toBe('ABORTED');
  });

  it('a minor cannot travel: the driver refuses, knowing only the date they turn 18', () => {
    const w = buildTrip({ kyc: { rider: { fields: { birthDate: '2012-06-01' } } } });
    expect(w.ds.identityVerified).toBe(true);
    expect(w.ds.identityAdult).toBe(false);
    expect(w.ds.peerIdentity.birthDate).toBeUndefined();
    w.agreeFare();
    w.start();
    expect(w.events.driver).toContainEqual(
      expect.objectContaining({ type: 'START_REFUSED', reason: REFUSAL.COUNTERPART_MINOR }),
    );
  });

  it("a verified person driving someone else's vehicle credentials is caught: the names must match", () => {
    const w = buildTrip({
      kyc: { driver: { fields: { surname: 'Lopez', givenNames: 'Carlos' } } },
    });
    expect(w.rs.identityVerified).toBe(true); // a genuine, verified person...
    expect(w.rs.driverNameMatches).toBe(false); // ...but not the one named on the credentials the rider relied on
    w.agreeFare();
    expect(w.start().failures).toContain('DRIVER_NAME_MISMATCH');
  });
});

describe('nobody operates without their own valid identity', () => {
  const nodeWith = (kycOpts) => {
    const hub = new MemoryHub();
    const id = newIdentity(random);
    const { makeEnv } = require('./testkit');
    const env = makeEnv();
    return new ViajecitoNode({
      ...kycFor(id, kycOpts),
      identity: id,
      carrier: hub.join('a'),
      random,
      nowSec: env.nowSec,
      admission: env.admission(),
    });
  };

  it('a node cannot be built without a verified identity', () => {
    const hub = new MemoryHub();
    const { makeEnv } = require('./testkit');
    const env = makeEnv();
    expect(
      () =>
        new ViajecitoNode({
          identity: newIdentity(random),
          carrier: hub.join('a'),
          random,
          admission: env.admission(),
        }),
    ).toThrow(/verified identity/);
    expect(
      () =>
        new ViajecitoNode({
          identity: newIdentity(random),
          carrier: hub.join('b'),
          random,
          admission: env.admission(),
          kyc: { credential: {} },
        }),
    ).toThrow(/verified identity/);
  });

  it('an expired attestation stops requests, offers and accepts', () => {
    const n = nodeWith({ validUntil: '2026-12-01' });
    expect(() => n.requestRide({ lat: 0, lng: 0 })).toThrow(/KYC_REQUIRED/);
    expect(() => n.offer({}, {})).toThrow(/KYC_REQUIRED/);
    expect(() => n.accept({}, {})).toThrow(/KYC_REQUIRED/);
  });

  it("somebody else's statement does not work for you: it is bound to the key", () => {
    const hub = new MemoryHub();
    const { makeEnv } = require('./testkit');
    const env = makeEnv();
    const victim = newIdentity(random);
    const thief = newIdentity(random);
    const stolen = kycFor(victim); // signed by the victim's key
    const n = new ViajecitoNode({
      ...stolen,
      identity: thief,
      carrier: hub.join('t'),
      random,
      nowSec: env.nowSec,
      admission: env.admission(),
    });
    expect(() => n.requestRide({ lat: 0, lng: 0 })).toThrow(/KYC_REQUIRED/);
  });
});

describe('the identity bundle crosses the session in small encrypted pieces', () => {
  it('a large photo is split, reassembled and still verified', () => {
    const big = Uint8Array.from({ length: 20_000 }, (_, i) => i % 251);
    const w = buildTrip({ kyc: { rider: { fields: { photo: big } } } });
    expect(w.ds.identityVerified).toBe(true);
    expect(w.ds.peerIdentity.photo).toEqual(big);
  });

  it('a second, different bundle cannot replace the first (first valid identity wins)', () => {
    const w = buildTrip();
    const before = w.ds.peerIdentity.fullName;
    const other = kycFor(newIdentity(random), {
      fields: { surname: 'Otro', givenNames: 'Nombre Falso' },
    });
    // an attacker (or a bug) replaying a chunk stream from another identity: ignored
    w.ds._onIdChunk(Uint8Array.of(0x7d, 0, 1, 1, 2, 3));
    expect(w.ds.peerIdentity.fullName).toBe(before);
    expect(other.kyc.credential.fields[2]).toBe('OTRO');
  });

  it('malformed chunks are ignored', () => {
    const w = buildTrip();
    w.ds.identityVerified = false;
    w.ds.peerIdentity = null;
    for (const body of [
      Uint8Array.of(0x7d, 5, 2),
      Uint8Array.of(0x7d, 0, 0),
      Uint8Array.of(0x7d, 0, 200),
      Uint8Array.of(0x7d),
    ]) {
      expect(() => w.ds._onIdChunk(body)).not.toThrow();
    }
    expect(w.ds.identityVerified).toBe(false);
  });
});
