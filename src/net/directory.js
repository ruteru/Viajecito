/**
 * Choosing relays: plural, diverse, replaceable. Candidates come from three places and none is authoritative:
 *   pinned     the user's own list (highest priority)
 *   bootstrap  a short list compiled into the app (covered by the release hash, so a fork cannot swap it)
 *   gossip     signed RELAY_INFO items replicated between phones
 * DNS is just how a locator turns into an address: a hostile answer can only point us at a server that then fails the key check.
 */

const TWO_LEVEL_SUFFIXES = [
  'com.ar',
  'org.ar',
  'net.ar',
  'gob.ar',
  'gov.ar',
  'edu.ar',
  'coop.ar',
  'tur.ar',
  'int.ar',
];
const LOCAL = /^(localhost|127\.\d+\.\d+\.\d+|\[::1\])$/;

/** wss only (no downgrade, no credentials in the URL). Plain ws is allowed ONLY to localhost, for development. */
export function isAllowedRelayEndpoint(endpoint, { allowLocalDev = false } = {}) {
  try {
    const u = new URL(endpoint);
    if (u.username || u.password || u.hash) return false;
    if (!u.hostname || u.hostname.length > 100) return false;
    if (u.port && !(Number(u.port) >= 1 && Number(u.port) <= 65535)) return false;
    if (u.protocol === 'wss:') return true;
    return allowLocalDev && u.protocol === 'ws:' && LOCAL.test(u.hostname);
  } catch {
    return false;
  }
}

/** Rough "same owner" bucket for diversity: the registrable domain, or the /16 of an IPv4 address. */
export function operatorBucket(endpoint) {
  const host = new URL(endpoint).hostname.toLowerCase();
  if (/^\d+\.\d+\.\d+\.\d+$/.test(host)) return host.split('.').slice(0, 2).join('.');
  const labels = host.split('.');
  const n = TWO_LEVEL_SUFFIXES.some((s) => host.endsWith(`.${s}`)) ? 3 : 2;
  return labels.slice(-n).join('.');
}

/**
 * @param {Object} o
 * @param {{operator:string|null, endpoint:string, source:'pinned'|'bootstrap'|'gossip'}[]} o.candidates
 * @param {number} [o.count]  how many relays we want at once
 * @param {Set<string>} [o.exclude]  endpoints already connected
 * @param {Map<string,{count:number, lastAt:number}>} [o.failures]
 * @param {number} o.nowSec
 * @param {()=>number} o.rand  [0,1)
 * @returns {{chosen:object[], degraded:boolean}}  degraded = fewer than 2 independent operators: warn the user
 */
export function selectRelays({
  candidates,
  count = 3,
  exclude = new Set(),
  failures = new Map(),
  nowSec,
  rand,
  allowLocalDev = false,
}) {
  const rank = { pinned: 0, bootstrap: 1, gossip: 2 };
  const usable = candidates.filter((c) => {
    if (exclude.has(c.endpoint) || !isAllowedRelayEndpoint(c.endpoint, { allowLocalDev }))
      return false;
    const f = failures.get(c.endpoint);
    return !f || nowSec - f.lastAt >= Math.min(3600, 30 * 2 ** Math.min(f.count, 7)); // exponential backoff, at most an hour
  });
  // Priority by source, random inside a source, so load spreads instead of everybody hammering the first entry.
  const ordered = usable
    .map((c) => ({ c, k: rank[c.source] + rand() * 0.99 }))
    .sort((a, b) => a.k - b.k)
    .map((x) => x.c);

  const chosen = [];
  const operators = new Set();
  const buckets = new Set();
  for (const c of ordered) {
    const bucket = operatorBucket(c.endpoint);
    const operator = c.operator ?? `bucket:${bucket}`;
    if (operators.has(operator) || buckets.has(bucket)) continue; // independent operators on independent infrastructure
    chosen.push(c);
    operators.add(operator);
    buckets.add(bucket);
    if (chosen.length >= count) break;
  }
  return { chosen, degraded: operators.size < 2 };
}
