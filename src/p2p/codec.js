/**
 * Wire formats. Sizes (bytes) are part of the design, see docs/PROTOCOL.md.
 *
 *   REQUEST  105  broadcast, signed by a throw-away per-trip key. Carries only a ~5 km area cell.
 *   OFFER   ~230  sealed to the rider's trip key. Driver key + credentials (signed by that key) + the price asked.
 *   ACCEPT  ~190  sealed to the driver's trip key. Rider identity + EXACT pickup/drop-off.
 *   DATA     ~40  AEAD frame (location etc.): 1 type + 8 tripId + 1-3 seq + payload + 16 tag.
 */
import { Reader, Writer, concat, fromHex, utf8, toHex } from './bytes';
import { hash, sign, verify } from './crypto';

export const T_REQUEST = 1;
export const T_OFFER = 2;
export const T_ACCEPT = 3;
export const T_VERIFY = 4; // rider -> driver: the rider's build proof (nothing personal yet)
export const T_CREDS = 5; // driver -> rider: credentials, sent ONLY after the rider's build was verified
export const T_DATA = 0x10;

/** Entry kinds (first plaintext byte of a DATA frame). */
export const K = {
  LOC: 1,
  PIN: 2,
  START: 3,
  START_ACK: 4,
  CHECKIN: 5,
  SOS: 6,
  ALERT: 7,
  END: 8,
  PLATE: 9,
  FARE: 10, // driver proposes the fare (amount, method, timing)
  FARE_OK: 11, // rider accepts exactly that fare
  PAY_CLAIM: 12, // rider says it paid
  PAY_OK: 13, // driver confirms RECEIPT (only the receiver can confirm)
  PAY_MISSING: 14, // driver says it was not (fully) paid
  EVIDENCE: 15, // sha256 of a photo/file kept on the device (car condition, damage)
  START_REFUSED: 16, // driver's policy refused to start this trip
  ESCROW_OK: 17, // driver verified ON CHAIN that the agreed amount is locked for the agreed parties and panel
  ESCROW_DONE: 18, // the escrow ended (released, refunded or resolved), with the transaction hash
  ESCROW_DISPUTE: 19, // a party opened the on-chain dispute
  IDENTITY_OK: 21, // "my counterpart's identity statement held": only a commitment. NEVER personal data
  ESCROW_START: 20, // the RIDER's signature (EIP-712 Start) that lets the driver start the escrow on chain
  CHECKPOINT: 0x7f, // not part of the hash chain: it signs the chain
};

export const ALERT_CODES = {
  ROUTE_DEVIATION: 1,
  STOPPED_TOO_LONG: 2,
  NO_LOCATION_UPDATES: 3,
  CHECK_IN_MISSED: 4,
  GATE_BLOCKED: 5,
};

export const REQUEST_TTL_SECONDS = 120;
export const TRIP_ID_BYTES = 8;

// ---- coordinates & dates ---------------------------------------------------------------

/** 1e-5 degree ≈ 1.1 m, fits in int32. */
export const toMicro = (deg) => Math.round(deg * 1e5);
export const fromMicro = (n) => n / 1e5;

const CELL_DEG = 0.05; // ≈ 5.5 km
/** Coarse area cell (u32). This is all a broadcast reveals about where the rider is. */
export function areaCell(lat, lng) {
  const y = Math.floor((lat + 90) / CELL_DEG);
  const x = Math.floor((lng + 180) / CELL_DEG);
  return ((y << 16) | x) >>> 0;
}
export function cellsAreNear(a, b) {
  const [ay, ax, by, bx] = [a >>> 16, a & 0xffff, b >>> 16, b & 0xffff];
  return Math.abs(ay - by) <= 1 && Math.abs(ax - bx) <= 1;
}

const DAY_MS = 86_400_000;
const EPOCH_2020 = Date.UTC(2020, 0, 1);
/** Dates travel as u16 "days since 2020-01-01" (2 bytes instead of 10). */
export function isoToDays(iso) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(iso)) throw new RangeError('bad date');
  const [y, m, d] = iso.split('-').map(Number);
  const days = (Date.UTC(y, m - 1, d) - EPOCH_2020) / DAY_MS;
  if (!Number.isInteger(days) || days < 0 || days > 0xffff)
    throw new RangeError('date out of range');
  return days;
}
export const daysToIso = (days) => new Date(EPOCH_2020 + days * DAY_MS).toISOString().slice(0, 10);

// ---- REQUEST ---------------------------------------------------------------------------

/** @param {{seed: Uint8Array, pub: Uint8Array}} ephemeral the rider's per-trip key */
export function buildRequest(ephemeral, cell, createdAtSec, ride = {}) {
  const { vehicle = 1, km = 0, offerHundreds = 0 } = ride;
  const kmTenths = Math.round(km * 10);
  for (const [v, max] of [
    [vehicle, 255],
    [kmTenths, 0xffff],
    [offerHundreds, 0xffff],
  ])
    if (!Number.isInteger(v) || v < 0 || v > max) throw new RangeError('bad ride');
  const body = new Writer()
    .u8(T_REQUEST)
    .raw(ephemeral.pub)
    .u32(cell)
    .u32(createdAtSec)
    .u8(vehicle)
    .u16(kmTenths)
    .u16(offerHundreds)
    .finish();
  return concat(body, sign(ephemeral, concat(utf8('REQ'), body)));
}

/**
 * `vehicle` (1 car, 2 moto), `km` (to a tenth) and the rider's price offer in hundreds of pesos (0 = none)
 * travel in the broadcast so a driver can decide before answering. They are covered by the request signature.
 * @returns {{tripId: Uint8Array, riderEphPub: Uint8Array, cell: number, createdAt: number, vehicle: number, km: number, offerHundreds: number} | null}
 */
export function parseRequest(bytes) {
  try {
    const r = new Reader(bytes);
    if (r.u8() !== T_REQUEST) return null;
    const riderEphPub = r.raw(32);
    const cell = r.u32();
    const createdAt = r.u32();
    const vehicle = r.u8();
    const km = r.u16() / 10;
    const offerHundreds = r.u16();
    const sig = r.raw(64);
    r.end();
    const body = bytes.slice(0, bytes.length - 64);
    if (!verify(riderEphPub, concat(utf8('REQ'), body), sig)) return null;
    return {
      tripId: hash(bytes).slice(0, TRIP_ID_BYTES),
      riderEphPub,
      cell,
      createdAt,
      vehicle,
      km,
      offerHundreds,
    };
  } catch {
    return null;
  }
}

// ---- credentials -------------------------------------------------------------------------

/**
 * @typedef {Object} Credentials
 * @property {string} name  @property {string} plate  @property {string} licenseClass
 * @property {number} vehicleType 1 car, 2 motorbike  @property {string} make  @property {string} model
 * @property {string} licenseExpires  @property {string} vtvExpires  @property {string} insuranceExpires  (ISO dates)
 */

export function credentialBytes(driverPub, c) {
  return new Writer()
    .raw(driverPub)
    .str(c.name)
    .str(c.plate)
    .u8(c.vehicleType ?? 1)
    .str(c.make ?? '')
    .str(c.model ?? '')
    .str(c.licenseClass)
    .u16(isoToDays(c.licenseExpires))
    .u16(isoToDays(c.vtvExpires))
    .u16(isoToDays(c.insuranceExpires))
    .finish();
}

/** Associated data for every sealed message: binds the ciphertext to its message type and trip. */
export const sealAad = (type, tripId) => concat(Uint8Array.of(type), tripId);

// ---- DENY: automatic, signed refusal of an unverifiable build -------------------------------------

const denyMessage = (tripId, reason) => concat(utf8('DNY'), tripId, Uint8Array.of(reason));

/** @param {{seed:Uint8Array,pub:Uint8Array}} ephemeral the sender's trip key (rider request key or driver trip key) */
export function buildDeny(ephemeral, tripId, tag, reasonCode) {
  const body = new Writer().u8(T_DENY).raw(tripId).raw(tag).u8(reasonCode).finish();
  return concat(body, sign(ephemeral, denyMessage(tripId, reasonCode)));
}

/** Header only (relays use this). Authenticity is checked by the endpoints with `denyIsValid`. */
export function readDeny(bytes) {
  try {
    const r = new Reader(bytes);
    if (r.u8() !== T_DENY) return null;
    const out = { tripId: r.raw(TRIP_ID_BYTES), tag: r.raw(4), reason: r.u8(), sig: r.raw(64) };
    r.end();
    return out;
  } catch {
    return null;
  }
}
export const denyIsValid = (d, pub) => verify(pub, denyMessage(d.tripId, d.reason), d.sig);

// ---- OFFER -------------------------------------------------------------------------------

// The long-term signature also covers the build proof: "this key ran this build on this trip" is non-repudiable.
const offerSigMessage = (tripId, riderEphPub, driverEphPub, driverPub, c, proof, methods, price) =>
  concat(
    utf8('OFR'),
    tripId,
    riderEphPub,
    driverEphPub,
    hash(credentialBytes(driverPub, c)),
    hash(proof),
    Uint8Array.of(methods), // the payment methods the driver takes are covered by its signature
    new Writer().u16(price).finish(), // and so is the price it asks (hundreds of pesos)
  );

export function buildOfferPlain({
  tripId,
  riderEphPub,
  driverEphPub,
  driver,
  creds,
  proof,
  methods = 0x07,
  priceHundreds = 0,
}) {
  if (!Number.isInteger(priceHundreds) || priceHundreds < 0 || priceHundreds > 0xffff)
    throw new RangeError('bad price');
  const w = new Writer().raw(driver.pub);
  w.str(creds.name)
    .str(creds.plate)
    .u8(creds.vehicleType ?? 1)
    .str(creds.make ?? '')
    .str(creds.model ?? '')
    .str(creds.licenseClass);
  w.u16(isoToDays(creds.licenseExpires))
    .u16(isoToDays(creds.vtvExpires))
    .u16(isoToDays(creds.insuranceExpires));
  w.u8(methods); // bitmask of accepted payment methods (see core/payment.js methodMask)
  w.u16(priceHundreds); // the fare the driver asks, in hundreds of pesos (0 = none)
  // `proof` (the driver's build proof) was already sent in the first OFFER; the signature binds this key to it.
  w.raw(
    sign(
      driver,
      offerSigMessage(
        tripId,
        riderEphPub,
        driverEphPub,
        driver.pub,
        creds,
        proof,
        methods,
        priceHundreds,
      ),
    ),
  );
  return w.finish();
}

/**
 * Parses and cryptographically checks an offer: the driver's credentials and price are signed by the driver's own key, for THIS trip,
 * THIS pair of trip keys and THIS build proof. Whether the credentials are true is not something a signature says: the rider sees them,
 * checks the car at pickup, and reports a mismatch.
 */
export function parseOfferPlain(bytes, { tripId, riderEphPub, driverEphPub, proof }) {
  try {
    const r = new Reader(bytes);
    const driverPub = r.raw(32);
    const creds = {
      name: r.str(80),
      plate: r.str(16),
      vehicleType: r.u8(),
      make: r.str(32),
      model: r.str(32),
      licenseClass: r.str(8),
      licenseExpires: daysToIso(r.u16()),
      vtvExpires: daysToIso(r.u16()),
      insuranceExpires: daysToIso(r.u16()),
    };
    const methods = r.u8();
    const priceHundreds = r.u16();
    const sig = r.raw(64);
    r.end();
    if (
      !verify(
        driverPub,
        offerSigMessage(
          tripId,
          riderEphPub,
          driverEphPub,
          driverPub,
          creds,
          proof,
          methods,
          priceHundreds,
        ),
        sig,
      )
    ) {
      return null;
    }
    return { driverPub, creds, methods, priceHundreds };
  } catch {
    return null;
  }
}

// ---- ACCEPT ------------------------------------------------------------------------------

const bindMessage = (tripId, riderEphPub, driverEphPub, proof) =>
  concat(utf8('BND'), tripId, riderEphPub, driverEphPub, hash(proof));

export function buildAcceptPlain({
  tripId,
  riderEphPub,
  driverEphPub,
  rider,
  pickup,
  dropoff,
  proof,
}) {
  const w = new Writer()
    .raw(rider.pub)
    .raw(sign(rider, bindMessage(tripId, riderEphPub, driverEphPub, proof)))
    .i32(toMicro(pickup.lat))
    .i32(toMicro(pickup.lng))
    .i32(toMicro(dropoff.lat))
    .i32(toMicro(dropoff.lng));
  return w.finish();
}

export function parseAcceptPlain(bytes, { tripId, riderEphPub, driverEphPub, proof }) {
  try {
    const r = new Reader(bytes);
    const riderPub = r.raw(32);
    const sig = r.raw(64);
    const pickup = { lat: fromMicro(r.i32()), lng: fromMicro(r.i32()) };
    const dropoff = { lat: fromMicro(r.i32()), lng: fromMicro(r.i32()) };
    r.end();
    if (!verify(riderPub, bindMessage(tripId, riderEphPub, driverEphPub, proof), sig)) return null;
    return { riderPub, pickup, dropoff };
  } catch {
    return null;
  }
}

// ---- entries (inside DATA frames) ------------------------------------------------------------

/** Plaintext of a chain entry: kind(1) | t varint (seconds since request) | seen varint | payload.
 * `seen` = how many of the PEER's frames this phone had received when it wrote the entry. It gives a causal order
 * between the two chains that does not depend on either phone's clock (phones disagree by seconds). */
export function encodeEntry(kind, tSec, payload = new Uint8Array(0), seen = 0) {
  return new Writer().u8(kind).varint(tSec).varint(seen).raw(payload).finish();
}

export function decodeEntry(body) {
  const e = decodeEntryFields(body);
  const r = new Reader(body);
  r.u8();
  r.varint();
  return { ...e, seen: r.varint() }; // `seen` is read in exactly one place, whatever the kind
}

function decodeEntryFields(body) {
  const r = new Reader(body);
  const kind = r.u8();
  const t = r.varint();
  const seen = r.varint();
  switch (kind) {
    case K.LOC:
    case K.SOS: {
      const e = { kind, t, seen, lat: fromMicro(r.i32()), lng: fromMicro(r.i32()) };
      r.end();
      return e;
    }
    case K.PIN: {
      const e = { kind, t, seen, pin: String(r.u16()).padStart(4, '0') };
      r.end();
      return e;
    }
    case K.PLATE: {
      const e = { kind, t, seen, plate: r.str(16) };
      r.end();
      return e;
    }
    case K.ALERT: {
      const e = { kind, t, seen, code: r.u8() };
      r.end();
      return e;
    }
    case K.FARE: {
      const e = {
        kind,
        t,
        amountPesos: r.u32(),
        method: r.u8(),
        timing: r.u8(),
        estMeters: r.u32(),
      };
      if (e.method === 3) {
        e.defi = {
          chain: r.u8(),
          token: r.u8(),
          tokenMicro: r.u64(),
          arsPerUsdCents: r.u32(),
          driverAddr: toHex(r.raw(20)),
          panel: [toHex(r.raw(20)), toHex(r.raw(20)), toHex(r.raw(20))],
          startBy: r.u32(),
          claimableAt: r.u32(),
          chainTripId: toHex(r.raw(32)),
        };
      } else {
        e.depositPesos = r.u32();
      }
      r.end();
      return e;
    }
    case K.FARE_OK:
    case K.PAY_CLAIM: {
      const e = { kind, t, seen, amountPesos: r.u32(), method: r.u8() };
      if (kind === K.PAY_CLAIM) e.ref = toHex(r.raw(32));
      else if (e.method === 3) e.riderAddr = toHex(r.raw(20));
      r.end();
      return e;
    }
    case K.ESCROW_OK:
    case K.ESCROW_DISPUTE: {
      const e = { kind, t, seen, txHash: toHex(r.raw(32)) };
      r.end();
      return e;
    }
    case K.IDENTITY_OK: {
      const e = { kind, t, root: toHex(r.raw(32)) };
      r.end();
      return e;
    }
    case K.ESCROW_START: {
      const e = { kind, t, sig: toHex(r.raw(65)) };
      r.end();
      return e;
    }
    case K.ESCROW_DONE: {
      const e = {
        kind,
        t,
        seen,
        outcome: r.u8(),
        txHash: toHex(r.raw(32)),
        driverPaidMicro: r.u64(),
      };
      r.end();
      return e;
    }
    case K.PAY_OK:
    case K.PAY_MISSING: {
      const e = { kind, t, seen, amountPesos: r.u32() };
      r.end();
      return e;
    }
    case K.EVIDENCE: {
      const e = { kind, t, seen, evidenceKind: r.u8(), sha256: toHex(r.raw(32)) };
      r.end();
      return e;
    }
    case K.START_REFUSED: {
      const e = { kind, t, seen, reason: r.u8() };
      r.end();
      return e;
    }
    case K.END: {
      const e = { kind, t, seen, peerHead: r.raw(32) };
      r.end();
      return e;
    }
    case K.START:
    case K.START_ACK:
    case K.CHECKIN:
      r.end();
      return { kind, t, seen };
    default:
      throw new RangeError('unknown entry kind');
  }
}

/** Payloads of the money-related entries (kept next to their decoder above). */
export const payload = {
  fare: ({ amountPesos, method, timing, estMeters = 0, defi, depositPesos = 0 }) => {
    const w = new Writer().u32(amountPesos).u8(method).u8(timing).u32(estMeters);
    if (method === 3) {
      w.u8(defi.chain).u8(defi.token).u64(defi.tokenMicro).u32(defi.arsPerUsdCents);
      w.raw(fromHex(defi.driverAddr));
      for (const a of defi.panel) w.raw(fromHex(a));
      w.u32(defi.startBy).u32(defi.claimableAt).raw(fromHex(defi.chainTripId));
    } else {
      w.u32(depositPesos);
    }
    return w.finish();
  },
  fareOk: ({ amountPesos, method, riderAddr }) => {
    const w = new Writer().u32(amountPesos).u8(method);
    if (method === 3) w.raw(fromHex(riderAddr));
    return w.finish();
  },
  payClaim: ({ amountPesos, method, ref = new Uint8Array(32) }) =>
    new Writer().u32(amountPesos).u8(method).raw(ref).finish(),
  amount: (amountPesos) => new Writer().u32(amountPesos).finish(),
  evidence: (kind, sha256) => new Writer().u8(kind).raw(sha256).finish(),
  tx: (txHash) => new Writer().raw(fromHex(txHash)).finish(),
  sig65: (sigHex) => new Writer().raw(fromHex(sigHex)).finish(),
  identityOk: ({ root }) => new Writer().raw(fromHex(root)).finish(),
  escrowDone: ({ outcome, txHash, driverPaidMicro = 0 }) =>
    new Writer().u8(outcome).raw(fromHex(txHash)).u64(driverPaidMicro).finish(),
};

export const KIND_NAMES = Object.fromEntries(Object.entries(K).map(([n, v]) => [v, n]));

// ---- mesh / public-data wire types ---------------------------------------------------------------
export const T_FLOOD = 0x20; // [ttl][inner]  limited-hop flood of a signed, ephemeral message
export const T_PUB = 0x30; // a public replicated item
export const T_INV = 0x31; // "I have these item ids"
export const T_GET = 0x32; // "send me these item ids"
// ---- build admission (hop level) ----
export const T_HELLO = 0x40; // [nonce 16]  "prove your build to me"
export const T_PROOF = 0x41; // [snapshotSeq u32][proof]
export const T_SNAP = 0x42; // a full signed registry snapshot
export const T_SNAPGET = 0x43; // "send me your registry"
export const T_REJECT = 0x44; // [reason u8]  "I will not talk to your build, and why"
export const T_DENY = 0x45; // end to end, signed: "I refuse your build for this trip, and why"
K.PING = 0x7e; // keep-alive, deliberately NOT part of the hash chain
K.PAYTO = 0x7c; // the driver's alias/CBU/CVU for transfers: end-to-end encrypted, NOT in the hash chain (an alias often contains a name)
K.ID_CHUNK = 0x7d; // a fragment of the identity bundle: end-to-end encrypted like every frame, and deliberately NOT in the hash chain
