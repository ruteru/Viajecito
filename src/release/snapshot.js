/**
 * The signed registry ("snapshot"): the single document that says which builds of Viajecito are real.
 *
 *  - Authorised by a QUORUM (k of n) of release-signing keys. Hosting (GitHub, a store, a phone next to you)
 *    only distributes the bytes; it can withhold them but cannot forge or alter them.
 *  - Binary, deterministic, tiny: gossiped between phones exactly like other public data.
 *  - Monotonic `seq` (anti-rollback), `validUntil` (anti-freeze), `minSafeVersionCode` (forced-update floor).
 *  - Carries the signing roots for the NEXT snapshot, so keys rotate without any app update.
 */
import { Reader, Writer, concat, equalBytes, toHex, utf8 } from '../p2p/bytes';
import { hash, sign, verify } from '../p2p/crypto';

export const PLATFORM = { ANDROID: 1, IOS: 2 };
export const STATUS = { ACTIVE: 1, REVOKED: 2 };
export const REASON = { NONE: 0, VULNERABLE: 1, COMPROMISED: 2, MALICIOUS: 3, SUPERSEDED: 4 };
export const ARTIFACT = { APK: 1, AAB: 2, HERMES_BUNDLE: 3, IPA: 4, SOURCE_ARCHIVE: 5 };

export const MAX_SNAPSHOT_BYTES = 64 * 1024;
export const MAX_RELEASES = 500;
export const MAX_SIGNERS = 15;

const BODY_VERSION = 1;
const DOMAIN = utf8('viajecito/snapshot/v1');

/**
 * @typedef {Object} Release
 * @property {number} versionCode  @property {string} version
 * @property {number} status  @property {number} reason
 * @property {Uint8Array} sourceHash  sha256 of the canonical source tree (see scripts/release.js)
 * @property {{platform:number, kind:number, sha256:Uint8Array}[]} artifacts  audit data: hashes of what is distributed
 */

/**
 * @typedef {Object} Snapshot
 * @property {Uint8Array} networkId @property {number} seq @property {number} issuedAt @property {number} validUntil
 * @property {number} minSafeVersionCode
 * @property {{threshold:number, signers:string[]}} roots  keys that must sign the NEXT snapshot
 * @property {{[platform:number]: Uint8Array[]}} platformCerts  official app-signing certificate digests
 * @property {Release[]} releases
 */

export function encodeBody(s) {
  const w = new Writer().u8(BODY_VERSION).raw(s.networkId);
  w.u32(s.seq).u32(s.issuedAt).u32(s.validUntil).u32(s.minSafeVersionCode);
  w.u8(s.roots.threshold).u8(s.roots.signers.length);
  for (const k of s.roots.signers) w.raw(hexTo(k));
  const platforms = Object.keys(s.platformCerts)
    .map(Number)
    .sort((a, b) => a - b);
  w.u8(platforms.length);
  for (const p of platforms) {
    w.u8(p).u8(s.platformCerts[p].length);
    for (const c of s.platformCerts[p]) w.raw(c);
  }
  const rels = [...s.releases].sort((a, b) => a.versionCode - b.versionCode); // canonical order
  w.varint(rels.length);
  for (const r of rels) {
    w.u32(r.versionCode)
      .str(r.version)
      .u8(r.status)
      .u8(r.reason)
      .raw(r.sourceHash)
      .u8(r.artifacts.length);
    for (const a of r.artifacts) w.u8(a.platform).u8(a.kind).raw(a.sha256);
  }
  return w.finish();
}

const hexTo = (h) => Uint8Array.from(h.match(/../g).map((x) => parseInt(x, 16)));

export function decodeBody(body) {
  const r = new Reader(body);
  if (r.u8() !== BODY_VERSION) throw new RangeError('unknown snapshot version');
  const s = {
    networkId: r.raw(4),
    seq: r.u32(),
    issuedAt: r.u32(),
    validUntil: r.u32(),
    minSafeVersionCode: r.u32(),
  };
  const threshold = r.u8();
  const n = r.u8();
  if (n > MAX_SIGNERS) throw new RangeError('too many signers');
  const signers = [];
  for (let i = 0; i < n; i++) signers.push(toHex(r.raw(32)));
  s.roots = { threshold, signers };
  s.platformCerts = {};
  for (let i = r.u8(); i > 0; i--) {
    const p = r.u8();
    const certs = [];
    for (let j = r.u8(); j > 0; j--) certs.push(r.raw(32));
    s.platformCerts[p] = certs;
  }
  const count = r.varint();
  if (count > MAX_RELEASES) throw new RangeError('too many releases');
  s.releases = [];
  for (let i = 0; i < count; i++) {
    const rel = {
      versionCode: r.u32(),
      version: r.str(24),
      status: r.u8(),
      reason: r.u8(),
      sourceHash: r.raw(32),
      artifacts: [],
    };
    for (let j = r.u8(); j > 0; j--)
      rel.artifacts.push({ platform: r.u8(), kind: r.u8(), sha256: r.raw(32) });
    s.releases.push(rel);
  }
  r.end();
  return s;
}

/** Bytes every signer signs. Domain-separated so a snapshot signature can never be reused elsewhere. */
export const signingMessage = (body) => concat(DOMAIN, hash(body));

export function signBody(body, identity) {
  return { pub: identity.pub, sig: sign(identity, signingMessage(body)) };
}

/** Container: body | signatures. Signatures may be added by different people, in any order. */
export function assemble(body, signatures) {
  const w = new Writer().blob(body).u8(signatures.length);
  for (const s of signatures) w.raw(s.pub).raw(s.sig);
  return w.finish();
}

function parseContainer(bytes) {
  const r = new Reader(bytes);
  const body = r.blob(MAX_SNAPSHOT_BYTES);
  const sigs = [];
  for (let n = r.u8(); n > 0; n--) sigs.push({ pub: r.raw(32), sig: r.raw(64) });
  r.end();
  return { body, sigs };
}

/** Roots must be a strict-majority quorum of a sane number of keys. */
export function rootsAreSane(roots) {
  const n = roots.signers.length;
  return (
    n >= 1 &&
    n <= MAX_SIGNERS &&
    roots.threshold >= 1 &&
    roots.threshold <= n &&
    roots.threshold * 2 > n &&
    new Set(roots.signers).size === n
  );
}

/** Count distinct root keys with a valid signature over this body. Signatures by anyone else count for nothing. */
export function countQuorum(body, sigs, roots) {
  const msg = signingMessage(body);
  const seen = new Set();
  for (const { pub, sig } of sigs) {
    const k = toHex(pub);
    if (!roots.signers.includes(k) || seen.has(k)) continue;
    if (verify(pub, msg, sig)) seen.add(k);
  }
  return seen.size;
}

/**
 * @returns {{ok:true, snapshot:Snapshot, hashHex:string, signers:string[]} | {ok:false, reason:string}}
 * Reasons: MALFORMED, NO_ROOTS, WRONG_NETWORK, QUORUM, EXPIRED, BAD_ROOTS
 */
export function verifySnapshot(bytes, roots, { networkId, nowSec }) {
  let parts;
  let s;
  try {
    if (bytes.length > MAX_SNAPSHOT_BYTES) return { ok: false, reason: 'MALFORMED' };
    parts = parseContainer(bytes);
    s = decodeBody(parts.body);
  } catch {
    return { ok: false, reason: 'MALFORMED' };
  }
  if (!roots || !rootsAreSane(roots)) return { ok: false, reason: 'NO_ROOTS' };
  if (!equalBytes(s.networkId, networkId)) return { ok: false, reason: 'WRONG_NETWORK' };
  if (countQuorum(parts.body, parts.sigs, roots) < roots.threshold)
    return { ok: false, reason: 'QUORUM' };
  if (!rootsAreSane(s.roots)) return { ok: false, reason: 'BAD_ROOTS' };
  if (s.validUntil < nowSec) return { ok: false, reason: 'EXPIRED' };
  return { ok: true, snapshot: s, hashHex: toHex(hash(parts.body)), signers: [...roots.signers] };
}
