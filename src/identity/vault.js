/**
 * Where the identity lives on the phone: encrypted at rest, on this device only. Nothing here is ever uploaded.
 * The encryption key belongs in the OS secure storage; the (larger) ciphertext may live anywhere.
 */
import { chacha20poly1305 } from '@noble/ciphers/chacha.js';
import { Reader, Writer, concat, fromHex, toHex } from '../p2p/bytes';
import { FIELD_COUNT } from './fields';
import { MAX_PHOTO_BYTES, credentialRoot } from './commit';

export function encodeCredential(credential, attestation) {
  const w = new Writer().u8(2).raw(credential.masterSalt);
  for (const f of credential.fields) w.str(f);
  return w.blob(credential.photo).u16(attestation.validUntil).raw(attestation.sig).finish();
}

export function decodeCredential(bytes) {
  const r = new Reader(bytes);
  if (r.u8() !== 2) throw new RangeError('unknown credential version'); // an older credential is verified again
  const masterSalt = r.raw(32);
  const fields = [];
  for (let i = 0; i < FIELD_COUNT; i++) fields.push(r.str(256));
  const photo = r.blob(MAX_PHOTO_BYTES);
  const attestation = { validUntil: r.u16(), sig: r.raw(64) };
  r.end();
  return {
    credential: { fields, masterSalt, photo, root: credentialRoot(fields, masterSalt) },
    attestation,
  };
}

/** nonce(12) || ciphertext+tag. A fresh random nonce per sealing. */
export function sealLocal(key, plaintext, random) {
  const nonce = random(12);
  return concat(nonce, chacha20poly1305(key, nonce).encrypt(plaintext));
}
export function openLocal(key, blob) {
  return chacha20poly1305(key, blob.slice(0, 12)).decrypt(blob.slice(12));
}

const KEY = 'viajecito.kyc.key.v1';
const DATA = 'viajecito.kyc.data.v1';

export class Vault {
  /** @param {{keyStore:{get,set}, dataStore:{get,set}, random:(n:number)=>Uint8Array}} o */
  constructor({ keyStore, dataStore, random }) {
    Object.assign(this, { keyStore, dataStore, random });
  }

  async _key() {
    const saved = await this.keyStore.get(KEY);
    if (saved && /^[0-9a-f]{64}$/.test(saved)) return fromHex(saved);
    const key = this.random(32);
    await this.keyStore.set(KEY, toHex(key));
    return key;
  }

  async save(credential, attestation) {
    const blob = sealLocal(
      await this._key(),
      encodeCredential(credential, attestation),
      this.random,
    );
    await this.dataStore.set(DATA, toHex(blob));
  }

  /** @returns {Promise<{credential, attestation} | null>} null when absent or when anything does not authenticate */
  async load() {
    try {
      const raw = await this.dataStore.get(DATA);
      const keyHex = await this.keyStore.get(KEY);
      if (!raw || !keyHex) return null;
      return decodeCredential(openLocal(fromHex(keyHex), fromHex(raw)));
    } catch {
      return null;
    }
  }

  async erase() {
    await this.dataStore.set(DATA, '');
    await this.keyStore.set(KEY, '');
  }
}
