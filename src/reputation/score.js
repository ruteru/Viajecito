/**
 * The reputation of a profile, as a pure function of what anybody can verify: its valid ledger, the ratings that count, and today's date. The
 * same inputs give the same output on every phone, and the formula is part of the signed build (SCORE_VERSION is bound to the registry), so
 * a fork cannot show a different number and still be admitted to the network. There is no stored number to edit.
 *
 * It reports FACTS and a cautious number. The number is the lower bound of a confidence interval (Wilson) over weighted good and bad events:
 * with few trips it is low because little is known, never a flattering 5.0 from two friendly rides.
 *
 * Weights (each receipt):
 *  - repeated trips with the same counterpart count 1/(1+earlier trips together): a friend or a second account cannot farm a score;
 *  - cash counts half (only the two parties can confirm it), transfers and escrow count in full;
 *  - a cancelled trip says nothing; an incident, or an agreed fare left unpaid, counts against.
 * Ratings (facts both parties chose from a closed list) add a quarter of the weight per positive fact and subtract half per negative one.
 */
import { equalBytes, toHex } from '../p2p/bytes';
import { OUTCOME, PAYMENT } from './receipt';
import { evaluateProfile } from './ledger';
import { negativeCount, positiveCount } from './rating';
import { evaluatePatterns, eventsOf } from './patterns';

export const SCORE_VERSION = 2;
const PAY_WEIGHT = {
  [PAYMENT.CASH_CONFIRMED]: 0.5,
  [PAYMENT.TRANSFER_CONFIRMED]: 1,
  [PAYMENT.ESCROW_RELEASED]: 1,
  [PAYMENT.UNSETTLED]: 1,
  [PAYMENT.NONE]: 0,
};

/** Lower bound of the Wilson interval for `good` successes among `total` (z = 1.645, one sided 95%). */
export function wilsonLower(good, total, z = 1.645) {
  if (total <= 0) return 0;
  const p = Math.min(1, good / total);
  const z2 = z * z;
  return (
    (p + z2 / (2 * total) - z * Math.sqrt((p * (1 - p) + z2 / (4 * total)) / total)) /
    (1 + z2 / total)
  );
}

/**
 * @param {{profileId:Uint8Array, evaluation:{status:string, reasons:string[], state?:object}, ratings?:Map<string,{riderOnDriver:number|null, driverOnRider:number|null}>, today:number}} o
 *   `ratings`: for each receipt id in hex, what `countedRatings` returned
 */
export function computeReputation({
  profileId,
  evaluation,
  ratings = new Map(),
  today,
  firstDay = null,
  inRing = false,
}) {
  if (evaluation.status !== 'VALID')
    return {
      version: SCORE_VERSION,
      status: evaluation.status,
      reasons: evaluation.reasons,
      score: null,
    };
  const seen = new Map(); // counterpart profile (hex) -> trips so far
  let good = 0;
  let bad = 0;
  const facts = {
    trips: 0,
    completed: 0,
    cancelled: 0,
    incidents: 0,
    unsettled: 0,
    positiveFacts: 0,
    negativeFacts: 0,
  };
  let first = null;
  for (const { receipt, role, day } of evaluation.state.receipts) {
    facts.trips++;
    first = first === null ? day : Math.min(first, day);
    const counterpart = toHex(role === 'rider' ? receipt.driverProfile : receipt.riderProfile);
    const prior = seen.get(counterpart) ?? 0;
    seen.set(counterpart, prior + 1);
    if (receipt.outcome === OUTCOME.CANCELLED) {
      facts.cancelled++;
      continue;
    }
    const w = (1 / (1 + prior)) * (PAY_WEIGHT[receipt.payment] ?? 0);
    if (receipt.outcome === OUTCOME.INCIDENT) {
      facts.incidents++;
      bad += w || 1 / (1 + prior);
    } else if (receipt.payment === PAYMENT.UNSETTLED) {
      facts.unsettled++;
      bad += w;
    } else {
      facts.completed++;
      good += w;
    }
    const r = ratings.get(toHex(receipt.id));
    const bits = r ? (role === 'driver' ? r.riderOnDriver : r.driverOnRider) : null;
    if (bits) {
      const pos = positiveCount(bits);
      const neg = negativeCount(bits);
      facts.positiveFacts += pos;
      facts.negativeFacts += neg;
      good += 0.25 * w * pos;
      bad += 0.5 * w * neg;
    }
  }
  const total = good + bad;
  // trip farm patterns: a reduction of the number, and the list of what fired for whoever reads the profile
  const farm = evaluatePatterns(eventsOf(evaluation.state.receipts), { firstDay, inRing });
  const base = total > 0 ? wilsonLower(good, total) : null;
  return {
    version: SCORE_VERSION,
    status: 'VALID',
    reasons: [],
    score: base === null ? null : base * (1 - farm.suspicion),
    scoreBeforePatterns: base,
    suspicion: farm.suspicion,
    patterns: farm.matches.map(({ id, hits, limit, severity, correlated }) => ({
      id,
      hits,
      limit,
      severity,
      correlated,
    })),
    evidence: Math.round(total * 100) / 100, // how much weighted evidence the number rests on
    counterparts: seen.size,
    daysActive: first === null ? 0 : Math.max(0, today - first),
    ...facts,
  };
}

/** Convenience: verify the ledger and compute in one call. */
export function reputationOf({
  profileId,
  entries,
  checkpoints,
  others,
  contests,
  publicReceipts,
  ratings,
  today,
  onGenesis,
  inRing,
}) {
  const evaluation = evaluateProfile({
    profileId,
    entries,
    checkpoints,
    others,
    contests,
    publicReceipts,
    today,
    onGenesis,
  });
  return computeReputation({
    profileId,
    evaluation,
    ratings,
    today,
    firstDay: entries[0]?.day ?? null,
    inRing,
  });
}
