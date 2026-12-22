/**
 * Trip farms: accounts that ride with each other (or with accounts of the same owner) to build a reputation. A real driver in a city meets a
 * different passenger almost every time, and when the same two people meet again it is usually a return the same day. A farm cannot look like
 * that for long. Each detector below counts hits against a LIMIT; when the hits reach the limit the pattern "fires" and carries a severity.
 * Several patterns that involve the same counterparts count more than the sum of their parts, and the score is reduced by the resulting
 * suspicion. Every number is in PATTERN_CONFIG, part of the signed build, so every phone reaches the same verdict.
 *
 * What it can and cannot see: it works on the receipts of a ledger (day, counterpart, outcome, payment, and the coarse response timings both
 * parties signed). It does not know where or how far anybody went. A careful farm that spreads its trips over many accounts and many weeks gets
 * through; what it gets for that is a slow, expensive and low score. And a genuine pair (a commuter and a regular driver) can fire the pair
 * patterns: the alert is a flag for a counterpart to read, and the penalty is a reduction, not a ban.
 */
import { toHex } from '../p2p/bytes';
import { LATENCY, OUTCOME } from './receipt';

export const PATTERN_CONFIG = {
  // the same two people on `limitDays` DIFFERENT days within `windowDays`. Several trips the same day (a return) count once.
  repeatPair: { windowDays: 30, limitDays: 3, severity: 0.35 },
  // one counterpart is more than `share` of all the trips
  concentration: { minTrips: 8, share: 0.4, severity: 0.3 },
  // a profile with many trips and almost nobody to have made them with
  fewCounterparts: { minTrips: 10, maxCounterparts: 2, severity: 0.4 },
  // the driver answers in under 2 seconds to more than `share` of the requests: a script, not a person
  instantAll: { minTrips: 10, share: 0.6, severity: 0.25 },
  // instant answers to a few specific people and slow ones to everybody else: the answer was waiting for them
  instantSpecific: { minTrips: 8, minPerCounterpart: 2, share: 0.8, othersMax: 0.2, severity: 0.4 },
  // the same response time bucket nearly every time
  uniformTiming: { minTrips: 15, share: 0.9, severity: 0.2 },
  // more trips in one day than a person can drive
  dailyBurst: { limit: 20, severity: 0.3 },
  // a lot of trips in the first days of an account
  newAccountBurst: { windowDays: 3, limit: 8, severity: 0.3 },
  // a closed group of accounts whose trips are almost all with each other (found over many ledgers, `findClosedRings`)
  closedRing: { severity: 0.5 },
  correlationBoost: 1.5, // severities of patterns that share counterparts are multiplied by this
  maxSuspicion: 0.9,
};

/** The trips of a profile in the form the detectors read. */
export function eventsOf(receipts) {
  return receipts.map(({ receipt, role, day, seq }) => ({
    seq,
    day,
    role,
    counterpart: toHex(role === 'rider' ? receipt.driverProfile : receipt.riderProfile),
    outcome: receipt.outcome,
    latency: receipt.latency,
    wait: receipt.wait,
  }));
}

const share = (n, d) => (d ? n / d : 0);
const topOf = (map) => [...map.entries()].sort((a, b) => b[1] - a[1])[0];

/**
 * @param {ReturnType<typeof eventsOf>} all
 * @param {{firstDay?:number, inRing?:boolean, config?:typeof PATTERN_CONFIG}} [o]
 * @returns {{matches:{id:string, hits:number, limit:number, severity:number, counterparts:string[]}[], suspicion:number}}
 */
export function evaluatePatterns(
  all,
  { firstDay = null, inRing = false, config = PATTERN_CONFIG } = {},
) {
  const C = config;
  const events = all.filter((e) => e.outcome !== OUTCOME.CANCELLED); // a cancelled trip builds nothing, so it farms nothing
  const matches = [];
  const fire = (id, hits, limit, severity, counterparts = []) => {
    if (hits >= limit) matches.push({ id, hits, limit, severity, counterparts });
  };

  // by counterpart
  const byCp = new Map();
  for (const e of events) byCp.set(e.counterpart, [...(byCp.get(e.counterpart) ?? []), e]);

  // repeat pair: most distinct days with one person inside any window of `windowDays`
  {
    let best = 0;
    const hot = [];
    for (const [cp, list] of byCp) {
      const days = [...new Set(list.map((e) => e.day))].sort((a, b) => a - b);
      let most = 0;
      for (let i = 0; i < days.length; i++) {
        let j = i;
        while (j < days.length && days[j] - days[i] < C.repeatPair.windowDays) j++;
        most = Math.max(most, j - i);
      }
      if (most >= C.repeatPair.limitDays) hot.push(cp);
      best = Math.max(best, most);
    }
    fire('REPEAT_PAIR', best, C.repeatPair.limitDays, C.repeatPair.severity, hot);
  }

  const total = events.length;
  if (total >= C.concentration.minTrips) {
    const [cp, n] = topOf(new Map([...byCp].map(([k, v]) => [k, v.length])));
    fire('CONCENTRATION', n, Math.ceil(C.concentration.share * total), C.concentration.severity, [
      cp,
    ]);
  }
  if (total >= C.fewCounterparts.minTrips && byCp.size <= C.fewCounterparts.maxCounterparts)
    fire('FEW_COUNTERPARTS', total, C.fewCounterparts.minTrips, C.fewCounterparts.severity, [
      ...byCp.keys(),
    ]);

  // response timings (only trips where both signed a timing)
  const timed = events.filter((e) => e.latency && e.latency !== LATENCY.UNKNOWN);
  const instant = timed.filter((e) => e.latency === LATENCY.INSTANT);
  if (timed.length >= C.instantAll.minTrips)
    fire(
      'INSTANT_ACCEPT',
      instant.length,
      Math.ceil(C.instantAll.share * timed.length),
      C.instantAll.severity,
    );
  if (timed.length >= C.instantSpecific.minTrips) {
    const suspects = [];
    let hits = 0;
    for (const [cp, list] of byCp) {
      const t = list.filter((e) => e.latency && e.latency !== LATENCY.UNKNOWN);
      if (
        t.length >= C.instantSpecific.minPerCounterpart &&
        share(t.filter((e) => e.latency === LATENCY.INSTANT).length, t.length) >=
          C.instantSpecific.share
      ) {
        suspects.push(cp);
        hits += t.length;
      }
    }
    const others = timed.filter((e) => !suspects.includes(e.counterpart));
    const othersInstant = share(
      others.filter((e) => e.latency === LATENCY.INSTANT).length,
      others.length,
    );
    if (suspects.length && others.length && othersInstant <= C.instantSpecific.othersMax)
      fire(
        'INSTANT_ACCEPT_SPECIFIC',
        hits,
        C.instantSpecific.minPerCounterpart,
        C.instantSpecific.severity,
        suspects,
      );
  }
  if (timed.length >= C.uniformTiming.minTrips) {
    const counts = new Map();
    for (const e of timed) counts.set(e.latency, (counts.get(e.latency) ?? 0) + 1);
    const [, n] = topOf(counts);
    fire(
      'UNIFORM_TIMING',
      n,
      Math.ceil(C.uniformTiming.share * timed.length),
      C.uniformTiming.severity,
    );
  }

  // bursts
  {
    const perDay = new Map();
    for (const e of events) perDay.set(e.day, (perDay.get(e.day) ?? 0) + 1);
    fire('DAILY_BURST', Math.max(0, ...perDay.values()), C.dailyBurst.limit, C.dailyBurst.severity);
    const start = firstDay ?? Math.min(...events.map((e) => e.day));
    if (events.length)
      fire(
        'NEW_ACCOUNT_BURST',
        events.filter((e) => e.day < start + C.newAccountBurst.windowDays).length,
        C.newAccountBurst.limit,
        C.newAccountBurst.severity,
      );
  }
  if (inRing)
    matches.push({
      id: 'CLOSED_RING',
      hits: 1,
      limit: 1,
      severity: C.closedRing.severity,
      counterparts: [],
    });

  // patterns that point at the same people corroborate each other
  const withCp = matches.filter((m) => m.counterparts.length);
  const correlated = new Set();
  for (let i = 0; i < withCp.length; i++)
    for (let j = i + 1; j < withCp.length; j++)
      if (withCp[i].counterparts.some((c) => withCp[j].counterparts.includes(c))) {
        correlated.add(withCp[i].id);
        correlated.add(withCp[j].id);
      }
  let keep = 1;
  for (const m of matches) {
    m.correlated = correlated.has(m.id);
    keep *= 1 - Math.min(0.95, m.severity * (m.correlated ? C.correlationBoost : 1));
  }
  return { matches, suspicion: Math.min(C.maxSuspicion, 1 - keep) };
}

/**
 * Closed rings over MANY profiles (what the naming nodes, or anybody holding many ledgers, can do): groups of 2 to `maxSize` profiles whose
 * trips are almost all with each other. Input: the distinct valid receipts, each as `{a, b, day}` with the two profile ids in hex.
 * @returns {Set<string>} the profiles that belong to a ring
 */
export function findClosedRings(
  trips,
  { maxSize = 6, minInside = 12, insideShare = 0.8, minEdge = 2 } = {},
) {
  const edge = new Map();
  const total = new Map();
  for (const { a, b } of trips) {
    const k = a < b ? `${a}|${b}` : `${b}|${a}`;
    edge.set(k, (edge.get(k) ?? 0) + 1);
    total.set(a, (total.get(a) ?? 0) + 1);
    total.set(b, (total.get(b) ?? 0) + 1);
  }
  // components over the pairs that met at least minEdge times
  const parent = new Map();
  const find = (x) =>
    parent.get(x) === x ? x : (parent.set(x, find(parent.get(x))), parent.get(x));
  for (const [k, n] of edge) {
    if (n < minEdge) continue;
    const [a, b] = k.split('|');
    for (const x of [a, b]) if (!parent.has(x)) parent.set(x, x);
    parent.set(find(a), find(b));
  }
  const groups = new Map();
  for (const x of parent.keys()) groups.set(find(x), [...(groups.get(find(x)) ?? []), x]);
  const out = new Set();
  for (const members of groups.values()) {
    if (members.length < 2 || members.length > maxSize) continue;
    const set = new Set(members);
    let inside = 0;
    for (const [k, n] of edge) {
      const [a, b] = k.split('|');
      if (set.has(a) && set.has(b)) inside += n;
    }
    const allClosed = members.every((m) => {
      let mine = 0;
      for (const [k, n] of edge) {
        const [a, b] = k.split('|');
        if ((a === m && set.has(b)) || (b === m && set.has(a))) mine += n;
      }
      return share(mine, total.get(m)) >= insideShare;
    });
    if (inside >= minInside && allClosed) members.forEach((m) => out.add(m));
  }
  return out;
}
