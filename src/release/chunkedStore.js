/**
 * Secure storage (Keychain / Keystore) limits value sizes to about 2 KB; a registry is bigger.
 * This wraps any `{get,set}` string store and splits values across numbered keys.
 */
const CHUNK = 1500;

export function chunkedStore(base) {
  return {
    async get(key) {
      const n = Number(await base.get(`${key}.n`));
      if (!Number.isInteger(n) || n < 1 || n > 200) return null;
      let out = '';
      for (let i = 0; i < n; i++) {
        const part = await base.get(`${key}.${i}`);
        if (part == null) return null; // incomplete write: treat as absent, never as partial data
        out += part;
      }
      return out;
    },
    async set(key, value) {
      const parts = [];
      for (let i = 0; i < value.length; i += CHUNK) parts.push(value.slice(i, i + CHUNK));
      for (let i = 0; i < parts.length; i++) await base.set(`${key}.${i}`, parts[i]);
      await base.set(`${key}.n`, String(parts.length)); // written last: the commit marker
    },
  };
}
