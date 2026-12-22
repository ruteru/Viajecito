/**
 * Shared helpers for tests. The app imports it ONLY from the development demo (src/ui/demo.js, behind __DEV__), never in a release.
 * Platform-free on purpose: randomness comes from `globalThis.crypto` (Node, or a polyfill on the phone).
 */
import { sha256 } from '@noble/hashes/sha2.js';
import { Reader, Writer, concat, equalBytes, toHex, utf8 } from './bytes';
import { identityFromSeed, newIdentity, sign, verify } from './crypto';
import { NETWORK_ID } from '../release/config';
import { Admission } from '../release/admission';
import { ReleaseGuard } from '../release/guard';
import { PLATFORM, REASON, STATUS, assemble, encodeBody, signBody } from '../release/snapshot';

export const random = (n) => globalThis.crypto.getRandomValues(new Uint8Array(n));
export const T0 = Math.floor(Date.UTC(2026, 11, 21, 15, 0, 0) / 1000);
export const DAY = 86_400;

export const sourceHashOf = (label) => sha256(utf8(`source:${label}`));
export const certDigest = (label) => sha256(utf8(`cert:${label}`));
export const OFFICIAL_CERT = certDigest('official-release-key');

export function release(
  versionCode,
  label = `official-${versionCode}`,
  { status = STATUS.ACTIVE, reason = REASON.NONE } = {},
) {
  return {
    versionCode,
    version: `0.${versionCode}.0`,
    status,
    reason,
    sourceHash: sourceHashOf(label),
    artifacts: [{ platform: PLATFORM.ANDROID, kind: 1, sha256: sha256(utf8(`apk:${label}`)) }],
  };
}

// ---- identity (KYC) for tests: every test user signs their own statement, as the app does -----------------------------
import { attestIdentity, buildCredential, makeCuil } from '../identity';

/** A verified identity for `identity`. Spread into `new ViajecitoNode({...})`. */
export function kycFor(identity, over = {}) {
  const credential = buildCredential(
    {
      cuil: makeCuil('30123456', 'F'),
      documentNumber: '30123456',
      surname: 'Gomez',
      givenNames: 'Ana Maria',
      birthDate: '1990-05-10',
      sex: 'F',
      photo: random(48),
      ...over.fields,
    },
    random,
    '2026-12-21',
  );
  // the user signs their own statement; `over.signer` lets a test make a statement that is NOT theirs
  const attestation = attestIdentity(
    over.signer ?? identity,
    credential.root,
    over.validUntil ?? '2027-12-31',
  );
  return { kyc: { credential, attestation } };
}
/** The identity fields of the test driver: same person as the vehicle credentials in CREDS. */
export const DRIVER_FIELDS = {
  cuil: makeCuil('20111222', 'M'),
  surname: 'Perez',
  givenNames: 'Juan',
  documentNumber: '20111222',
  birthDate: '1980-01-15',
  sex: 'M',
};

export const makeSigners = (n) => Array.from({ length: n }, () => newIdentity(random));

/** Build and sign a registry snapshot. `signWith` = which signers actually sign (default: the first `threshold`). */
export function makeSnapshot({
  signers,
  threshold = 2,
  nextRoots,
  signWith,
  seq = 1,
  now = T0,
  validForSec = 30 * DAY,
  minSafe = 1,
  releases = [release(1)],
  certs = [OFFICIAL_CERT],
  networkId = NETWORK_ID,
}) {
  const roots = nextRoots ?? {
    threshold,
    signers: signers.map((s) => toHex(s.pub)),
  };
  const body = encodeBody({
    networkId,
    seq,
    issuedAt: now,
    validUntil: now + validForSec,
    minSafeVersionCode: minSafe,
    roots,
    platformCerts: { [PLATFORM.ANDROID]: certs, [PLATFORM.IOS]: certs },
    releases,
  });
  const sigs = (signWith ?? signers.slice(0, threshold)).map((s) => signBody(body, s));
  return { bytes: assemble(body, sigs), body, sigs, roots };
}

/** Stand-in for Android Key Attestation / iOS App Attest: a "platform root" vouches for (challenge, cert, versionCode). */
export class FakePlatform {
  constructor() {
    this.root = newIdentity(random);
  }
  attest({ challenge, certSha256 = OFFICIAL_CERT, versionCode }) {
    const msg = concat(
      utf8('fake-platform'),
      challenge,
      certSha256,
      new Writer().u32(versionCode).finish(),
    );
    return new Writer().raw(certSha256).u32(versionCode).raw(sign(this.root, msg)).finish();
  }
  verifier() {
    const rootPub = this.root.pub;
    return {
      verify: ({ evidence, challenge }) => {
        try {
          const r = new Reader(evidence);
          const cert = r.raw(32);
          const versionCode = r.u32();
          const sig = r.raw(64);
          r.end();
          const msg = concat(
            utf8('fake-platform'),
            challenge,
            cert,
            new Writer().u32(versionCode).finish(),
          );
          return verify(rootPub, msg, sig)
            ? { ok: true, signingCertSha256: cert, versionCode }
            : { ok: false };
        } catch {
          return { ok: false };
        }
      },
    };
  }
}

/**
 * A registry environment: signers, one signed snapshot, and a platform. `snapshot` options override defaults.
 * @returns env with `admission(buildSpec)` that creates a guard+admission for any build.
 */
export function makeEnv({
  clock = { t: T0 },
  n = 3,
  threshold = 2,
  snapshot = {},
  platform = new FakePlatform(),
} = {}) {
  const signers = makeSigners(n);
  const genesisRoots = {
    threshold,
    signers: signers.map((s) => toHex(s.pub)),
  };
  const snap = makeSnapshot({ signers, threshold, now: clock.t, ...snapshot });
  const nowSec = () => clock.t;
  const env = {
    clock,
    nowSec,
    signers,
    genesisRoots,
    snap,
    platform,
    equal: equalBytes,
    /** @param {{versionCode?:number,label?:string,attest?:boolean,requireAttestation?:boolean,cert?:Uint8Array,ingest?:boolean,platformId?:number}} spec */
    admission(spec = {}) {
      const {
        versionCode = 1,
        label = `official-${versionCode}`,
        attest = false,
        requireAttestation = false,
        cert = OFFICIAL_CERT,
        ingest = true,
        platformId = PLATFORM.ANDROID,
      } = spec;
      const guard = new ReleaseGuard({
        roots: genesisRoots,
        networkId: NETWORK_ID,
        build: { versionCode, hash: sourceHashOf(label) },
        nowSec,
      });
      if (ingest) guard.ingest(snap.bytes);
      const adm = new Admission({
        guard,
        random,
        platform: platformId,
        requireAttestation,
        attestationVerifier: platform.verifier(),
      });
      if (attest)
        adm.setEvidence(
          platform.attest({ challenge: adm.challengeForPlatform, certSha256: cert, versionCode }),
        );
      return adm;
    },
  };
  return env;
}

export { identityFromSeed };

// ---- a complete two-phone trip, for payment and dispute tests -----------------------------------------
import { MemoryHub } from './network';
import { ViajecitoNode } from './node';
import { METHOD, TIMING } from '../core';

export const CREDS = {
  name: 'Juan Perez',
  plate: 'AB123CD',
  licenseClass: 'D1',
  vehicleType: 1,
  make: 'TOYOTA',
  model: 'COROLLA',
  licenseExpires: '2027-12-31',
  vtvExpires: '2027-12-31',
  insuranceExpires: '2027-12-31',
};
export const BA = { lat: -34.6037, lng: -58.3816 };
export const DEST = { lat: -34.5875, lng: -58.4305 };
export const CONTACTS = [{ name: 'Mama', phone: '+5491155550000' }];
export const CASH_5000 = { amountPesos: 5000, method: METHOD.CASH, timing: TIMING.ON_ARRIVAL };

/**
 * Handshake done, sessions open, NOTHING agreed yet.
 * @param {Object} [o]
 * @param {object} [o.policy]  the driver's policy (default: every method, nothing in advance)
 * @param {object} [o.kyc]  `kyc.rider` / `kyc.driver` override how each user's identity was built (see kycFor)
 */
export function buildTrip({ policy, kyc = {} } = {}) {
  const hub = new MemoryHub();
  const clock = { t: T0 };
  const env = makeEnv({ clock });
  const riderId = newIdentity(random);
  const driverId = newIdentity(random);
  const mk = (id, name, role, fields) =>
    new ViajecitoNode({
      ...kycFor(id, { fields, ...kyc[role] }),
      identity: id,
      carrier: hub.join(name),
      random,
      nowSec: env.nowSec,
      admission: env.admission(),
    });
  const rider = mk(riderId, 'rider', 'rider');
  const driver = mk(driverId, 'driver', 'driver', DRIVER_FIELDS);
  driver.driverPolicy = policy ?? { acceptedMethods: [1, 2, 3], prepayPct: 0 };
  const w = { hub, clock, env, riderId, driverId, rider, driver };
  driver.onRideRequest = (h) => driver.offer(h, CREDS);
  driver.onSession = (s) => (w.ds = s);
  rider.onOffer = (o) => (w.offer = o);
  rider.requestRide(BA);
  hub.flush();
  w.rs = rider.accept(w.offer, { pickup: BA, dropoff: DEST });
  hub.flush();
  w.events = { rider: [], driver: [] };
  w.rs.onEvent = (e) => w.events.rider.push(e);
  w.ds.onEvent = (e) => w.events.driver.push(e);

  w.agreeFare = (fare = CASH_5000, acceptOpts) => {
    const ok = w.ds.proposeFare(fare);
    hub.flush();
    const ok2 = w.rs.acceptFare(acceptOpts);
    hub.flush();
    return ok && ok2;
  };
  /** PIN + plate + gate. Requires an agreed fare (and a confirmed prepayment for prepaid fares). */
  w.start = ({ plate = 'AB123CD' } = {}) => {
    w.ds.submitPin(w.rs.pin);
    hub.flush();
    w.rs.observePlate(plate);
    const gate = w.rs.tryStart({
      observedPlate: plate,
      trustedContacts: CONTACTS,
    });
    hub.flush();
    return gate;
  };
  w.advance = (s) => (clock.t += s);
  return w;
}

/**
 * Two nodes on a shared hub, verified and ready, with NO request made yet. For tests of the app layer, which drives the whole flow itself.
 */
export function buildNodes() {
  const hub = new MemoryHub();
  const clock = { t: T0 };
  const env = makeEnv({ clock });
  const riderId = newIdentity(random);
  const driverId = newIdentity(random);
  const mk = (id, name, fields) =>
    new ViajecitoNode({
      ...kycFor(id, { fields }),
      identity: id,
      carrier: hub.join(name),
      random,
      nowSec: env.nowSec,
      admission: env.admission(),
    });
  const rider = mk(riderId, 'rider');
  const driver = mk(driverId, 'driver', DRIVER_FIELDS);
  return { hub, clock, env, riderId, driverId, rider, driver };
}
