/**
 * ReleaseGuard: "is THIS build allowed on the network right now?", and the same question about any peer.
 *
 * It is the lowest layer of the design: the mesh router and the trip protocol refuse to run unless
 * `allowed()` is true, so an unregistered, revoked, outdated, unverifiable or unfresh build simply
 * cannot use the network. There is no "continue anyway".
 */
import { equalBytes, fromHex, toHex } from '../p2p/bytes';
import { STATUS, REASON, verifySnapshot } from './snapshot';

export const STATE = {
  OK: 'OK',
  NO_REGISTRY: 'NO_REGISTRY', // never verified a registry: connect (internet or any nearby phone)
  REGISTRY_STALE: 'REGISTRY_STALE', // registry expired: refresh it
  REGISTRY_CONFLICT: 'REGISTRY_CONFLICT', // two different quorum-signed snapshots with the same seq
  MUST_UPDATE: 'MUST_UPDATE', // below the safe floor
  DANGEROUS_BUILD: 'DANGEROUS_BUILD', // unregistered or revoked: not an official build
  UNVERIFIED_BUILD: 'UNVERIFIED_BUILD', // newer than the registry we hold: fetch a newer registry
};

export const CLASS = {
  OK: 'OK',
  UNREGISTERED: 'UNREGISTERED',
  REVOKED: 'REVOKED',
  OUTDATED: 'OUTDATED',
  UNVERIFIED_NEWER: 'UNVERIFIED_NEWER',
};

const STORE_KEY = 'viajecito.registry.v1';

export class ReleaseGuard {
  /**
   * @param {Object} o
   * @param {{threshold:number, signers:string[]}} o.roots  genesis roots baked into the app
   * @param {Uint8Array} o.networkId
   * @param {{versionCode:number, hash:Uint8Array}} o.build  THIS app's identity
   * @param {()=>number} o.nowSec
   * @param {{get:(k:string)=>Promise<string|null>, set:(k:string,v:string)=>Promise<void>}} [o.store]
   */
  constructor({ roots, networkId, build, nowSec, store }) {
    Object.assign(this, { roots, networkId, build, nowSec, store });
    this.snapshot = null;
    this.snapshotBytes = null;
    this.hashHex = null;
    this.conflict = false;
    this.listeners = [];
  }

  /** @returns {()=>void} unsubscribe */
  onChange(fn) {
    this.listeners.push(fn);
    return () => {
      this.listeners = this.listeners.filter((l) => l !== fn);
    };
  }

  get seq() {
    return this.snapshot ? this.snapshot.seq : 0;
  }

  /** Restore the last verified registry (including the roots we adopted) from secure storage. */
  async load() {
    const raw = await this.store?.get(STORE_KEY);
    if (!raw) return;
    try {
      const saved = JSON.parse(raw);
      const bytes = fromHex(saved.snapshot);
      // The device's own secure storage is trusted for what WE verified before: re-verify the snapshot under
      // the roots that verified it (not the ones it announces for its successor).
      const v = verifySnapshot(bytes, saved.verifiedWith, { networkId: this.networkId, nowSec: 0 });
      if (v.ok) this._adopt(v, bytes, false);
    } catch {
      /* corrupted storage: start empty, i.e. blocked until a registry is fetched */
    }
  }

  /**
   * Feed a signed registry from ANY source (HTTPS mirror, store listing, a neighbouring phone).
   * @returns {{result:'accepted'|'known'|'stale'|'conflict'|'rejected', reason?:string}}
   */
  ingest(bytes) {
    const v = verifySnapshot(bytes, this.roots, {
      networkId: this.networkId,
      nowSec: this.nowSec(),
    });
    if (!v.ok) return { result: 'rejected', reason: v.reason };
    const cur = this.snapshot;
    if (cur) {
      if (v.snapshot.seq < cur.seq) return { result: 'stale' }; // rollback protection
      if (v.snapshot.seq === cur.seq) {
        if (v.hashHex === this.hashHex) return { result: 'known' };
        this.conflict = true; // equivocation: quorum signed two different registries for one seq
        this._changed();
        return { result: 'conflict' };
      }
    }
    const verifiedWith = this.roots;
    this._adopt(v, bytes, true, verifiedWith);
    return { result: 'accepted' };
  }

  _adopt(v, bytes, persist, verifiedWith = this.roots) {
    this.snapshot = v.snapshot;
    this.snapshotBytes = bytes;
    this.hashHex = v.hashHex;
    this.roots = v.snapshot.roots; // key rotation: the next snapshot is checked against these
    this.conflict = false; // a higher seq supersedes a conflict
    if (persist) {
      this.store?.set(STORE_KEY, JSON.stringify({ snapshot: toHex(bytes), verifiedWith }));
    }
    this._changed();
  }

  _changed() {
    this.listeners.forEach((fn) => fn(this.status()));
  }

  /** Classify any build (ours or a peer's) against the registry we hold. */
  classify({ versionCode, hash }) {
    const s = this.snapshot;
    if (!s) return { cls: CLASS.UNREGISTERED };
    const rel = s.releases.find((r) => r.versionCode === versionCode);
    if (!rel) {
      const max = s.releases.reduce((m, r) => Math.max(m, r.versionCode), 0);
      return { cls: versionCode > max ? CLASS.UNVERIFIED_NEWER : CLASS.UNREGISTERED };
    }
    if (!equalBytes(rel.sourceHash, hash)) return { cls: CLASS.UNREGISTERED }; // same number, different code = tampered
    if (rel.status === STATUS.REVOKED) return { cls: CLASS.REVOKED, reason: rel.reason };
    if (versionCode < s.minSafeVersionCode) return { cls: CLASS.OUTDATED };
    return { cls: CLASS.OK };
  }

  /** The state of this app. Anything but OK disables the network (and the UI says why). */
  status() {
    if (!this.snapshot) return { state: STATE.NO_REGISTRY };
    if (this.conflict) return { state: STATE.REGISTRY_CONFLICT };
    if (this.nowSec() > this.snapshot.validUntil) return { state: STATE.REGISTRY_STALE };
    const { cls, reason } = this.classify(this.build);
    const latest = Math.max(
      ...this.snapshot.releases.filter((r) => r.status === STATUS.ACTIVE).map((r) => r.versionCode),
      0,
    );
    switch (cls) {
      case CLASS.OK:
        return { state: STATE.OK };
      case CLASS.OUTDATED:
        return { state: STATE.MUST_UPDATE, minSafe: this.snapshot.minSafeVersionCode, latest };
      case CLASS.UNVERIFIED_NEWER:
        return { state: STATE.UNVERIFIED_BUILD };
      default:
        return {
          state: STATE.DANGEROUS_BUILD,
          cls,
          reason: Object.keys(REASON).find((k) => REASON[k] === reason),
          latest,
        };
    }
  }

  allowed() {
    return this.status().state === STATE.OK;
  }

  /** Official signing-cert digests for a platform (used to check attestations). */
  officialCerts(platform) {
    return this.snapshot?.platformCerts[platform] ?? [];
  }
}
