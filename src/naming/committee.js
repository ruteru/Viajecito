/**
 * A naming node: one member of the committee that holds a share of the network's secret. Plural, key pinned and replaceable like the relays
 * (docs/NETWORK.md): the committee list and each node's public share are published in the signed release registry. What a node does:
 *
 *  - ANSWER blinded queries (`evaluate`), rationed per client: a node never sees a CUIL, and a client cannot try millions of guesses.
 *  - REGISTER a root once: the first ledger to claim a root gets a signed certificate; a second claim on the same root is refused (one person,
 *    one profile). The node stores root, ledger id and the identity keys of the profile, and never learns a name.
 *  - RESOLVE a dynamic id to the profile when there is a reason it accepts, and write every resolution in a signed, public log.
 *
 * What a single node can do, said plainly: it knows the pseudonymous roots, so it can follow a profile across epochs. It cannot turn a root into
 * a CUIL (that needs t shares to compute the function on guesses). Collusion of t nodes could try guesses offline, so t must be large enough and
 * the nodes independent. Which nodes, how many, and under what rules they resolve are governance decisions (docs/REPUTATION.md).
 */
import { Writer, equalBytes, toHex, utf8 } from '../p2p/bytes';
import { hash, sign, verify } from '../p2p/crypto';
import { evaluateShare } from './oprf';
import { dynamicId, epochOf } from './ids';

const DOM_CERT = utf8('viajecito/naming/certificate/v1');
const DOM_LOG = utf8('viajecito/naming/log/v1');
export const RESOLVE_PURPOSE = { SUSPENSION: 1, IMPERSONATION: 2, AUDIT: 3 };

export class NamingNode {
  /**
   * @param {{share:{index:number,secret:bigint,pub:object}, identity:{seed:Uint8Array,pub:Uint8Array}, random:Function, nowSec:()=>number,
   *   authorizeRegister:(evidence:any, ctx:{root:Uint8Array, ledgerId:Uint8Array, key:Uint8Array})=>boolean,
   *   authorizeResolve:(request:any)=>boolean, maxQueries?:number, windowSec?:number}} o
   * `authorizeRegister` decides whether the evidence is enough (stage 2: a hardware attestation of the official build, challenge bound to the
   * three values, plus the build's statement that the KYC checks passed). There is NO default: a node that approves everything would let anybody
   * claim any root.
   */
  constructor(o) {
    Object.assign(this, o);
    this.maxQueries ??= 5;
    this.windowSec ??= 3600;
    this.queries = new Map(); // client id -> timestamps
    this.roots = new Map(); // root hex -> { ledgerId, keys: Set<hex> }
    this.keyIndex = new Map(); // identity key hex -> root hex
    this.log = [];
  }

  /** Answer one blinded query. `clientId` is whatever the transport can bind to a device (its attested key): the limit is per device, not per input. */
  evaluate(clientId, blinded) {
    const now = this.nowSec();
    const recent = (this.queries.get(clientId) ?? []).filter((t) => now - t < this.windowSec);
    if (recent.length >= this.maxQueries) throw new Error('RATE_LIMITED');
    recent.push(now);
    this.queries.set(clientId, recent);
    return evaluateShare(this.share, blinded, this.random);
  }

  /** @returns {{ok:true, index:number, sig:Uint8Array} | {ok:false, reason:'NOT_AUTHORIZED'|'EXISTS'}} */
  register({ root, ledgerId, key, evidence }) {
    if (!this.authorizeRegister(evidence, { root, ledgerId, key }))
      return { ok: false, reason: 'NOT_AUTHORIZED' };
    const rh = toHex(root);
    const have = this.roots.get(rh);
    if (have && !equalBytes(have.ledgerId, ledgerId)) return { ok: false, reason: 'EXISTS' }; // deliberately does NOT say which ledger
    if (!have) this.roots.set(rh, { ledgerId, keys: new Set() });
    this.roots.get(rh).keys.add(toHex(key));
    this.keyIndex.set(toHex(key), rh);
    return {
      ok: true,
      index: this.share.index,
      sig: sign(this.identity, hash(DOM_CERT, ledgerId)),
    };
  }

  /** The ledger owner added a key (a key change or an accepted succession, verified from the ledger): follow it. */
  addKey(ledgerId, key) {
    for (const [rh, rec] of this.roots)
      if (equalBytes(rec.ledgerId, ledgerId)) {
        rec.keys.add(toHex(key));
        this.keyIndex.set(toHex(key), rh);
        return true;
      }
    return false;
  }

  /** The profile an identity key belongs to, for the network's own use (reports, flags). Returns the root hex or null. */
  rootOfKey(keyHex) {
    return this.keyIndex.get(keyHex) ?? null;
  }
  keysOfRoot(rootHex) {
    return [...(this.roots.get(rootHex)?.keys ?? [])];
  }

  /**
   * Which profile is behind this dynamic id of this epoch? Only for a purpose the node's policy accepts, and every call is written to the log
   * whether it succeeds or not: the people resolved can see how often, and for what, they were looked up.
   * @returns {{ok:true, root:string, ledgerId:Uint8Array} | {ok:false, reason:string}}
   */
  resolve({ id, epoch, purpose, evidence }) {
    const allowed =
      Object.values(RESOLVE_PURPOSE).includes(purpose) &&
      this.authorizeResolve({ purpose, evidence, id, epoch });
    let found = null;
    if (allowed)
      for (const [rh, rec] of this.roots)
        if (equalBytes(dynamicId(hexToBytes(rh), epoch), id))
          found = { root: rh, ledgerId: rec.ledgerId };
    const entry = {
      day: Math.floor(this.nowSec() / 86400),
      purpose,
      idHash: hash(id),
      allowed,
      found: !!found,
    };
    const msg = hash(
      DOM_LOG,
      new Writer()
        .u32(this.log.length)
        .u16(entry.day)
        .u8(purpose)
        .raw(entry.idHash)
        .u8(allowed ? 1 : 0)
        .u8(found ? 1 : 0)
        .finish(),
    );
    this.log.push({ ...entry, sig: sign(this.identity, msg) });
    if (!allowed) return { ok: false, reason: 'NOT_AUTHORIZED' };
    return found ? { ok: true, ...found } : { ok: false, reason: 'UNKNOWN' };
  }

  /** The profile owner's own devices and the network find the current dynamic id this way. */
  currentDynamicId(rootHex, day) {
    return dynamicId(hexToBytes(rootHex), epochOf(day));
  }
}

const hexToBytes = (h) => Uint8Array.from(h.match(/../g), (x) => parseInt(x, 16));

// ---- the proof inside a ledger's first entry ---------------------------------------------------------------------------------------------

/** What the genesis entry carries: at least t committee nodes signed "a unique profile exists for this ledger id". */
export function encodeGenesisProof(certs) {
  const w = new Writer().u8(certs.length);
  for (const c of certs) w.u8(c.index).raw(c.sig);
  return w.finish();
}

/**
 * The policy to hand to `verifyLedger` as `onGenesis`: the proof must hold t valid signatures, from distinct committee nodes, over THIS ledger id.
 * @param {{committee:Map<number,Uint8Array>, t:number}} o  node index to the node's public key (from the signed registry)
 */
export function committeeGenesisPolicy({ committee, t }) {
  return ({ proof, profileId }) => {
    try {
      const n = proof[0];
      const seen = new Set();
      let good = 0;
      for (let i = 0; i < n; i++) {
        const index = proof[1 + i * 65];
        const sig = proof.subarray(2 + i * 65, 2 + i * 65 + 64);
        const pub = committee.get(index);
        if (!pub || seen.has(index)) continue;
        seen.add(index);
        if (verify(pub, hash(DOM_CERT, profileId), sig)) good++;
      }
      return good >= t;
    } catch {
      return false;
    }
  };
}
