/**
 * Ratings, as facts and in two steps. A free score from 1 to 5 becomes a weapon (revenge, pressure, bargaining), so what a person can say about
 * a trip is a small closed set of observable things, and it is committed before it is revealed: each side first publishes only a hash of what
 * it will say, and the content opens when both committed, or when the window closed. Nobody can answer in kind to what they already read.
 *
 * A rating is bound to ONE receipt (so it cannot exist without a real trip both signed) and to its author's profile. It lives on its own, not
 * inside the rated profile's ledger: the rated person cannot leave out a rating they dislike, anybody can publish it, and it counts when it is
 * valid for a receipt that IS in that ledger.
 */
import { Reader, Writer, concat, equalBytes, utf8 } from '../p2p/bytes';
import { hash, sign, verify } from '../p2p/crypto';

export const FACT = {
  PUNCTUAL: 1 << 0,
  RESPECTFUL: 1 << 1,
  SAFE: 1 << 2,
  VEHICLE_OK: 1 << 3,
  LATE: 1 << 4,
  DISRESPECTFUL: 1 << 5,
  UNSAFE: 1 << 6,
  VEHICLE_ISSUE: 1 << 7,
};
const POSITIVE = FACT.PUNCTUAL | FACT.RESPECTFUL | FACT.SAFE | FACT.VEHICLE_OK;
const NEGATIVE = FACT.LATE | FACT.DISRESPECTFUL | FACT.UNSAFE | FACT.VEHICLE_ISSUE;
const VEHICLE = FACT.VEHICLE_OK | FACT.VEHICLE_ISSUE;
/** What each role may say about the other: a passenger has no vehicle to judge. */
export const ALLOWED = {
  rider_rates_driver: POSITIVE | NEGATIVE,
  driver_rates_rider: (POSITIVE | NEGATIVE) & ~VEHICLE,
};
export const REVEAL_WINDOW_DAYS = 3;
export const positiveCount = (bits) => [1, 2, 4, 8].filter((b) => bits & b).length;
export const negativeCount = (bits) => [16, 32, 64, 128].filter((b) => bits & b).length;

const DOM_COMMIT = utf8('viajecito/rep/rating/commit/v1');
const DOM_SIG = utf8('viajecito/rep/rating/sig/v1');
const pairs = [
  [FACT.PUNCTUAL, FACT.LATE],
  [FACT.RESPECTFUL, FACT.DISRESPECTFUL],
  [FACT.SAFE, FACT.UNSAFE],
  [FACT.VEHICLE_OK, FACT.VEHICLE_ISSUE],
];

/** Is this set of facts allowed: only the role's facts, and nothing that contradicts itself (punctual and late). */
export function factsValid(bits, direction) {
  if (!Number.isInteger(bits) || bits < 0 || bits > 255) return false;
  if (bits & ~ALLOWED[direction]) return false;
  return pairs.every(([a, b]) => !(bits & a && bits & b));
}

const commitOf = (receiptId, rater, bits, nonce) =>
  hash(DOM_COMMIT, receiptId, rater, Uint8Array.of(bits), nonce);
const sigMsg = (kind, receiptId, rater, payload) =>
  concat(DOM_SIG, Uint8Array.of(kind), receiptId, rater, payload);

/** Step 1: publish only the hash. Keep `nonce` and `bits` to reveal later. */
export function commitRating({ receiptId, raterProfile, bits, nonce, identity }) {
  const commit = commitOf(receiptId, raterProfile, bits, nonce);
  return {
    receiptId,
    rater: raterProfile,
    commit,
    sig: sign(identity, sigMsg(1, receiptId, raterProfile, commit)),
    key: identity.pub,
  };
}
/** Step 2: open it. */
export function revealRating({ receiptId, raterProfile, bits, nonce, identity }) {
  const payload = new Writer().u8(bits).raw(nonce).finish();
  return {
    receiptId,
    rater: raterProfile,
    bits,
    nonce,
    sig: sign(identity, sigMsg(2, receiptId, raterProfile, payload)),
    key: identity.pub,
  };
}

export function encodeReveal(r) {
  return new Writer()
    .raw(r.receiptId)
    .raw(r.rater)
    .u8(r.bits)
    .raw(r.nonce)
    .raw(r.key)
    .raw(r.sig)
    .finish();
}
export function decodeReveal(bytes) {
  try {
    const rd = new Reader(bytes);
    const r = {
      receiptId: rd.raw(32),
      rater: rd.raw(32),
      bits: rd.u8(),
      nonce: rd.raw(16),
      key: rd.raw(32),
      sig: rd.raw(64),
    };
    rd.end();
    return r;
  } catch {
    return null;
  }
}

/**
 * Which ratings count for a receipt? `commits` and `reveals` are everything known for it. A reveal counts when it opens a commitment by the
 * same author, both signatures are valid under the key the author had (the caller passes the keys), the facts are allowed for the direction,
 * and either the other side committed too or the window closed.
 * @param {{id:Uint8Array, riderProfile:Uint8Array, driverProfile:Uint8Array, riderKey:Uint8Array, driverKey:Uint8Array, day:number}} receipt
 * @returns {{riderOnDriver:number|null, driverOnRider:number|null}} the facts (bits) that count, or null
 */
export function countedRatings({ receipt, commits, reveals, today }) {
  const out = { riderOnDriver: null, driverOnRider: null };
  const sideOf = (c) =>
    equalBytes(c.rater, receipt.riderProfile)
      ? 'rider'
      : equalBytes(c.rater, receipt.driverProfile)
        ? 'driver'
        : null;
  const committed = { rider: false, driver: false };
  const good = { rider: null, driver: null };
  for (const c of commits) {
    const side = sideOf(c);
    if (!side || !equalBytes(c.receiptId, receipt.id)) continue;
    const key = side === 'rider' ? receipt.riderKey : receipt.driverKey;
    if (equalBytes(c.key, key) && verify(c.key, sigMsg(1, c.receiptId, c.rater, c.commit), c.sig)) {
      committed[side] = true;
      good[side] = c;
    }
  }
  const windowClosed = today >= receipt.day + REVEAL_WINDOW_DAYS;
  for (const r of reveals) {
    const side = sideOf(r);
    const c = side && good[side];
    if (!c || !equalBytes(r.receiptId, receipt.id)) continue;
    const key = side === 'rider' ? receipt.riderKey : receipt.driverKey;
    const payload = new Writer().u8(r.bits).raw(r.nonce).finish();
    if (!equalBytes(r.key, key) || !verify(r.key, sigMsg(2, r.receiptId, r.rater, payload), r.sig))
      continue;
    if (!equalBytes(commitOf(r.receiptId, r.rater, r.bits, r.nonce), c.commit)) continue; // it must open exactly what was committed
    if (!factsValid(r.bits, side === 'rider' ? 'rider_rates_driver' : 'driver_rates_rider'))
      continue;
    if (!((committed.rider && committed.driver) || windowClosed)) continue; // nobody reads the other's words before committing their own
    if (side === 'rider') out.riderOnDriver = r.bits;
    else out.driverOnRider = r.bits;
  }
  return out;
}
