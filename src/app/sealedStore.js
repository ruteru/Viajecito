/** A small encrypted-at-rest slot for one blob (driver credentials, for example). Same scheme as the identity vault. */
import { fromHex, toHex } from '../p2p/bytes';
import { openLocal, sealLocal } from '../identity/vault';

const KEY = 'viajecito.sealed.key.v1';

export class SealedStore {
  constructor({ keyStore, dataStore, random, name }) {
    Object.assign(this, { keyStore, dataStore, random, name });
  }
  async _key() {
    const saved = await this.keyStore.get(KEY);
    if (saved && /^[0-9a-f]{64}$/.test(saved)) return fromHex(saved);
    const key = this.random(32);
    await this.keyStore.set(KEY, toHex(key));
    return key;
  }
  async save(bytes) {
    await this.dataStore.set(
      `viajecito.sealed.${this.name}`,
      toHex(sealLocal(await this._key(), bytes, this.random)),
    );
  }
  /** null when absent or when anything fails to authenticate */
  async load() {
    try {
      const raw = await this.dataStore.get(`viajecito.sealed.${this.name}`);
      const keyHex = await this.keyStore.get(KEY);
      return raw && keyHex ? openLocal(fromHex(keyHex), fromHex(raw)) : null;
    } catch {
      return null;
    }
  }
  async erase() {
    await this.dataStore.set(`viajecito.sealed.${this.name}`, '');
  }
}
