/**
 * Fetch the signed registry from the pinned distribution points. Only hosts on the allow-list are contacted,
 * responses are size-capped, and EVERY response is verified by the quorum signatures, a compromised host or
 * network can withhold the registry but cannot forge, alter or roll it back (the guard rejects those).
 *
 * Mirrors are cross-checked: two different quorum-signed registries with the same seq put the app in
 * REGISTRY_CONFLICT (blocked) until a higher seq appears.
 */
import { ALLOWED_REGISTRY_HOSTS, ALLOWED_REGISTRY_HOST_SUFFIXES, REGISTRY_SOURCES } from './config';
import { MAX_SNAPSHOT_BYTES } from './snapshot';

export function isAllowedSource(url) {
  try {
    const u = new URL(url);
    if (u.protocol !== 'https:') return false;
    const h = u.hostname.toLowerCase();
    return (
      ALLOWED_REGISTRY_HOSTS.includes(h) ||
      ALLOWED_REGISTRY_HOST_SUFFIXES.some((s) => h.endsWith(s))
    );
  } catch {
    return false;
  }
}

/**
 * @param {Object} o
 * @param {import('./guard').ReleaseGuard} o.guard
 * @param {(url:string)=>Promise<{ok:boolean, arrayBuffer:()=>Promise<ArrayBuffer>}>} o.fetchFn  global `fetch` on device
 * @param {string[]} [o.urls]
 * @returns {Promise<{url:string, result:string, reason?:string}[]>}
 */
export async function refreshRegistry({ guard, fetchFn, urls = REGISTRY_SOURCES }) {
  const out = [];
  for (const url of urls) {
    if (!isAllowedSource(url)) {
      out.push({ url, result: 'rejected', reason: 'HOST_NOT_ALLOWED' });
      continue;
    }
    try {
      const res = await fetchFn(url);
      if (!res.ok) throw new Error('HTTP');
      const buf = new Uint8Array(await res.arrayBuffer());
      if (buf.length > MAX_SNAPSHOT_BYTES) {
        out.push({ url, result: 'rejected', reason: 'TOO_LARGE' });
        continue;
      }
      out.push({ url, ...guard.ingest(buf) });
    } catch {
      out.push({ url, result: 'unreachable' });
    }
  }
  return out;
}
