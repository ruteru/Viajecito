/**
 * "Poné tu precio": each side may propose a price other than the index, inside limits. The limits exist for two opposite abuses: a passenger
 * offering so little that the driver loses money, and a price pushed so high that a rider in a hurry is fleeced. They are measured from the
 * index (the base price), like the large apps do, and the lower one can never go under what the trip costs the driver to run.
 *
 *   minimum = max( base x MIN_FACTOR , running cost of the trip )        maximum = base x MAX_FACTOR
 *
 * The step of the +/- buttons is 100 pesos and the amount can also be typed. Everything is rounded to 100.
 */
import { ROUND, roundTo } from './estimate';

export const OFFER_LIMITS = { minFactor: 0.75, maxFactor: 1.6, step: ROUND };

/** @param {{price:number, floor:number}} est  from estimatePrice */
export function offerRange(est, limits = OFFER_LIMITS) {
  const min = Math.max(
    Math.ceil((est.price * limits.minFactor) / ROUND) * ROUND,
    Math.ceil(est.floor / ROUND) * ROUND,
  );
  const max = Math.floor((est.price * limits.maxFactor) / ROUND) * ROUND;
  return { min, max: Math.max(min, max), base: est.price, step: limits.step };
}

/**
 * Is this offer allowed? Returns the offer rounded, and when it is outside the range the nearest allowed value and why.
 * @returns {{ok:boolean, price:number, clamped:boolean, reason:null|'NOT_A_NUMBER'|'TOO_LOW'|'TOO_HIGH'}}
 */
export function checkOffer(value, range) {
  const n =
    typeof value === 'string'
      ? Number(value.replace(/[.\s$]/g, '').replace(',', '.'))
      : Number(value);
  if (!Number.isFinite(n) || n <= 0)
    return { ok: false, price: range.base, clamped: true, reason: 'NOT_A_NUMBER' };
  const price = roundTo(n, range.step);
  if (price < range.min) return { ok: false, price: range.min, clamped: true, reason: 'TOO_LOW' };
  if (price > range.max) return { ok: false, price: range.max, clamped: true, reason: 'TOO_HIGH' };
  return { ok: true, price, clamped: false, reason: null };
}

/** The "-100" and "+100" buttons: one step, never outside the range. */
export function nudge(current, direction, range) {
  return Math.min(
    range.max,
    Math.max(range.min, roundTo(current + direction * range.step, range.step)),
  );
}

/** How an offer compares with the index, for the driver reading it: LOW, FAIR or HIGH, and how far in percent. */
export function judgeOffer(offer, base) {
  const pct = Math.round((offer / base - 1) * 100);
  return { pct, label: pct <= -8 ? 'LOW' : pct >= 8 ? 'HIGH' : 'FAIR' };
}
