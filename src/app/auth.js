/**
 * Unlocking the app on every access.
 *
 * What this proves, stated plainly: that the person holding the phone knows the PIN (or passes the phone's own biometric check).
 * It does NOT prove that this person is the one who was identity-verified: a family member's fingerprint enrolled on the phone, or a PIN
 * that was shared, would pass. That is why identity is also checked at the two other places that matter (the yearly repeat of the checks,
 * which expires the identity statement, and the counterpart comparing the verified photo with the person at the curb), and why
 * sensitive actions ask again. See docs/APP.md.
 */
import { scrypt } from '@noble/hashes/scrypt.js';
import { equalBytes, fromHex, toHex, utf8 } from '../p2p/bytes';

const KEY = 'viajecito.lock.v1';
export const PIN_LENGTH = 6;
export const FREE_ATTEMPTS = 5; // then the waiting time doubles, from 30 s up to one hour
export const DEFAULT_PARAMS = { N: 2 ** 14, r: 8, p: 1, dkLen: 32 };

export const pinIsValid = (pin) =>
  typeof pin === 'string' && new RegExp(`^\\d{${PIN_LENGTH}}$`).test(pin);
/** Reject the PINs everybody tries first. */
export const pinIsWeak = (pin) =>
  /^(\d)\1+$/.test(pin) ||
  '0123456789'.includes(pin) ||
  '9876543210'.includes(pin) ||
  pin === '123123' ||
  pin === '121212';

export const lockoutSeconds = (failures) =>
  failures < FREE_ATTEMPTS ? 0 : Math.min(3600, 30 * 2 ** (failures - FREE_ATTEMPTS));

export class AppLock {
  /**
   * @param {{store:{get,set}, random:(n:number)=>Uint8Array, nowSec:()=>number, params?:object}} o
   * `params` are the scrypt cost parameters (tests use tiny ones).
   */
  constructor({ store, random, nowSec, params = DEFAULT_PARAMS }) {
    Object.assign(this, { store, random, nowSec, params });
    this.unlockedAt = null;
    this.autoLockSeconds = 60;
  }

  async _load() {
    const raw = await this.store.get(KEY);
    try {
      return raw ? JSON.parse(raw) : null;
    } catch {
      return null;
    }
  }
  async _save(v) {
    await this.store.set(KEY, JSON.stringify(v));
  }
  _hash(pin, salt, params) {
    return scrypt(utf8(pin), salt, params);
  }

  async isSetup() {
    return !!(await this._load())?.hash;
  }

  /** @returns {Promise<{ok:true}|{ok:false, reason:'FORMAT'|'WEAK'}>} */
  async setupPin(pin) {
    if (!pinIsValid(pin)) return { ok: false, reason: 'FORMAT' };
    if (pinIsWeak(pin)) return { ok: false, reason: 'WEAK' };
    const salt = this.random(16);
    await this._save({
      salt: toHex(salt),
      hash: toHex(this._hash(pin, salt, this.params)),
      params: this.params,
      failures: 0,
      lockedUntil: 0,
    });
    this.markUnlocked();
    return { ok: true };
  }

  /** @returns {Promise<{ok:true}|{ok:false, reason:'NOT_SET'|'LOCKED_OUT'|'WRONG', waitSeconds?:number, attemptsBeforeWait?:number}>} */
  async verifyPin(pin) {
    const s = await this._load();
    if (!s?.hash) return { ok: false, reason: 'NOT_SET' };
    const now = this.nowSec();
    if (s.lockedUntil > now)
      return { ok: false, reason: 'LOCKED_OUT', waitSeconds: s.lockedUntil - now };
    const good =
      pinIsValid(pin) && equalBytes(this._hash(pin, fromHex(s.salt), s.params), fromHex(s.hash));
    if (good) {
      await this._save({ ...s, failures: 0, lockedUntil: 0 });
      this.markUnlocked();
      return { ok: true };
    }
    const failures = s.failures + 1;
    const wait = lockoutSeconds(failures);
    await this._save({ ...s, failures, lockedUntil: wait ? now + wait : 0 });
    return wait
      ? { ok: false, reason: 'LOCKED_OUT', waitSeconds: wait }
      : { ok: false, reason: 'WRONG', attemptsBeforeWait: FREE_ATTEMPTS - failures };
  }

  async changePin(oldPin, newPin) {
    const v = await this.verifyPin(oldPin);
    if (!v.ok) return v;
    return this.setupPin(newPin);
  }

  /** The phone's own biometric check passed: unlocks, but cannot replace the PIN (it is the fallback and the reset path). */
  markUnlocked() {
    this.unlockedAt = this.nowSec();
  }
  lock() {
    this.unlockedAt = null;
  }
  needsUnlock() {
    return this.unlockedAt === null || this.nowSec() - this.unlockedAt > this.autoLockSeconds;
  }
  /** For sensitive actions (going on duty, changing payout details): was the last unlock very recent? */
  recentlyUnlocked(maxSeconds = 120) {
    return this.unlockedAt !== null && this.nowSec() - this.unlockedAt <= maxSeconds;
  }
}
