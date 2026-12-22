import { useEffect, useState } from 'react';
import { Platform } from 'react-native';
import * as SecureStore from 'expo-secure-store';
import { fromHex } from '../p2p/bytes';
import { forbidRealNetwork } from '../net/policy';
import {
  BUILD_INFO,
  NETWORKS,
  NETWORK_ID,
  PLATFORM,
  ReleaseGuard,
  TRUST_ROOTS,
  chunkedStore,
  createDevGuard,
  isDevelopmentBuild,
  refreshRegistry,
} from '../release';

export const platformId = Platform.OS === 'ios' ? PLATFORM.IOS : PLATFORM.ANDROID;

/**
 * Is this a development build? Decided by the build stamp (see release/build-info.js), never by a flag a user can flip. A development build
 * belongs to the development network: it is cut off from every other phone before anything else runs, and it is admitted by a registry of
 * its own, which goes through the same checks as the real one.
 */
export const developmentBuild = isDevelopmentBuild(BUILD_INFO);
if (developmentBuild) forbidRealNetwork();

/** The network this app belongs to, with the name people see. */
export const network = developmentBuild ? NETWORKS.DEV : NETWORKS.MAIN;

const build = { versionCode: BUILD_INFO.versionCode, hash: fromHex(BUILD_INFO.sourceHash) };
const nowSec = () => Math.floor(Date.now() / 1000);

/** The one guard for this app instance. Everything network-related asks it first. */
export const guard = developmentBuild
  ? createDevGuard({ build, nowSec })
  : new ReleaseGuard({
      roots: TRUST_ROOTS,
      networkId: NETWORK_ID,
      build,
      nowSec,
      store: chunkedStore({
        get: (k) => SecureStore.getItemAsync(k),
        set: (k, v) => SecureStore.setItemAsync(k, v),
      }),
    });

/** Restore the last verified registry, then try the pinned sources. The development network has nothing to fetch. */
export async function syncRegistry() {
  if (developmentBuild) return undefined;
  await guard.load();
  return refreshRegistry({ guard, fetchFn: (u) => fetch(u) });
}

export function useReleaseStatus() {
  const [status, setStatus] = useState(() => guard.status());
  useEffect(() => {
    const off = guard.onChange(setStatus);
    const t = setInterval(() => setStatus(guard.status()), 60_000); // registry expiry is time-based
    return () => {
      off();
      clearInterval(t);
    };
  }, []);
  return status;
}
