/**
 * The ledger of one profile: an append only chain of entries, each naming the hash of the one before and signed by the profile's key at that
 * moment. Anybody can hold a copy and anybody can check it. What it guarantees, and what it does not:
 *
 *  - EDITING an entry breaks every hash after it. DELETING or REORDERING does too.
 *  - OMITTING a receipt from the owner's copy is visible: the receipt names where BOTH ledgers stood (`riderPrev`, `driverPrev`) and both
 *    parties hold it, signed. The other party can publish it, and the owner's ledger then has a gap it cannot explain.
 *  - SHOWING TWO HISTORIES (two different entries at the same position, both signed by the owner's key) is an equivocation: the two signed
 *    entries are a proof anyone can verify, and the profile is marked invalid (`compareLedgers`).
 *  - ROLLING BACK to hide recent entries contradicts a checkpoint the owner already signed and published (`evaluateProfile`).
 *  - The dates are the author's word until witnesses co-sign checkpoints (stage 2): they cannot go backwards inside a ledger.
 * It does NOT stop an owner from never publishing at all, and it does not say a receipt is TRUE beyond "both parties signed it".
 */
import { Reader, Writer, equalBytes, toHex, utf8 } from '../p2p/bytes';
import { hash, sign, verify } from '../p2p/crypto';
import { ledgerIdOf } from '../naming/ids';
import { ZERO32, decodeReceipt, verifyReceipt } from './receipt';

export const ENTRY = { GENESIS: 0, RECEIPT: 1, KEY_CHANGE: 2, SUCCESSION: 3 };
/** How long a claim to take over a profile from a new device waits, in public, for the old key to contest it. */
export const SUCCESSION_DAYS = 14;
const DOM_ENTRY = utf8('viajecito/rep/entry/v1');
const DOM_CLAIM = utf8('viajecito/rep/claim/v1');
const DOM_CONTEST = utf8('viajecito/rep/contest/v1');
const DOM_CP = utf8('viajecito/rep/checkpoint/v1');

const u32 = (n) => new Writer().u32(n).finish();
const u16 = (n) => new Writer().u16(n).finish();

export const entryHash = (profileId, e) =>
  hash(DOM_ENTRY, profileId, Uint8Array.of(e.type), u32(e.seq), e.prev, u16(e.day), e.body);

/** `body` for each type: GENESIS key + proof; RECEIPT the encoded receipt; KEY_CHANGE the new key; SUCCESSION the claim. */
export const genesisBody = (key, proof = new Uint8Array(0)) =>
  new Writer().raw(key).blob(proof).finish();

/** @param {{profileId:Uint8Array, type:number, seq:number, prev:Uint8Array, day:number, body:Uint8Array, signer:object, cosigner?:object}} o */
export function buildEntry({ profileId, type, seq, prev, day, body, signer, cosigner }) {
  const e = { type, seq, prev, day, body };
  const h = entryHash(profileId, e);
  return { ...e, hash: h, sig: sign(signer, h), sig2: cosigner ? sign(cosigner, h) : null };
}

export function encodeEntry(e) {
  const w = new Writer()
    .u8(e.type)
    .u32(e.seq)
    .raw(e.prev)
    .u16(e.day)
    .blob(e.body)
    .raw(e.sig)
    .u8(e.sig2 ? 1 : 0);
  if (e.sig2) w.raw(e.sig2);
  return w.finish();
}
export function decodeEntry(bytes, profileId) {
  try {
    const r = new Reader(bytes);
    const e = {
      type: r.u8(),
      seq: r.u32(),
      prev: r.raw(32),
      day: r.u16(),
      body: r.blob(1024),
      sig: r.raw(64),
      sig2: null,
    };
    if (r.u8()) e.sig2 = r.raw(64);
    r.end();
    return { ...e, hash: entryHash(profileId, e) };
  } catch {
    return null;
  }
}

// ---- taking a profile to another device ------------------------------------------------------------------------------------------------

/** A claim by a NEW key to continue the profile. Published for SUCCESSION_DAYS before it can take effect. */
export function buildClaim(profileId, newIdentity, day) {
  const claimHash = hash(DOM_CLAIM, profileId, newIdentity.pub, u16(day));
  return { newKey: newIdentity.pub, day, sig: sign(newIdentity, claimHash), hash: claimHash };
}
export const encodeClaim = (c) => new Writer().raw(c.newKey).u16(c.day).raw(c.sig).finish();
export function decodeClaim(bytes, profileId) {
  try {
    const r = new Reader(bytes);
    const c = { newKey: r.raw(32), day: r.u16(), sig: r.raw(64) };
    r.end();
    const h = hash(DOM_CLAIM, profileId, c.newKey, u16(c.day));
    return verify(c.newKey, h, c.sig) ? { ...c, hash: h } : null;
  } catch {
    return null;
  }
}
/** The OLD key, still in the owner's hands, says "this was not me". It can be published at any time before the claim takes effect. */
export const buildContest = (identity, claimHash) => ({
  claimHash,
  sig: sign(identity, hash(DOM_CONTEST, claimHash)),
});

// ---- verifying a ledger ----------------------------------------------------------------------------------------------------------------

/**
 * @param {Uint8Array} profileId
 * @param {object[]} entries
 * @param {{contests?:{claimHash:Uint8Array, sig:Uint8Array}[], today?:number, onGenesis?:(o:{key:Uint8Array, proof:Uint8Array})=>boolean}} [opt]
 *   `contests`: contests the checking phone knows of. `today`: days since 2020-01-01, entries dated later are refused. `onGenesis`: policy for the
 *   proof that ties the first key to the person (stage 2: a device attestation and the KYC result); the default accepts any and WARNS.
 * @returns {{ok:boolean, problems:{seq:number, code:string}[], warnings:string[], state:{key:Uint8Array|null, head:Uint8Array, count:number, receipts:object[]}}}
 *   `state` is the state after the longest valid prefix
 */
export function verifyLedger(
  profileId,
  entries,
  { contests = [], today = null, onGenesis = null } = {},
) {
  const state = { key: null, head: ZERO32, count: 0, receipts: [], lastDay: 0, keyHistory: [] };
  const warnings = [];
  const problems = [];
  const fail = (seq, code) => {
    problems.push({ seq, code });
    return { ok: false, problems, warnings, state };
  };
  const knownContests = new Map(contests.map((c) => [toHex(c.claimHash), c]));

  for (let i = 0; i < entries.length; i++) {
    const e = entries[i];
    if (e.seq !== i) return fail(i, 'BAD_SEQ');
    if (!equalBytes(e.prev, state.head)) return fail(i, 'BAD_PREV');
    if (e.day < state.lastDay) return fail(i, 'DAY_BACKWARDS');
    if (today !== null && e.day > today + 1) return fail(i, 'FUTURE_DAY');
    const h = entryHash(profileId, e);
    if (e.hash && !equalBytes(e.hash, h)) return fail(i, 'BAD_HASH');
    if ((i === 0) !== (e.type === ENTRY.GENESIS))
      return fail(i, i === 0 ? 'NO_GENESIS' : 'LATE_GENESIS');

    if (e.type === ENTRY.GENESIS) {
      let key;
      let proof;
      try {
        const r = new Reader(e.body);
        key = r.raw(32);
        proof = r.blob(8192);
        r.end();
      } catch {
        return fail(i, 'BAD_BODY');
      }
      if (!verify(key, h, e.sig)) return fail(i, 'BAD_SIGNATURE');
      if (!equalBytes(profileId, ledgerIdOf(key))) return fail(i, 'LEDGER_ID_MISMATCH'); // a ledger is named by its first key
      if (onGenesis && !onGenesis({ key, proof, profileId })) return fail(i, 'GENESIS_REFUSED');
      if (!onGenesis) warnings.push('NO_IDENTITY_PROOF');
      state.key = key;
      state.keyHistory.push({ seq: i, key });
    } else if (e.type === ENTRY.RECEIPT) {
      const rc = decodeReceipt(e.body);
      if (!rc) return fail(i, 'BAD_BODY');
      const v = verifyReceipt(rc);
      if (!v.ok) return fail(i, `BAD_RECEIPT:${v.reason}`);
      const isRider = equalBytes(rc.riderProfile, profileId);
      const isDriver = equalBytes(rc.driverProfile, profileId);
      if (isRider === isDriver) return fail(i, 'NOT_A_PARTY');
      const [ownKey, ownPrev] = isRider
        ? [rc.riderKey, rc.riderPrev]
        : [rc.driverKey, rc.driverPrev];
      if (!equalBytes(ownKey, state.key)) return fail(i, 'WRONG_KEY'); // the profile's key at this point must be the one that signed the receipt
      if (!equalBytes(ownPrev, e.prev)) return fail(i, 'RECEIPT_PREV_MISMATCH'); // the receipt promised where this ledger stood
      if (rc.day > e.day) return fail(i, 'RECEIPT_AFTER_ENTRY');
      if (!verify(state.key, h, e.sig)) return fail(i, 'BAD_SIGNATURE');
      if (state.receipts.some((x) => equalBytes(x.receipt.id, rc.id)))
        return fail(i, 'DUPLICATE_RECEIPT');
      state.receipts.push({ receipt: rc, role: isRider ? 'rider' : 'driver', seq: i, day: e.day });
    } else if (e.type === ENTRY.KEY_CHANGE) {
      if (e.body.length !== 32 || !e.sig2) return fail(i, 'BAD_BODY');
      if (!verify(state.key, h, e.sig)) return fail(i, 'BAD_SIGNATURE');
      if (!verify(e.body, h, e.sig2)) return fail(i, 'BAD_SIGNATURE'); // the new key proves it holds the key
      state.key = e.body;
      state.keyHistory.push({ seq: i, key: e.body });
    } else if (e.type === ENTRY.SUCCESSION) {
      const claim = decodeClaim(e.body, profileId);
      if (!claim) return fail(i, 'BAD_CLAIM');
      if (!verify(claim.newKey, h, e.sig)) return fail(i, 'BAD_SIGNATURE');
      if (e.day < claim.day + SUCCESSION_DAYS) return fail(i, 'SUCCESSION_TOO_EARLY');
      const c = knownContests.get(toHex(claim.hash));
      if (c && verify(state.key, hash(DOM_CONTEST, c.claimHash), c.sig))
        return fail(i, 'SUCCESSION_CONTESTED');
      state.key = claim.newKey;
      state.keyHistory.push({ seq: i, key: claim.newKey });
    } else {
      return fail(i, 'UNKNOWN_TYPE');
    }
    state.head = h;
    state.count = i + 1;
    state.lastDay = e.day;
  }
  return { ok: true, problems, warnings, state };
}

/** The key that signed (or would sign) entry `seq`: the state after the entries before it. */
export const keyBefore = (profileId, entries, seq, opt) =>
  verifyLedger(profileId, entries.slice(0, seq), opt).state.key;

// ---- checkpoints and forks ---------------------------------------------------------------------------------------------------------------

/**
 * The owner's signed statement of where the ledger stands: published openly, many phones keep it, and later any ledger that contradicts it is
 * caught. In public it is named by the DYNAMIC id of the epoch (`handle`, see src/naming): outsiders cannot connect two of them, the owner's other
 * devices compute the handle and find it, and the naming nodes resolve it. A phone matches a checkpoint to a ledger by the signing key and the
 * head hash, not by name, so the stable ledger id never has to appear next to a checkpoint.
 */
export function buildCheckpoint({ profileId, seq, head, day, identity, handle = ZERO32 }) {
  const h = hash(DOM_CP, handle, u32(seq), head, u16(day));
  return { profileId, handle, seq, head, day, key: identity.pub, sig: sign(identity, h) };
}
export const checkpointValid = (cp) =>
  verify(cp.key, hash(DOM_CP, cp.handle ?? ZERO32, u32(cp.seq), cp.head, u16(cp.day)), cp.sig);

/**
 * Compare two copies of the same profile's ledger. Where they first differ, if both entries are validly signed by the key the profile had at
 * that point, the owner signed two histories: an EQUIVOCATION. A difference where one side is a succession is a DISPUTE, not a proof.
 * @returns {null | {kind:'EQUIVOCATION'|'DISPUTED_SUCCESSION', seq:number}}
 */
export function compareLedgers(profileId, a, b, opt) {
  const n = Math.min(a.length, b.length);
  let i = 0;
  while (i < n && equalBytes(entryHash(profileId, a[i]), entryHash(profileId, b[i]))) i++;
  if (i === n) return null; // one is a prefix of the other: no conflict
  const key = keyBefore(profileId, a, i, opt);
  if (!key) return null;
  const signedByKey = (e) => verify(key, entryHash(profileId, e), e.sig);
  if (a[i].type === ENTRY.SUCCESSION || b[i].type === ENTRY.SUCCESSION)
    return { kind: 'DISPUTED_SUCCESSION', seq: i };
  return signedByKey(a[i]) && signedByKey(b[i]) ? { kind: 'EQUIVOCATION', seq: i } : null;
}

/**
 * The public verdict on a profile, computed by whoever asks: VALID, INVALID with the reasons, or UNVERIFIABLE (nothing to check, or a disputed
 * succession that the old key has not contested yet).
 * @param {{profileId:Uint8Array, entries:object[], checkpoints?:object[], others?:object[][], contests?:object[], publicReceipts?:object[], today?:number, onGenesis?:Function}} o
 */
export function evaluateProfile({
  profileId,
  entries,
  checkpoints = [],
  others = [],
  contests = [],
  publicReceipts = [],
  today = null,
  onGenesis = null,
}) {
  const opt = { contests, today, onGenesis };
  if (!entries.length) return { status: 'UNVERIFIABLE', reasons: ['EMPTY'] };
  const v = verifyLedger(profileId, entries, opt);
  if (!v.ok)
    return {
      status: 'INVALID',
      reasons: v.problems.map((p) => `${p.code}@${p.seq}`),
      state: v.state,
    };
  const reasons = [];
  const keys = v.state.keyHistory;
  for (const cp of checkpoints) {
    if (!checkpointValid(cp)) continue; // a checkpoint nobody signed proves nothing; one signed by another key is ignored below
    if (entries.length <= cp.seq) {
      // the owner said the ledger reached seq and this copy stops short: it was cut. Only a key the profile really had can say so.
      if (keys.some((k) => equalBytes(k.key, cp.key))) reasons.push(`TRUNCATED@${cp.seq}`);
      continue;
    }
    // the key the profile had after entry seq; the checkpoint must be signed by it
    const at = [...keys].reverse().find((k) => k.seq <= cp.seq);
    if (!at || !equalBytes(at.key, cp.key)) continue;
    if (!equalBytes(entries[cp.seq].hash ?? entryHash(profileId, entries[cp.seq]), cp.head))
      reasons.push(`FORK@${cp.seq}`); // two heads, one key
  }
  // a receipt this profile signed that its own ledger leaves out. It named where the ledger stood (`prev`); if the ledger went on from there with
  // something else, the owner signed two continuations of the same point: omission is not a gap, it is an equivocation anybody can verify.
  for (const rc of publicReceipts) {
    if (!verifyReceipt(rc).ok) continue;
    const isRider = equalBytes(rc.riderProfile, profileId);
    if (!isRider && !equalBytes(rc.driverProfile, profileId)) continue;
    if (v.state.receipts.some((x) => equalBytes(x.receipt.id, rc.id))) continue;
    const [ownKey, ownPrev] = isRider ? [rc.riderKey, rc.riderPrev] : [rc.driverKey, rc.driverPrev];
    const j = equalBytes(ownPrev, ZERO32)
      ? -1
      : entries.findIndex((e) => equalBytes(e.hash ?? entryHash(profileId, e), ownPrev));
    if (j === -1 && !equalBytes(ownPrev, ZERO32)) continue; // it continues a point this copy does not have: nothing to compare
    const next = j + 1;
    if (next >= entries.length) continue; // the ledger has not moved past that point yet: just not published yet
    const at = [...keys].reverse().find((k) => k.seq < next); // the key that would sign entry `next` is the one before it
    if (at && equalBytes(at.key, ownKey)) reasons.push(`OMITTED@${next}`);
  }
  let disputed = false;
  for (const other of others) {
    const f = compareLedgers(profileId, entries, other, opt);
    if (f?.kind === 'EQUIVOCATION') reasons.push(`FORK@${f.seq}`);
    else if (f?.kind === 'DISPUTED_SUCCESSION') disputed = true;
  }
  if (reasons.length) return { status: 'INVALID', reasons, state: v.state };
  if (disputed) return { status: 'UNVERIFIABLE', reasons: ['DISPUTED_SUCCESSION'], state: v.state };
  return { status: 'VALID', reasons: [], warnings: v.warnings, state: v.state };
}
