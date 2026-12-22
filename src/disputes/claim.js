/**
 * A dispute claim: a signed statement "this is what I say happened on trip T", bound by hash to the trip record
 * it relies on. It carries no personal data (keys, amounts, hashes). Arbiters get the full records from the
 * parties; every fact in them can be verified offline (see p2p/tripLog verifyRecord).
 */
import { Reader, Writer, concat, toHex, utf8 } from '../p2p/bytes';
import { hash, sign, verify } from '../p2p/crypto';
import { encodeRecord, verifyRecord } from '../p2p/tripLog';

export const CLAIM = {
  NON_PAYMENT: 1,
  UNDERPAYMENT: 2,
  DAMAGE: 3,
  OVERCHARGE: 4,
  NO_SHOW: 5,
  OTHER: 9,
};
export const ROLE = { RIDER: 1, DRIVER: 2 };
/** A claim must be filed within 72 hours of the trip request. Old claims cannot be checked against fresh evidence. */
export const CLAIM_WINDOW_SECONDS = 72 * 3600;
export const MAX_CLAIM_EVIDENCE = 16;

const DOMAIN = utf8('viajecito/claim/v1');

export const recordHash = (record) => hash(encodeRecord(record));

/**
 * @param {Object} o
 * @param {object} o.record  the claimant's own exported record
 * @param {'rider'|'driver'} o.role
 * @param {{seed:Uint8Array,pub:Uint8Array}} o.claimant  the claimant's long-term identity
 * @param {number} o.type  CLAIM.*
 * @param {number} o.amountPesos  what the claimant asks for (0 for none)
 * @param {Uint8Array[]} [o.evidence]  sha256 hashes of files the claimant will show (photos, statements)
 * @param {number} o.nowSec
 * @returns {Uint8Array | null} null when the record is invalid or the key is not that party's
 */
export function buildClaim({
  record,
  role,
  claimant,
  type,
  amountPesos = 0,
  evidence = [],
  nowSec,
}) {
  const v = verifyRecord(record);
  if (!v.ok || evidence.length > MAX_CLAIM_EVIDENCE) return null;
  const mine = role === 'rider' ? v.riderPub : v.driver.pub;
  if (toHex(claimant.pub) !== mine) return null;
  if (!Object.values(CLAIM).includes(type) || !Number.isInteger(amountPesos) || amountPesos < 0)
    return null;

  const w = new Writer()
    .u8(1)
    .raw(record.tripId)
    .u8(role === 'rider' ? ROLE.RIDER : ROLE.DRIVER)
    .raw(fromHexKey(v.riderPub))
    .raw(fromHexKey(v.driver.pub))
    .u8(type)
    .u32(amountPesos)
    .u32(nowSec)
    .raw(recordHash(record))
    .u8(evidence.length);
  for (const e of evidence) w.raw(e);
  const body = w.finish();
  return concat(body, sign(claimant, concat(DOMAIN, hash(body))));
}

const fromHexKey = (h) => Uint8Array.from(h.match(/../g).map((x) => parseInt(x, 16)));

/** @returns {object | null} the claim with its signature verified against the claimant's key */
export function parseClaim(bytes) {
  try {
    const r = new Reader(bytes);
    if (r.u8() !== 1) return null;
    const c = {
      tripId: r.raw(8),
      role: r.u8(),
      riderPub: r.raw(32),
      driverPub: r.raw(32),
      type: r.u8(),
      amountPesos: r.u32(),
      filedAt: r.u32(),
      recordHash: r.raw(32),
      evidence: [],
    };
    for (let n = r.u8(); n > 0; n--) c.evidence.push(r.raw(32));
    const bodyEnd = r.i;
    const sig = r.raw(64);
    r.end();
    const claimantPub =
      c.role === ROLE.RIDER ? c.riderPub : c.role === ROLE.DRIVER ? c.driverPub : null;
    if (!claimantPub || c.evidence.length > MAX_CLAIM_EVIDENCE) return null;
    if (!verify(claimantPub, concat(DOMAIN, hash(bytes.slice(0, bodyEnd))), sig)) return null;
    return {
      ...c,
      claimantPub,
      respondentPub: c.role === ROLE.RIDER ? c.driverPub : c.riderPub,
      id: toHex(hash(bytes).slice(0, 8)),
    };
  } catch {
    return null;
  }
}

export const claimIsTimely = (claim, startedAt) =>
  claim.filedAt >= startedAt && claim.filedAt - startedAt <= CLAIM_WINDOW_SECONDS;
