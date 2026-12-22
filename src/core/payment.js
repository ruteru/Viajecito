/**
 * Payments without an intermediary.
 *
 * Nobody in this project holds anybody's money and nobody takes a fee (PRJ-001): not the app, not the maintainers.
 * Rider and driver can settle directly (cash, bank transfer by alias/CBU/CVU), or in the app through an ownerless
 * on-chain escrow in a stablecoin (docs/DEFI_PAYMENTS.md). What this module does is make the deal and its outcome
 * NON-REPUDIABLE: the fare is co-signed before the trip, a payment counts only when the RECEIVER (or the chain) says
 * so in the signed log, and photos of the car's condition are committed by hash. Everything here is pure so it can
 * be audited and unit-tested; see docs/PAYMENTS.md.
 */
import { quoteIsConsistent, validRate } from './fx';

export const METHOD = { CASH: 1, TRANSFER: 2, STABLECOIN: 3 };
/**
 * Paying in the currency you already hold is the cheapest way to pay: no conversion, so nobody in the middle.
 * A driver advertises which methods it takes (a bitmask inside its signed offer) so a rider only meets drivers it
 * can pay without converting anything.
 */
export const methodMask = (methods) => methods.reduce((m, x) => m | (1 << (x - 1)), 0) & 0x07;
export const methodsFromMask = (mask) => Object.values(METHOD).filter((m) => (mask >> (m - 1)) & 1);
/** Methods both sides can use, best protected first: escrow, then transfer, then cash. */
export const compatibleMethods = (riderCan, driverAccepts) =>
  [METHOD.STABLECOIN, METHOD.TRANSFER, METHOD.CASH].filter(
    (m) => riderCan.includes(m) && driverAccepts.includes(m),
  );

export const TIMING = { ON_ARRIVAL: 0, PREPAID: 1 };
/** On-chain rails the escrow can live on. Numbers are protocol codes; the EVM chain ids are in src/defi/config.js. */
export const CHAIN = { BASE: 1, ARBITRUM: 2, OPTIMISM: 3, POLYGON: 4 };
export const TOKEN = { USDC: 1 };
/** How an escrow ended, as observed on chain. */
export const ESCROW_OUTCOME = { RELEASED: 1, REFUNDED: 2, RESOLVED: 3 };
export const EVIDENCE = { CAR_BEFORE: 1, CAR_AFTER: 2, DAMAGE: 3, OTHER: 4 };
/** Why a driver's app refused to start a trip with a rider. Sent in a signed log entry. */
export const REFUSAL = {
  RIDER_NOT_VERIFIED: 1,
  RIDER_REVOKED: 2, // no longer sent (there is no revocation); the code stays so old logs still read
  PREPAY_REQUIRED: 3,
  METHOD_NOT_ACCEPTED: 4,
  NO_FARE: 5,
  IDENTITY_NOT_VERIFIED: 6,
  COUNTERPART_MINOR: 7,
};

/** Whole Argentine pesos. Large enough for inflation, small enough to stay far from integer limits. */
export const MAX_FARE_PESOS = 10_000_000;

const HEX20 = /^[0-9a-f]{40}$/;
const HEX32 = /^[0-9a-f]{64}$/;

/**
 * The on-chain part of a stablecoin fare. Addresses and ids are lowercase hex without 0x.
 * @typedef {Object} DefiTerms
 * @property {number} chain  CHAIN.*
 * @property {number} token  TOKEN.*
 * @property {number} tokenMicro  amount to lock, in token micro-units (6 decimals)
 * @property {number} arsPerUsdCents  the agreed rate, centavos per USD
 * @property {string} driverAddr  where the driver is paid
 * @property {string[]} panel  the 3 arbiter addresses committed in the escrow
 * @property {number} startBy  epoch seconds: if the rider has not signed the start by then, it may cancel and recover everything
 * @property {number} claimableAt  epoch seconds after which the driver may claim (only if started and nobody disputed)
 * @property {string} chainTripId  random 32 bytes: the escrow's trip id on chain (unlinkable to the protocol trip id)
 */
export function validateDefi(d, amountPesos) {
  const out = [];
  if (!d) return ['DEFI_TERMS'];
  if (!Object.values(CHAIN).includes(d.chain)) out.push('DEFI_CHAIN');
  if (!Object.values(TOKEN).includes(d.token)) out.push('DEFI_TOKEN');
  if (!validRate(d.arsPerUsdCents)) out.push('DEFI_RATE');
  else if (
    !quoteIsConsistent({ amountPesos, arsPerUsdCents: d.arsPerUsdCents, tokenMicro: d.tokenMicro })
  ) {
    out.push('DEFI_AMOUNT_MISMATCH'); // the token amount must be what the signed rate says
  }
  if (typeof d.driverAddr !== 'string' || !HEX20.test(d.driverAddr)) out.push('DEFI_DRIVER_ADDR');
  const p = d.panel;
  if (
    !Array.isArray(p) ||
    p.length !== 3 ||
    p.some((a) => typeof a !== 'string' || !HEX20.test(a)) ||
    new Set(p).size !== 3 ||
    p.includes(d.driverAddr)
  ) {
    out.push('DEFI_PANEL');
  }
  if (!Number.isInteger(d.startBy) || d.startBy <= 0) out.push('DEFI_START_BY');
  if (!Number.isInteger(d.claimableAt) || d.claimableAt <= d.startBy) out.push('DEFI_CLAIMABLE_AT');
  if (typeof d.chainTripId !== 'string' || !HEX32.test(d.chainTripId)) out.push('DEFI_TRIP_ID');
  return out;
}

/** @returns {string[]} failures (empty = valid). Anything malformed is invalid. */
export function validateFare(f) {
  const out = [];
  if (!f || !Number.isInteger(f.amountPesos) || f.amountPesos < 1 || f.amountPesos > MAX_FARE_PESOS)
    out.push('FARE_AMOUNT');
  if (!f || !Object.values(METHOD).includes(f.method)) out.push('FARE_METHOD');
  if (!f || !Object.values(TIMING).includes(f.timing)) out.push('FARE_TIMING');
  if (f?.method === METHOD.STABLECOIN) {
    // An escrow IS a prepayment: the money is locked before the trip, by definition.
    if (f.timing !== TIMING.PREPAID) out.push('FARE_TIMING');
    out.push(...validateDefi(f.defi, f.amountPesos));
    if ((f.depositPesos ?? 0) !== 0) out.push('FARE_DEPOSIT'); // the escrow already holds the whole amount
  } else if (f) {
    // Deposit lane (no crypto): part of the fare is paid by transfer BEFORE the trip, the rest on arrival. It bounds what
    // each side can lose: the rider risks the deposit if the driver vanishes, the driver risks the rest if the rider does.
    const d = f.depositPesos ?? 0;
    if (!Number.isInteger(d) || d < 0 || d >= (f.amountPesos ?? 0)) out.push('FARE_DEPOSIT');
    if (d > 0 && f.timing === TIMING.PREPAID) out.push('FARE_DEPOSIT'); // a fully prepaid fare has no separate deposit
  }
  return out;
}

/** The address the rider pays from, committed when it accepts a stablecoin fare. */
export const validRiderAddr = (fare, addr) =>
  typeof addr === 'string' &&
  HEX20.test(addr) &&
  addr !== fare.defi.driverAddr &&
  !fare.defi.panel.includes(addr);

/**
 * Driver-side acceptance policy, evaluated BEFORE the driver confirms the start of a trip.
 * It is the driver's own risk control, since there is no platform to fall back on.
 *
 * Everybody is identity-verified (that can never be waived). The driver can also ask for part of the fare in advance, from every rider:
 * policy.prepayPct (0 to 100, default 0 = nothing in advance). A confirmed transfer, or an escrow verified on chain (stronger: the funds
 * are locked), counts; a cash deposit cannot be checked remotely, so it does not. Set it to 30 to take 30% now and the rest on arrival.
 * Fails closed: a missing policy refuses everybody.
 *
 * @returns {{ok:true} | {ok:false, reason:number, failures:string[]}}
 */
export function evaluateDriverAcceptance({ policy, state, identity }) {
  try {
    const { fare } = state;
    const fail = (reason, name) => ({ ok: false, reason, failures: [name] });
    // Everybody is identity-verified, always: no policy can waive it. Missing information counts as not verified.
    if (identity?.verified !== true)
      return fail(REFUSAL.IDENTITY_NOT_VERIFIED, 'IDENTITY_NOT_VERIFIED');
    if (identity.adult !== true) return fail(REFUSAL.COUNTERPART_MINOR, 'COUNTERPART_MINOR');
    if (!fare || !fare.accepted) return fail(REFUSAL.NO_FARE, 'NO_FARE');
    if (!(policy.acceptedMethods ?? Object.values(METHOD)).includes(fare.method)) {
      return fail(REFUSAL.METHOD_NOT_ACCEPTED, 'METHOD_NOT_ACCEPTED');
    }
    const pct = Math.min(100, Math.max(0, policy.prepayPct ?? 0));
    if (pct === 0) return { ok: true };
    const needed = Math.ceil((fare.amountPesos * pct) / 100);
    const prepaidAndConfirmed =
      (fare.method === METHOD.TRANSFER && state.confirmedPesos >= needed) ||
      (fare.method === METHOD.STABLECOIN && state.escrow?.verified === true);
    return prepaidAndConfirmed ? { ok: true } : fail(REFUSAL.PREPAY_REQUIRED, 'PREPAY_REQUIRED');
  } catch {
    return { ok: false, reason: REFUSAL.NO_FARE, failures: ['INVALID_INPUT'] };
  }
}

// ---- one reducer for "what was agreed and what was paid" -------------------------------------------

export const emptyPayment = () => ({
  fare: null,
  claimed: null,
  confirmedPesos: 0,
  missingPesos: 0,
  escrow: {
    verified: false,
    lockTx: null,
    outcome: null,
    settleTx: null,
    driverPaidMicro: 0,
    disputed: false,
    startSig: null,
  },
  evidence: [],
  anomalies: [],
});

/** Pesos that must be confirmed by the driver BEFORE the trip can start (0 when nothing is prepaid). */
export const requiredBeforeStart = (fare) =>
  fare.method === METHOD.STABLECOIN
    ? 0
    : fare.timing === TIMING.PREPAID
      ? fare.amountPesos
      : (fare.depositPesos ?? 0);

/** Is whatever must be paid before the trip safely committed? (confirmed pesos, or an escrow verified on chain) */
export const prepaymentConfirmed = (st) =>
  !!st.fare &&
  (st.fare.method === METHOD.STABLECOIN
    ? st.escrow.verified === true
    : st.confirmedPesos >= requiredBeforeStart(st.fare));

/** Does this fare need ANY money committed before the trip starts? */
export const needsPrepayment = (fare) =>
  fare.method === METHOD.STABLECOIN || requiredBeforeStart(fare) > 0;

/**
 * Applies one decoded log entry. Only the right party may say each thing: the DRIVER sets the fare and
 * confirms or denies receipt (and verifies the escrow), the RIDER accepts the fare and claims to have paid.
 * Anything else is recorded as an anomaly and changes nothing, so a party cannot confirm its own payment or
 * accept its own fare.
 *
 * @param {ReturnType<typeof emptyPayment>} st
 * @param {{name:string, [k:string]:any}} e  decoded entry (see p2p/codec decodeEntry)
 * @param {'rider'|'driver'} who  the entry's author
 */
export function applyPaymentEntry(st, e, who) {
  const bad = (why) => ({ ...st, anomalies: [...st.anomalies, `${e.name} by ${who}: ${why}`] });
  const defiFare = st.fare?.method === METHOD.STABLECOIN;
  switch (e.name) {
    case 'FARE': {
      if (who !== 'driver') return bad('only the driver proposes the fare');
      if (validateFare(e).length) return bad('invalid fare');
      return {
        ...st,
        fare: {
          amountPesos: e.amountPesos,
          method: e.method,
          timing: e.timing,
          estMeters: e.estMeters,
          depositPesos: e.depositPesos ?? 0,
          defi: e.defi,
          riderAddr: null,
          accepted: false,
        },
      };
    }
    case 'FARE_OK': {
      if (who !== 'rider') return bad('only the rider accepts the fare');
      if (!st.fare || e.amountPesos !== st.fare.amountPesos || e.method !== st.fare.method)
        return bad('does not match the proposed fare');
      if (defiFare && !validRiderAddr(st.fare, e.riderAddr))
        return bad('a stablecoin fare needs a valid rider address');
      return { ...st, fare: { ...st.fare, riderAddr: e.riderAddr ?? null, accepted: true } };
    }
    case 'PAY_CLAIM':
      if (who !== 'rider') return bad('only the rider claims a payment');
      return { ...st, claimed: { amountPesos: e.amountPesos, method: e.method, ref: e.ref } };
    case 'PAY_OK':
      if (who !== 'driver') return bad('only the driver confirms receipt');
      return { ...st, confirmedPesos: st.confirmedPesos + e.amountPesos };
    case 'PAY_MISSING':
      if (who !== 'driver') return bad('only the driver reports missing payment');
      return { ...st, missingPesos: e.amountPesos };
    case 'ESCROW_OK':
      // The driver checked, on chain, that the escrow holds the agreed amount for the agreed parties and panel.
      if (who !== 'driver') return bad('only the driver verifies the escrow');
      if (!defiFare || !st.fare.accepted) return bad('no accepted stablecoin fare');
      return { ...st, escrow: { ...st.escrow, verified: true, lockTx: e.txHash } };
    case 'ESCROW_DONE': {
      if (!st.escrow.verified) return bad('no verified escrow');
      if (!Object.values(ESCROW_OUTCOME).includes(e.outcome)) return bad('unknown outcome');
      const next = {
        ...st.escrow,
        outcome: e.outcome,
        settleTx: e.txHash,
        driverPaidMicro: e.driverPaidMicro,
      };
      // RELEASED means the driver was paid the whole agreed amount.
      return {
        ...st,
        escrow: next,
        confirmedPesos:
          e.outcome === ESCROW_OUTCOME.RELEASED ? st.fare.amountPesos : st.confirmedPesos,
      };
    }
    case 'ESCROW_START':
      // The rider's signed "I boarded", which lets the driver start the escrow on chain. Only the rider can produce it.
      if (who !== 'rider') return bad('only the rider signs the start');
      if (!st.escrow.verified) return bad('no verified escrow');
      return { ...st, escrow: { ...st.escrow, startSig: e.sig } };
    case 'ESCROW_DISPUTE':
      if (!st.escrow.verified) return bad('no verified escrow');
      return { ...st, escrow: { ...st.escrow, disputed: true } };
    case 'EVIDENCE':
      return {
        ...st,
        evidence: [...st.evidence, { who, kind: e.evidenceKind, sha256: e.sha256, t: e.t }],
      };
    default:
      return st;
  }
}

/**
 * @returns {'NO_FARE'|'FARE_PENDING'|'UNPAID'|'CLAIMED_UNCONFIRMED'|'PAID'|'UNDERPAID'|'DEPOSIT_PAID'|'UNPAID_REPORTED'|'CONTESTED'
 *   |'ESCROW_PENDING'|'ESCROW_LOCKED'|'ESCROW_DISPUTED'|'REFUNDED'|'RESOLVED'}
 */
export function settlementStatus(st) {
  if (!st.fare) return 'NO_FARE';
  if (!st.fare.accepted) return 'FARE_PENDING';
  if (st.fare.method === METHOD.STABLECOIN) {
    const o = st.escrow.outcome;
    if (o === ESCROW_OUTCOME.RELEASED) return 'PAID';
    if (o === ESCROW_OUTCOME.REFUNDED) return 'REFUNDED';
    if (o === ESCROW_OUTCOME.RESOLVED) return 'RESOLVED';
    if (st.escrow.disputed) return 'ESCROW_DISPUTED';
    return st.escrow.verified ? 'ESCROW_LOCKED' : 'ESCROW_PENDING';
  }
  if (st.confirmedPesos >= st.fare.amountPesos) return 'PAID';
  // the rider says it paid MORE than the driver confirmed, and the driver says it was not received
  if (st.missingPesos > 0 && st.claimed && st.claimed.amountPesos > st.confirmedPesos)
    return 'CONTESTED';
  if (st.confirmedPesos > 0) {
    return st.fare.depositPesos > 0 && st.confirmedPesos >= st.fare.depositPesos
      ? 'DEPOSIT_PAID'
      : 'UNDERPAID';
  }
  if (st.missingPesos > 0) return 'UNPAID_REPORTED';
  return st.claimed ? 'CLAIMED_UNCONFIRMED' : 'UNPAID';
}
