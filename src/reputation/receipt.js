/**
 * A trip receipt: the public, minimal fact "these two profiles made this trip and this is how it ended", signed by BOTH. It holds no place, no
 * time of day, no name, no amount: only the hash of the private trip record (so either party can later prove the receipt belongs to a real
 * record without publishing it), the two profile ids, how it ended, how it was paid, the day, and where each profile's ledger stood before it.
 * A receipt only one party signed counts for nothing: nobody can write history about somebody else.
 */
import { Reader, Writer, concat, equalBytes, toHex, utf8 } from '../p2p/bytes';
import { hash, sign, verify } from '../p2p/crypto';

export const RECEIPT_VERSION = 1;
export const OUTCOME = { COMPLETED: 1, CANCELLED: 2, INCIDENT: 3 };
/** How the fare ended, from the signed trip record (src/core/payment.js). Only transfers and escrow can be confirmed by anybody but the two. */
export const PAYMENT = {
  NONE: 0,
  CASH_CONFIRMED: 1,
  TRANSFER_CONFIRMED: 2,
  ESCROW_RELEASED: 3,
  UNSETTLED: 4,
};
export const ZERO32 = new Uint8Array(32);

/**
 * Two coarse timings both parties observed and both sign, so neither can invent them: how long the driver took to answer the request, and how
 * long from the offer to the start of the trip. They are buckets, never exact times. 0 means "not recorded". They exist to tell people from
 * scripts and real trips from staged ones (docs/REPUTATION.md, patterns).
 */
export const LATENCY = {
  UNKNOWN: 0,
  INSTANT: 1,
  FAST: 2,
  QUICK: 3,
  NORMAL: 4,
  SLOW: 5,
  VERY_SLOW: 6,
};
const LATENCY_LIMITS = [2, 5, 15, 60, 300]; // seconds: under 2, 5, 15, 60, 300
export const latencyBucket = (seconds) => 1 + LATENCY_LIMITS.filter((l) => seconds >= l).length;
export const WAIT = { UNKNOWN: 0, IMMEDIATE: 1, SHORT: 2, MEDIUM: 3, LONG: 4, VERY_LONG: 5 };
const WAIT_LIMITS = [60, 180, 600, 1800]; // seconds: under 1, 3, 10, 30 minutes
export const waitBucket = (seconds) => 1 + WAIT_LIMITS.filter((l) => seconds >= l).length;
const DOM_BODY = utf8('viajecito/rep/receipt/body/v1');
const DOM_SIG = utf8('viajecito/rep/receipt/sig/v1');
const ROLE = { RIDER: 1, DRIVER: 2 };

/** Canonical bytes of the part both sign. */
export function receiptBody(r) {
  return new Writer()
    .u8(RECEIPT_VERSION)
    .raw(r.tripId) // 8 bytes
    .raw(r.recordHash)
    .raw(r.riderProfile)
    .raw(r.driverProfile)
    .raw(r.riderPrev)
    .raw(r.driverPrev)
    .u16(r.day)
    .u8(r.outcome)
    .u8(r.payment)
    .u8(r.latency ?? 0)
    .u8(r.wait ?? 0)
    .finish();
}
export const receiptId = (body) => hash(DOM_BODY, body);
const sigMessage = (body, role) => concat(DOM_SIG, Uint8Array.of(role), receiptId(body));

/**
 * @param {{tripId:Uint8Array, recordHash:Uint8Array, riderProfile:Uint8Array, driverProfile:Uint8Array, riderPrev:Uint8Array, driverPrev:Uint8Array, day:number, outcome:number, payment:number}} r
 *   `riderPrev` / `driverPrev`: the hash of the last entry of each ledger when the trip ended (ZERO32 before the first)
 */
export const newReceipt = (r) => ({
  ...r,
  body: receiptBody(r),
  riderKey: null,
  riderSig: null,
  driverKey: null,
  driverSig: null,
});

/** One party signs. `role` is 'rider' or 'driver'; the other signature arrives over the trip session. */
export function signReceipt(receipt, role, identity) {
  const R = role === 'rider' ? ROLE.RIDER : ROLE.DRIVER;
  const sig = sign(identity, sigMessage(receipt.body, R));
  return role === 'rider'
    ? { ...receipt, riderKey: identity.pub, riderSig: sig }
    : { ...receipt, driverKey: identity.pub, driverSig: sig };
}

export function encodeReceipt(r) {
  return new Writer()
    .blob(r.body)
    .raw(r.riderKey)
    .raw(r.riderSig)
    .raw(r.driverKey)
    .raw(r.driverSig)
    .finish();
}

/** @returns {object|null} the receipt with its fields, or null when malformed (it is not yet checked: see verifyReceipt) */
export function decodeReceipt(bytes) {
  try {
    const rd = new Reader(bytes);
    const body = rd.blob(512);
    const riderKey = rd.raw(32);
    const riderSig = rd.raw(64);
    const driverKey = rd.raw(32);
    const driverSig = rd.raw(64);
    rd.end();
    const b = new Reader(body);
    if (b.u8() !== RECEIPT_VERSION) return null;
    const r = {
      tripId: b.raw(8),
      recordHash: b.raw(32),
      riderProfile: b.raw(32),
      driverProfile: b.raw(32),
      riderPrev: b.raw(32),
      driverPrev: b.raw(32),
      day: b.u16(),
      outcome: b.u8(),
      payment: b.u8(),
      latency: b.u8(),
      wait: b.u8(),
    };
    b.end();
    return { ...r, body, riderKey, riderSig, driverKey, driverSig, id: receiptId(body) };
  } catch {
    return null;
  }
}

/** Both signatures valid over exactly this body, the two profiles different, the codes known. */
export function verifyReceipt(r) {
  if (!r || !r.riderSig || !r.driverSig) return { ok: false, reason: 'NOT_COSIGNED' };
  if (r.latency > LATENCY.VERY_SLOW || r.wait > WAIT.VERY_LONG)
    return { ok: false, reason: 'BAD_CODE' };
  if (!Object.values(OUTCOME).includes(r.outcome) || !Object.values(PAYMENT).includes(r.payment))
    return { ok: false, reason: 'BAD_CODE' };
  if (equalBytes(r.riderProfile, r.driverProfile) || equalBytes(r.riderKey, r.driverKey))
    return { ok: false, reason: 'SAME_PARTY' };
  if (!equalBytes(r.body, receiptBody(r))) return { ok: false, reason: 'BODY_MISMATCH' };
  if (!verify(r.riderKey, sigMessage(r.body, ROLE.RIDER), r.riderSig))
    return { ok: false, reason: 'BAD_RIDER_SIGNATURE' };
  if (!verify(r.driverKey, sigMessage(r.body, ROLE.DRIVER), r.driverSig))
    return { ok: false, reason: 'BAD_DRIVER_SIGNATURE' };
  return { ok: true };
}

export const receiptHex = (r) => toHex(r.id ?? receiptId(r.body));
