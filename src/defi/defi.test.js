import { buildTrip, T0 } from '../p2p/testkit';
import { toHex, utf8 } from '../p2p/bytes';
import { verifyRecord } from '../p2p';
import { keccak_256 } from '@noble/hashes/sha3.js';
import {
  CHAIN,
  ESCROW_OUTCOME,
  METHOD,
  TIMING,
  TOKEN,
  applyPaymentEntry,
  emptyPayment,
  quoteIsConsistent,
  quoteMicroUsd,
  rateDeviationBps,
  rateLooksOff,
  settlementStatus,
  validRate,
  validateFare,
  REFUSAL,
} from '../core';
import {
  DEPLOYMENTS,
  checkEscrowMatchesFare,
  deploymentFor,
  escrowIdOf,
  rulingTypedData,
  startTypedData,
} from './index';

const A = (n) => n.toString(16).padStart(40, '0');
const RATE = 100000; // 1000.00 ARS per USD
const RIDER = A(0x51de);
const DEPLOY = { chainId: 8453, contract: A(0xe5c0), tokens: { [TOKEN.USDC]: A(0xc01) } };
// a driver who asks the whole fare in advance from every rider
const strict = { acceptedMethods: [1, 2, 3], prepayPct: 100 };

const terms = (over = {}) => ({
  chain: CHAIN.BASE,
  token: TOKEN.USDC,
  tokenMicro: quoteMicroUsd(5000, RATE),
  arsPerUsdCents: RATE,
  driverAddr: A(0xd1),
  panel: [A(0xa1), A(0xa2), A(0xa3)],
  startBy: T0 + 3_600,
  claimableAt: T0 + 86_400,
  chainTripId: 'ab'.repeat(32),
  ...over,
});
const defiFare = (over) => ({
  amountPesos: 5000,
  method: METHOD.STABLECOIN,
  timing: TIMING.PREPAID,
  defi: terms(over),
});

/** What a chain RPC would report for an escrow that matches the fare. */
const onchain = (over = {}) => ({
  chainId: 8453,
  contract: `0x${DEPLOY.contract}`,
  status: 'Locked',
  token: `0x${DEPLOY.tokens[TOKEN.USDC]}`,
  amount: BigInt(quoteMicroUsd(5000, RATE)),
  rider: `0x${RIDER}`,
  driver: `0x${A(0xd1)}`,
  panel: [A(0xa1), A(0xa2), A(0xa3)].map((a) => `0x${a}`),
  startBy: T0 + 3_600,
  claimableAt: T0 + 86_400,
  ...over,
});

describe('fixing the exchange rate inside the agreement', () => {
  it('quotes micro-dollars rounding UP so the driver is never short', () => {
    expect(quoteMicroUsd(5000, 100000)).toBe(5_000_000); // 5000 ARS at 1000 ARS/USD is exactly 5 USD
    expect(quoteMicroUsd(5000, 123456)).toBe(Math.ceil((5000 * 100 * 1e6) / 123456));
    expect(quoteMicroUsd(1, 10_000_000)).toBe(10); // 1 peso at 100,000 ARS per USD is 10 micro-dollars
    expect(() => quoteMicroUsd(0, 100000)).toThrow();
    expect(() => quoteMicroUsd(5000, 5)).toThrow();
    expect(quoteMicroUsd(10_000_000, 100)).toBe(10_000_000 * 1_000_000); // the extremes stay exact
  });

  it('rejects a token amount that contradicts the signed rate', () => {
    const ok = quoteMicroUsd(5000, RATE);
    expect(quoteIsConsistent({ amountPesos: 5000, arsPerUsdCents: RATE, tokenMicro: ok })).toBe(
      true,
    );
    expect(
      quoteIsConsistent({ amountPesos: 5000, arsPerUsdCents: RATE, tokenMicro: ok + 20_000 }),
    ).toBe(true); // 0.4%
    expect(quoteIsConsistent({ amountPesos: 5000, arsPerUsdCents: RATE, tokenMicro: ok * 2 })).toBe(
      false,
    );
    expect(quoteIsConsistent({ amountPesos: 5000, arsPerUsdCents: RATE, tokenMicro: 0 })).toBe(
      false,
    );
    expect(quoteIsConsistent({ amountPesos: 5000, arsPerUsdCents: 1, tokenMicro: ok })).toBe(false);
    expect(validRate(RATE)).toBe(true);
    expect(validRate(99)).toBe(false);
    expect(validRate(1.5)).toBe(false);
  });

  it('flags an agreed rate far from the reference rate shown to the user', () => {
    expect(rateDeviationBps(101000, 100000)).toBe(100);
    expect(rateLooksOff(101000, 100000)).toBe(false);
    expect(rateLooksOff(110000, 100000)).toBe(true);
    expect(rateDeviationBps(110000, 0)).toBe(Infinity);
  });
});

describe('a stablecoin fare must be internally consistent', () => {
  it('accepts a well formed one and requires it to be PREPAID', () => {
    expect(validateFare(defiFare())).toEqual([]);
    expect(validateFare({ ...defiFare(), timing: TIMING.ON_ARRIVAL })).toContain('FARE_TIMING');
  });

  it.each([
    ['DEFI_TERMS', () => ({ ...defiFare(), defi: undefined })],
    ['DEFI_CHAIN', () => defiFare({ chain: 99 })],
    ['DEFI_TOKEN', () => defiFare({ token: 9 })],
    ['DEFI_RATE', () => defiFare({ arsPerUsdCents: 3 })],
    ['DEFI_AMOUNT_MISMATCH', () => defiFare({ tokenMicro: 9_999_999 })],
    ['DEFI_DRIVER_ADDR', () => defiFare({ driverAddr: 'not-an-address' })],
    ['DEFI_PANEL', () => defiFare({ panel: [A(1), A(1), A(2)] })], // duplicate arbiter
    ['DEFI_PANEL', () => defiFare({ panel: [A(0xd1), A(2), A(3)] })], // the driver cannot judge
    ['DEFI_PANEL', () => defiFare({ panel: [A(1), A(2)] })],
    ['DEFI_START_BY', () => defiFare({ startBy: 0 })],
    ['DEFI_CLAIMABLE_AT', () => defiFare({ claimableAt: T0 + 100 })], // the claim window must open after the start deadline
    ['FARE_DEPOSIT', () => ({ ...defiFare(), depositPesos: 100 })], // the escrow already holds everything
    ['DEFI_TRIP_ID', () => defiFare({ chainTripId: 'zz' })],
  ])('rejects %s', (failure, make) => {
    expect(validateFare(make())).toContain(failure);
  });
});

describe('the escrow on chain must match what was signed, field by field', () => {
  const accepted = { ...defiFare(), accepted: true, riderAddr: RIDER };
  accepted.amountPesos = 5000;

  it('passes only for an exact match', () => {
    expect(checkEscrowMatchesFare(onchain(), accepted, DEPLOY)).toEqual([]);
    // checksummed (mixed case) addresses are the same address
    expect(
      checkEscrowMatchesFare(onchain({ rider: `0x${RIDER.toUpperCase()}` }), accepted, DEPLOY),
    ).toEqual([]);
  });

  it.each([
    ['WRONG_CHAIN', { chainId: 1 }],
    ['WRONG_CONTRACT', { contract: `0x${A(0xbad)}` }], // a look-alike contract is the classic scam
    ['NOT_LOCKED', { status: 'Released' }],
    ['WRONG_TOKEN', { token: `0x${A(0xbad)}` }],
    ['WRONG_AMOUNT', { amount: BigInt(quoteMicroUsd(5000, RATE) - 1) }],
    ['WRONG_RIDER', { rider: `0x${A(0xbad)}` }],
    ['WRONG_DRIVER', { driver: `0x${A(0xbad)}` }],
    ['WRONG_PANEL', { panel: [A(0xa1), A(0xa2), A(0xbad)].map((a) => `0x${a}`) }],
    ['WRONG_PANEL', { panel: [A(0xa2), A(0xa1), A(0xa3)].map((a) => `0x${a}`) }], // order matters
    ['WRONG_WINDOW', { claimableAt: T0 + 86_400 + 7200 }], // a stretched window could stall the driver's claim
    ['WRONG_WINDOW', { claimableAt: T0 + 60 }], // a shortened one would deny the rider time to dispute
    ['WRONG_START_WINDOW', { startBy: T0 + 60 }], // a short start deadline lets the rider cancel under the driver's feet
    ['WRONG_START_WINDOW', { startBy: T0 + 3_600 + 7_200 }], // a long one stalls the rider's way out
  ])('flags %s', (failure, over) => {
    expect(checkEscrowMatchesFare(onchain(over), accepted, DEPLOY)).toContain(failure);
  });

  it('fails closed: no deployment, no accepted fare, wrong method or garbage', () => {
    expect(checkEscrowMatchesFare(onchain(), accepted, null)).toEqual(['NO_DEPLOYMENT']);
    expect(checkEscrowMatchesFare(onchain(), { ...accepted, accepted: false }, DEPLOY)).toEqual([
      'NOT_A_DEFI_FARE',
    ]);
    expect(checkEscrowMatchesFare(onchain(), { ...accepted, method: METHOD.CASH }, DEPLOY)).toEqual(
      ['NOT_A_DEFI_FARE'],
    );
    expect(checkEscrowMatchesFare(undefined, accepted, DEPLOY)).toEqual(['INVALID_INPUT']);
    expect(checkEscrowMatchesFare(onchain({ panel: 'nope' }), accepted, DEPLOY)).toContain(
      'WRONG_PANEL',
    );
  });

  it('no deployment is configured until the contract is audited', () => {
    expect(DEPLOYMENTS).toEqual({});
    expect(deploymentFor(CHAIN.BASE)).toBeNull();
    expect(deploymentFor(CHAIN.BASE, { [CHAIN.BASE]: { contract: 'xyz', tokens: {} } })).toBeNull();
    expect(
      deploymentFor(CHAIN.BASE, { [CHAIN.BASE]: { contract: A(1), tokens: { 1: A(2) } } }),
    ).toMatchObject({ chainId: 8453 });
  });
});

describe('paying in the app: lock first, then the trip starts', () => {
  const trip = (opts) => buildTrip(opts);
  const agree = (w, over) => w.agreeFare(defiFare(over), { riderAddr: RIDER });

  it('the rider must commit a valid paying address; the driver cannot use its own or an arbiter address', () => {
    const w = trip();
    expect(w.ds.proposeFare(defiFare({ tokenMicro: 1 }))).toBe(false); // inconsistent with the rate
    expect(w.ds.proposeFare(defiFare())).toBe(true);
    w.hub.flush();
    expect(w.rs.acceptFare()).toBe(false); // no address
    expect(w.rs.acceptFare({ riderAddr: 'xyz' })).toBe(false);
    expect(w.rs.acceptFare({ riderAddr: A(0xd1) })).toBe(false); // the driver's own address
    expect(w.rs.acceptFare({ riderAddr: A(0xa1) })).toBe(false); // an arbiter's
    expect(w.rs.acceptFare({ riderAddr: RIDER })).toBe(true);
    w.hub.flush();
    expect(w.ds.pay.fare).toMatchObject({
      accepted: true,
      riderAddr: RIDER,
      method: METHOD.STABLECOIN,
    });
    expect(w.ds.pay.fare.defi.panel).toEqual([A(0xa1), A(0xa2), A(0xa3)]);
  });

  it('the ride cannot start until the driver verified the escrow on chain', () => {
    const w = trip();
    expect(agree(w)).toBe(true);
    expect(w.start().failures).toContain('PREPAYMENT_NOT_CONFIRMED');
    expect(w.ds.verifyEscrow(onchain({ amount: 1n }), DEPLOY, 'cd'.repeat(32)).ok).toBe(false); // wrong amount
    expect(w.start().failures).toContain('PREPAYMENT_NOT_CONFIRMED');
    expect(w.events.driver.some((e) => e.type === 'ESCROW_MISMATCH')).toBe(true);

    expect(w.ds.verifyEscrow(onchain(), DEPLOY, 'cd'.repeat(32))).toEqual({ ok: true });
    w.hub.flush();
    expect(w.rs.settlement).toBe('ESCROW_LOCKED'); // both phones agree
    expect(w.start()).toEqual({ ok: true });
    expect(w.ds.state).toBe('ACTIVE');
  });

  it('only the driver can verify the escrow, and a rider-authored ESCROW_OK changes nothing', () => {
    const w = trip();
    agree(w);
    expect(w.rs.verifyEscrow(onchain(), DEPLOY, 'cd'.repeat(32)).ok).toBe(false);
    const st = applyPaymentEntry(
      applyPaymentEntry(emptyPayment(), { name: 'FARE', ...defiFare() }, 'driver'),
      { name: 'ESCROW_OK', txHash: 'aa'.repeat(32) },
      'rider',
    );
    expect(st.escrow.verified).toBe(false);
    expect(st.anomalies[0]).toMatch(/only the driver verifies/);
  });

  it('a locked escrow satisfies the driver\'s "asks for the fare in advance" policy', () => {
    const w = trip({ policy: strict });
    agree(w);
    w.ds.verifyEscrow(onchain(), DEPLOY, 'cd'.repeat(32));
    w.hub.flush();
    expect(w.start()).toEqual({ ok: true });
    expect(w.ds.state).toBe('ACTIVE'); // the money is already locked

    const w2 = trip({ policy: strict });
    agree(w2); // same, but the driver never verified the lock
    w2.start();
    expect(w2.ds.state).not.toBe('ACTIVE');
  });

  it('a driver that only takes cash or transfers refuses a stablecoin fare', () => {
    const w = trip({ policy: { acceptedMethods: [METHOD.CASH], prepayPct: 0 } });
    agree(w);
    w.ds.verifyEscrow(onchain(), DEPLOY, 'cd'.repeat(32));
    w.hub.flush();
    w.start();
    expect(w.events.driver).toContainEqual(
      expect.objectContaining({ type: 'START_REFUSED', reason: REFUSAL.METHOD_NOT_ACCEPTED }),
    );
  });
});

describe('how an escrow ends, as seen in the signed record', () => {
  const locked = () => {
    const w = buildTrip();
    w.agreeFare(defiFare(), { riderAddr: RIDER });
    w.ds.verifyEscrow(onchain(), DEPLOY, 'cd'.repeat(32));
    w.hub.flush();
    w.start();
    return w;
  };

  it('RELEASED means the driver was paid in full: the settlement is PAID', () => {
    const w = locked();
    w.rs.end();
    w.hub.flush();
    expect(
      w.rs.recordEscrowOutcome({
        outcome: ESCROW_OUTCOME.RELEASED,
        txHash: 'ee'.repeat(32),
        driverPaidMicro: 5_000_000,
      }),
    ).toBe(true);
    const v = verifyRecord(w.rs.exportRecord());
    expect(v.ok).toBe(true);
    expect(v.settlement).toMatchObject({ status: 'PAID', confirmedPesos: 5000, anomalies: [] });
    expect(v.settlement.escrow).toMatchObject({
      verified: true,
      outcome: ESCROW_OUTCOME.RELEASED,
      driverPaidMicro: 5_000_000,
    });
  });

  it('REFUNDED and RESOLVED are distinct outcomes, and a dispute keeps the record', () => {
    const a = locked();
    a.rs.recordEscrowOutcome({ outcome: ESCROW_OUTCOME.REFUNDED, txHash: 'ee'.repeat(32) });
    expect(a.rs.settlement).toBe('REFUNDED');

    const b = locked();
    b.ds.recordEscrowDispute('dd'.repeat(32));
    expect(b.ds.incident).toBe(true);
    expect(b.ds.settlement).toBe('ESCROW_DISPUTED');
    b.ds.recordEscrowOutcome({
      outcome: ESCROW_OUTCOME.RESOLVED,
      txHash: 'ee'.repeat(32),
      driverPaidMicro: 3_000_000,
    });
    expect(settlementStatus(b.ds.pay)).toBe('RESOLVED');
    expect(verifyRecord(b.ds.exportRecord()).ok).toBe(true);
  });

  it('nothing can be recorded about an escrow nobody verified', () => {
    const w = buildTrip();
    w.agreeFare(defiFare(), { riderAddr: RIDER });
    expect(
      w.rs.recordEscrowOutcome({ outcome: ESCROW_OUTCOME.RELEASED, txHash: 'ee'.repeat(32) }),
    ).toBe(false);
    expect(w.ds.recordEscrowDispute('dd'.repeat(32))).toBe(false);
  });
});

describe('the rider proves boarding, and only the rider can', () => {
  const verified = () => {
    const w = buildTrip();
    w.agreeFare(defiFare(), { riderAddr: RIDER });
    w.ds.verifyEscrow(onchain(), DEPLOY, 'cd'.repeat(32));
    w.hub.flush();
    return w;
  };
  const SIG = 'ab'.repeat(65);

  it('the rider hands the driver its signed start; the driver cannot produce one', () => {
    const w = verified();
    expect(w.start()).toEqual({ ok: true });
    expect(w.ds.recordStartSignature(SIG)).toBe(false); // not the rider
    expect(w.rs.recordStartSignature('zz')).toBe(false);
    expect(w.rs.recordStartSignature('ab'.repeat(64))).toBe(false); // wrong length
    expect(w.rs.recordStartSignature(SIG)).toBe(true);
    w.hub.flush();
    expect(w.ds.pay.escrow.startSig).toBe(SIG);
    const st = applyPaymentEntry(
      w.ds.pay,
      { name: 'ESCROW_START', sig: 'cd'.repeat(65) },
      'driver',
    ); // a driver-authored one
    expect(st.escrow.startSig).toBe(SIG);
    expect(st.anomalies.join(' ')).toMatch(/only the rider signs the start/);
  });

  it('is impossible before the escrow was verified', () => {
    const w = buildTrip();
    w.agreeFare(defiFare(), { riderAddr: RIDER });
    expect(w.rs.recordStartSignature(SIG)).toBe(false);
  });

  it('builds the EIP-712 Start data from the file the contract tests use', () => {
    const td = startTypedData({ chainId: 8453, contract: `0x${A(0xe5c0)}`, id: '16'.repeat(32) });
    expect(td.primaryType).toBe('Start');
    expect(td.types).toEqual({ Start: [{ name: 'id', type: 'bytes32' }] });
    expect(td.domain.verifyingContract).toBe(`0x${A(0xe5c0)}`);
    expect(td.message).toEqual({ id: `0x${'16'.repeat(32)}` });
  });
});

describe('agreement between the phone and the contract', () => {
  it('computes the same escrow id as TripEscrow.escrowId (vector shared with the contract tests)', () => {
    const tripId = toHex(keccak_256(utf8('vector')));
    expect(tripId).toBe('21c55cde1a8b741b30d8e78ab6d05799cd8b24f366a420a4049982f13704a49c');
    expect(escrowIdOf('0x70997970C51812dc3A010C7d01b50e0d17dc79C8', tripId)).toBe(
      '16291429035997014175e9ae8d0fec566d293640e2adf86c1e111191eefe3565',
    );
  });

  it('builds the EIP-712 data arbiters sign from the file the contract tests use', () => {
    const td = rulingTypedData({
      chainId: 8453,
      contract: `0x${A(0xe5c0)}`,
      id: '16'.repeat(32),
      riderAmount: 1_000_000,
      driverAmount: 4_000_000,
    });
    expect(td.primaryType).toBe('Ruling');
    expect(td.domain).toEqual({
      name: 'Viajecito TripEscrow',
      version: '1',
      chainId: 8453,
      verifyingContract: `0x${A(0xe5c0)}`,
    });
    expect(td.types.Ruling.map((f) => f.name)).toEqual(['id', 'riderAmount', 'driverAmount']);
    expect(td.message).toEqual({
      id: `0x${'16'.repeat(32)}`,
      riderAmount: '1000000',
      driverAmount: '4000000',
    });
  });
});
