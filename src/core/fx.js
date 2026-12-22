/**
 * Fixing the exchange rate INSIDE the agreement.
 *
 * The escrow contract has no oracle and no opinion about ARS: both people sign "this fare in pesos equals this
 * many micro-dollars at this rate", and that exact token amount is what gets locked. Nobody has to trust a price
 * feed at settlement time, and the rate cannot move under them mid trip. The app shows a reference rate from any
 * public source and warns when the agreed one deviates too much, but the agreement is what counts.
 *
 * Units: pesos are whole ARS; the rate is ARS CENTAVOS per 1 USD (1000.50 ARS per USD is 100050);
 * token amounts are micro-units (6 decimals, like USDC).
 */

export const MICRO = 1_000_000;
export const MIN_RATE_CENTS = 100; // 1 ARS per USD
export const MAX_RATE_CENTS = 10_000_000; // 100,000 ARS per USD
/** Warn the user when the agreed rate is more than 3% away from the reference they can see. */
export const RATE_WARN_BPS = 300;

export const validRate = (r) => Number.isInteger(r) && r >= MIN_RATE_CENTS && r <= MAX_RATE_CENTS;

/** Micro-dollars for a fare, rounded UP so the driver never receives less than the agreed pesos are worth. */
export function quoteMicroUsd(amountPesos, arsPerUsdCents) {
  if (!Number.isInteger(amountPesos) || amountPesos < 1 || !validRate(arsPerUsdCents))
    throw new RangeError('bad quote input');
  const num = BigInt(amountPesos) * 100n * BigInt(MICRO);
  const den = BigInt(arsPerUsdCents);
  return Number((num + den - 1n) / den);
}

/** Is the signed token amount what the signed rate says (within 0.5%)? Stops a fare whose fields contradict each other. */
export function quoteIsConsistent({ amountPesos, arsPerUsdCents, tokenMicro, toleranceBps = 50 }) {
  try {
    const q = quoteMicroUsd(amountPesos, arsPerUsdCents);
    return (
      Number.isInteger(tokenMicro) &&
      tokenMicro > 0 &&
      Math.abs(tokenMicro - q) * 10_000 <= q * toleranceBps + 10_000
    );
  } catch {
    return false;
  }
}

/** Distance in basis points between the agreed rate and a reference rate (both in centavos per USD). */
export function rateDeviationBps(agreedCents, referenceCents) {
  if (!validRate(agreedCents) || !validRate(referenceCents)) return Infinity;
  return Math.round((Math.abs(agreedCents - referenceCents) * 10_000) / referenceCents);
}

export const rateLooksOff = (agreedCents, referenceCents) =>
  rateDeviationBps(agreedCents, referenceCents) > RATE_WARN_BPS;
