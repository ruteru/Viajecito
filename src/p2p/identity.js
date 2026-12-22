import { fromHex, toHex } from './bytes';
import { identityFromSeed } from './crypto';

const KEY = 'viajecito.identity.v1';

/**
 * The long-term key IS the account: there is no server to recover it from. It lives only in the
 * device's secure storage. `store` is `{ get(key): Promise<string|null>, set(key, value): Promise<void> }`
 * (backed by expo-secure-store on device).
 */
export async function loadOrCreateIdentity(store, random) {
  const saved = await store.get(KEY);
  if (saved && /^[0-9a-f]{64}$/.test(saved)) return identityFromSeed(fromHex(saved));
  const identity = identityFromSeed(random(32));
  await store.set(KEY, toHex(identity.seed));
  return identity;
}
