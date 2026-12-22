/** The long-lived objects of the app, built once from platform services. Plain JS (no React) so tests build the same thing with in-memory stores. */
import { loadOrCreateIdentity } from '../p2p';
import { Vault } from '../identity';
import { AppLock } from './auth';
import { AppStorage } from './storage';
import { SealedStore } from './sealedStore';

/**
 * @param {{store:{get,set}, bigStore:{get,set}, random:(n:number)=>Uint8Array, nowSec:()=>number, lockParams?:object}} o
 * `store` is small secure storage (keys, PIN hash); `bigStore` holds anything larger (chunked on a phone).
 */
export async function openCore({ store, bigStore, random, nowSec, lockParams }) {
  const identity = await loadOrCreateIdentity(store, random);
  return {
    store,
    bigStore,
    random,
    nowSec,
    identity,
    lock: new AppLock({ store, random, nowSec, params: lockParams }),
    storage: new AppStorage(bigStore),
    vault: new Vault({ keyStore: store, dataStore: bigStore, random }),
    driverStore: new SealedStore({ keyStore: store, dataStore: bigStore, random, name: 'driver' }),
  };
}
