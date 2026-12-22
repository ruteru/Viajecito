/**
 * Choosing arbiters without a central authority.
 *
 *  - The POOL is public: people who opted in to arbitrate.
 *  - Arbiters connected to either party are EXCLUDED (the parties themselves, and anybody who shared a trip with them).
 *  - Each side STRIKES up to 2 arbiters it distrusts (no reason needed).
 *  - The panel is the first `size` remaining arbiters ranked by H(disputeId, arbiterKey): deterministic, so every
 *    phone computes the same panel and nobody has to run a lottery server.
 *
 * Limit, stated plainly: the dispute id is derived from trip data, so a party could try to grind trip ids to favour
 * an arbiter it colluded with. Strikes and a large pool make this expensive and visible; they do not make it impossible.
 */
import { fromHex, utf8 } from '../p2p/bytes';
import { hash } from '../p2p/crypto';

export const PANEL_SIZE = 3;
export const MAX_STRIKES = 2;

/**
 * @param {Object} o
 * @param {string[]} o.pool  arbiter public keys (hex)
 * @param {string} o.disputeId  hex
 * @param {string[]} [o.exclude]  hex keys with a conflict of interest
 * @param {{claimant?:string[], respondent?:string[]}} [o.strikes]
 * @returns {{ok:true, panel:string[]} | {ok:false, reason:string}}
 */
export function selectPanel({ pool, disputeId, exclude = [], strikes = {}, size = PANEL_SIZE }) {
  const banned = new Set(exclude);
  const eligible = [...new Set(pool)].filter((k) => /^[0-9a-f]{64}$/.test(k) && !banned.has(k));
  // The pool must survive the maximum number of strikes, otherwise a party could veto its way to a hand-picked panel.
  if (eligible.length < size + 2 * MAX_STRIKES) return { ok: false, reason: 'POOL_TOO_SMALL' };
  const struck = new Set();
  for (const list of [strikes.claimant ?? [], strikes.respondent ?? []]) {
    if (list.length > MAX_STRIKES) return { ok: false, reason: 'TOO_MANY_STRIKES' };
    for (const k of list) struck.add(k);
  }
  const id = fromHex(disputeId);
  const ranked = eligible
    .filter((k) => !struck.has(k))
    .map((k) => ({ k, h: hash(utf8('viajecito/panel/v1'), id, fromHex(k)) }))
    .sort((a, b) => cmp(a.h, b.h));
  return { ok: true, panel: ranked.slice(0, size).map((x) => x.k) };
}

const cmp = (a, b) => {
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return a[i] - b[i];
  return 0;
};
