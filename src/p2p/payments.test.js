import { buildTrip, CASH_5000 } from './testkit';
import { causalMerge, toHex, verifyRecord } from './index';
import {
  EVIDENCE,
  METHOD,
  REFUSAL,
  TIMING,
  applyPaymentEntry,
  compatibleMethods,
  methodMask,
  methodsFromMask,
  emptyPayment,
  evaluateDriverAcceptance,
  settlementStatus,
  validateFare,
} from '../core';
import { hash } from './crypto';
import { utf8 } from './bytes';

const OK_ID = { verified: true, adult: true };

const TRANSFER_PREPAID = { amountPesos: 5000, method: METHOD.TRANSFER, timing: TIMING.PREPAID };
// a driver who asks the whole fare in advance from every rider
const strict = { acceptedMethods: [1, 2, 3], prepayPct: 100 };

describe('the fare is agreed before the trip, by both', () => {
  it('only the driver proposes, the rider accepts exactly that, and nothing starts without it', () => {
    const w = buildTrip();
    expect(w.rs.proposeFare(CASH_5000)).toBe(false); // the rider cannot set the price
    expect(w.rs.acceptFare()).toBe(false); // nothing to accept yet
    expect(w.start().failures).toContain('FARE_NOT_AGREED');
    expect(w.rs.state).toBe('AWAITING_PICKUP');

    expect(w.ds.proposeFare(CASH_5000)).toBe(true);
    w.hub.flush();
    expect(w.rs.pay.fare).toMatchObject({ amountPesos: 5000, accepted: false });
    expect(w.start().failures).toContain('FARE_NOT_AGREED'); // proposed is not agreed
    expect(w.rs.acceptFare()).toBe(true);
    w.hub.flush();
    expect(w.ds.pay.fare.accepted).toBe(true); // both phones hold the same signed fact
    expect(w.start()).toEqual({ ok: true });
  });

  it('rejects absurd fares and a new proposal cancels the earlier acceptance', () => {
    const w = buildTrip();
    for (const bad of [0, -5, 1.5, NaN, 10_000_001, '5000', null]) {
      expect(w.ds.proposeFare({ ...CASH_5000, amountPesos: bad })).toBe(false);
    }
    expect(w.ds.proposeFare({ ...CASH_5000, method: 9 })).toBe(false);
    expect(validateFare({ amountPesos: 100, method: METHOD.CASH, timing: 7 })).toContain(
      'FARE_TIMING',
    );
    w.agreeFare();
    expect(w.rs.pay.fare.accepted).toBe(true);
    w.ds.proposeFare({ ...CASH_5000, amountPesos: 9000 }); // driver changes the price after acceptance
    w.hub.flush();
    expect(w.rs.pay.fare).toMatchObject({ amountPesos: 9000, accepted: false });
    expect(w.start().failures).toContain('FARE_NOT_AGREED');
  });

  it('a rider cannot accept a fare it was not offered', () => {
    const st = applyPaymentEntry(
      emptyPayment(),
      { name: 'FARE', amountPesos: 5000, method: 1, timing: 0, estMeters: 0 },
      'driver',
    );
    const wrongAmount = applyPaymentEntry(
      st,
      { name: 'FARE_OK', amountPesos: 4000, method: 1 },
      'rider',
    );
    expect(wrongAmount.fare.accepted).toBe(false);
    expect(wrongAmount.anomalies.length).toBe(1);
  });
});

describe('payment is confirmed only by whoever RECEIVES it', () => {
  it('cash on arrival: the rider says it paid, the driver confirms, the record says PAID', () => {
    const w = buildTrip();
    w.agreeFare();
    expect(w.start().ok).toBe(true);
    w.advance(600);
    expect(w.rs.claimPayment()).toBe(true);
    w.hub.flush();
    expect(w.ds.settlement).toBe('CLAIMED_UNCONFIRMED'); // a claim alone proves nothing
    expect(w.ds.confirmPayment()).toBe(true);
    w.hub.flush();
    expect(w.rs.settlement).toBe('PAID');
    w.rs.end();
    w.hub.flush();
    expect(w.rs.incident).toBe(false);
    const v = verifyRecord(w.ds.exportRecord());
    expect(v.ok).toBe(true);
    expect(v.settlement).toMatchObject({ status: 'PAID', confirmedPesos: 5000, anomalies: [] });
  });

  it('nobody can confirm their own payment, and the app has no way to', () => {
    const w = buildTrip();
    w.agreeFare();
    expect(w.rs.confirmPayment(5000)).toBe(false);
    expect(w.rs.reportMissingPayment()).toBe(false);
    const st = applyPaymentEntry(
      applyPaymentEntry(
        emptyPayment(),
        { name: 'FARE', amountPesos: 5000, method: 1, timing: 0, estMeters: 0 },
        'driver',
      ),
      { name: 'PAY_OK', amountPesos: 5000 },
      'rider', // a rider-authored confirmation, e.g. from a hacked client
    );
    expect(st.confirmedPesos).toBe(0);
    expect(st.anomalies[0]).toMatch(/only the driver confirms/);
  });

  it('partial payments add up and a short payment stays visible', () => {
    const w = buildTrip();
    w.agreeFare();
    w.start();
    w.ds.confirmPayment(3000);
    w.hub.flush();
    expect(w.ds.settlement).toBe('UNDERPAID');
    w.ds.confirmPayment(2000);
    w.hub.flush();
    expect(w.rs.settlement).toBe('PAID');
  });

  it('prepaid: the ride cannot start until the driver confirms receipt', () => {
    const w = buildTrip();
    w.agreeFare(TRANSFER_PREPAID);
    expect(w.start().failures).toContain('PREPAYMENT_NOT_CONFIRMED');
    w.rs.claimPayment({ reference: 'CVU-op-123456' });
    w.hub.flush();
    expect(w.start().failures).toContain('PREPAYMENT_NOT_CONFIRMED'); // claiming is not enough
    w.ds.confirmPayment();
    w.hub.flush();
    expect(w.start()).toEqual({ ok: true });
    const claimed = verifyRecord(w.ds.exportRecord()).settlement.claimed;
    expect(claimed.ref).toBe(toHex(hash(utf8('CVU-op-123456')))); // only a hash of the reference is stored
  });

  it('leaving without paying keeps the record, and the driver can report it even after the rider is gone', () => {
    const w = buildTrip();
    w.agreeFare();
    w.start();
    w.rs.end(); // the rider may always end the trip (safety first)
    w.hub.flush();
    expect(w.rs.incident).toBe(true); // flagged: this record will be kept
    expect(w.ds.incident).toBe(true);
    expect(w.events.driver.some((e) => e.type === 'UNSETTLED')).toBe(true);

    expect(w.ds.state).toBe('ENDED');
    expect(w.ds.reportMissingPayment()).toBe(true); // still possible after the trip
    const v = verifyRecord(w.ds.exportRecord());
    expect(v.ok).toBe(true);
    expect(v.settlement).toMatchObject({ status: 'UNPAID_REPORTED', missingPesos: 5000 });
  });

  it('the driver can report non-payment even if the rider vanished mid trip (peer lost)', () => {
    const w = buildTrip();
    w.agreeFare();
    w.start();
    w.rider.carrier.leave();
    expect(w.ds.state).toBe('PEER_LOST');
    expect(w.ds.reportMissingPayment()).toBe(true);
    expect(verifyRecord(w.ds.exportRecord()).settlement.status).toBe('UNPAID_REPORTED');
  });

  it('"I paid" against "not received" is marked CONTESTED, never silently resolved', () => {
    const w = buildTrip();
    w.agreeFare();
    w.start();
    w.rs.claimPayment({ reference: 'op-1' });
    w.hub.flush();
    w.ds.reportMissingPayment();
    w.hub.flush();
    expect(w.rs.settlement).toBe('CONTESTED');
    expect(settlementStatus(emptyPayment())).toBe('NO_FARE');
  });
});

describe('the driver protects themselves (no custody, so the policy IS the safety net)', () => {
  const trip = (opts) => buildTrip({ policy: strict, ...opts });

  it('a driver who asks for the fare in advance refuses a rider who has not prepaid, automatically, and tells the rider why', () => {
    const w = trip();
    expect(w.ds.needsPrepay()).toBe(true);
    w.agreeFare(CASH_5000); // cash on arrival: cannot be checked before the trip
    w.start();
    expect(w.ds.state).toBe('ABORTED');
    expect(w.rs.state).toBe('ABORTED');
    expect(w.events.driver).toContainEqual(
      expect.objectContaining({ type: 'START_REFUSED', reason: REFUSAL.PREPAY_REQUIRED }),
    );
    expect(w.events.rider).toContainEqual(
      expect.objectContaining({ type: 'START_REFUSED', reason: REFUSAL.PREPAY_REQUIRED }),
    );
  });

  it('accepts the same rider once the transfer is prepaid and confirmed', () => {
    const w = trip();
    w.agreeFare(TRANSFER_PREPAID);
    w.rs.claimPayment({ reference: 'op-9' });
    w.hub.flush();
    w.ds.confirmPayment();
    w.hub.flush();
    expect(w.start()).toEqual({ ok: true });
    expect(w.ds.state).toBe('ACTIVE');
  });

  it('with nothing asked in advance (the default), cash on arrival is accepted from any verified rider', () => {
    const w = buildTrip();
    expect(w.ds.needsPrepay()).toBe(false);
    w.agreeFare(CASH_5000);
    expect(w.start()).toEqual({ ok: true });
    expect(w.ds.state).toBe('ACTIVE');
  });

  it('refuses a payment method the driver does not take', () => {
    const w = buildTrip({ policy: { acceptedMethods: [METHOD.TRANSFER], prepayPct: 0 } });
    w.agreeFare(CASH_5000);
    w.start();
    expect(w.events.driver).toContainEqual(
      expect.objectContaining({ type: 'START_REFUSED', reason: REFUSAL.METHOD_NOT_ACCEPTED }),
    );
  });

  it('fails closed on a missing policy, and the identity and the fare can never be waived', () => {
    const state = {
      fare: { amountPesos: 1, method: 1, timing: 0, accepted: true },
      confirmedPesos: 0,
    };
    expect(evaluateDriverAcceptance({ identity: OK_ID, policy: undefined, state }).ok).toBe(false);
    expect(evaluateDriverAcceptance({ identity: OK_ID, policy: { prepayPct: 0 }, state }).ok).toBe(
      true,
    );
    expect(
      evaluateDriverAcceptance({
        identity: { verified: false, adult: true },
        policy: { prepayPct: 0 },
        state,
      }).reason,
    ).toBe(REFUSAL.IDENTITY_NOT_VERIFIED);
    expect(
      evaluateDriverAcceptance({ identity: OK_ID, policy: { prepayPct: 0 }, state: { fare: null } })
        .reason,
    ).toBe(REFUSAL.NO_FARE);
    // the percentage is bounded: a nonsense value never asks for more than the whole fare
    expect(
      evaluateDriverAcceptance({ identity: OK_ID, policy: { prepayPct: 5000 }, state }).reason,
    ).toBe(REFUSAL.PREPAY_REQUIRED);
  });
});

describe('evidence of the car, by hash', () => {
  const photo = (s) => hash(utf8(s));

  it('both sides commit before and after photos; the files stay on the phones', () => {
    const w = buildTrip();
    w.agreeFare();
    expect(w.ds.addEvidence(EVIDENCE.CAR_BEFORE, photo('driver-before'))).toBe(true);
    expect(w.rs.addEvidence(EVIDENCE.CAR_BEFORE, photo('rider-before'))).toBe(true);
    w.hub.flush();
    w.start();
    w.rs.end();
    w.hub.flush();
    expect(w.ds.addEvidence(EVIDENCE.CAR_AFTER, photo('driver-after'))).toBe(true); // after the rider left
    expect(w.ds.addEvidence(EVIDENCE.DAMAGE, photo('scratch'))).toBe(true);
    expect(w.ds.incident).toBe(true); // a damage claim keeps the record
    const v = verifyRecord(w.ds.exportRecord());
    expect(v.ok).toBe(true);
    expect(v.settlement.evidence.map((e) => `${e.who}:${e.kind}`)).toEqual(
      expect.arrayContaining(['driver:1', 'rider:1', 'driver:2', 'driver:3']),
    );
    const driverBefore = v.settlement.evidence.find(
      (e) => e.who === 'driver' && e.kind === EVIDENCE.CAR_BEFORE,
    );
    expect(driverBefore.sha256).toBe(toHex(photo('driver-before')));
  });

  it('rejects malformed evidence', () => {
    const w = buildTrip();
    expect(w.ds.addEvidence(99, photo('x'))).toBe(false);
    expect(w.ds.addEvidence(EVIDENCE.OTHER, new Uint8Array(5))).toBe(false);
    expect(w.ds.addEvidence(EVIDENCE.OTHER, null)).toBe(false);
  });
});

describe("the order of events does not depend on either phone's clock", () => {
  it('merges the two chains causally even when one clock is far ahead', () => {
    const w = buildTrip();
    w.ds.nowSec = () => w.clock.t + 600; // the driver's phone clock runs 10 minutes AHEAD of the rider's
    w.ds.proposeFare(CASH_5000);
    w.hub.flush();
    w.rs.acceptFare(); // written 10 minutes "before" the fare it answers, by the clocks
    w.hub.flush();
    w.ds.confirmPayment();
    w.hub.flush();
    const v = verifyRecord(w.rs.exportRecord());
    const fare = v.timeline.find((e) => e.name === 'FARE');
    const fareOk = v.timeline.find((e) => e.name === 'FARE_OK');
    expect(fare.at).toBeGreaterThan(fareOk.at); // a timestamp sort would get this wrong...
    const names = v.timeline.map((e) => `${e.who}:${e.name}`);
    expect(names.indexOf('driver:FARE')).toBeLessThan(names.indexOf('rider:FARE_OK')); // ...the signed counters do not
    expect(names.indexOf('rider:FARE_OK')).toBeLessThan(names.indexOf('driver:PAY_OK'));
    expect(v.ok).toBe(true);
    expect(v.settlement).toMatchObject({ status: 'PAID', anomalies: [] });
  });

  it('causalMerge uses the signed counters, not timestamps', () => {
    // driver FARE at a LATE time, rider FARE_OK at an EARLY time, but the rider had seen the driver's frame 0
    const driver = [{ who: 'driver', seq: 0, at: 1000, seen: 0, name: 'FARE' }];
    const rider = [{ who: 'rider', seq: 0, at: 5, seen: 1, name: 'FARE_OK' }];
    const problems = [];
    expect(causalMerge(rider, driver, problems).map((e) => e.name)).toEqual(['FARE', 'FARE_OK']);
    expect(problems).toEqual([]);
  });

  it('reports counters that contradict each other (only a tampering party can produce them)', () => {
    const rider = [{ who: 'rider', seq: 5, at: 1, seen: 3, name: 'A' }];
    const driver = [{ who: 'driver', seq: 2, at: 2, seen: 6, name: 'B' }];
    const problems = [];
    causalMerge(rider, driver, problems);
    expect(problems.join(' ')).toMatch(/inconsistent/);
  });
});

describe('pay in the currency you already hold: the driver advertises what it takes', () => {
  const only = (...methods) => ({ prepayPct: 0, acceptedMethods: methods });

  it('the rider sees the accepted methods before choosing, so nothing has to be converted', () => {
    const w = buildTrip({ policy: only(METHOD.TRANSFER, METHOD.STABLECOIN) });
    expect(w.offer.acceptedMethods).toEqual([METHOD.TRANSFER, METHOD.STABLECOIN]);
    expect(buildTrip().offer.acceptedMethods).toEqual([
      METHOD.CASH,
      METHOD.TRANSFER,
      METHOD.STABLECOIN,
    ]); // default: all
    const v = verifyRecord(w.rs.exportRecord());
    expect(v.ok).toBe(true);
    expect(methodsFromMask(v.driverAcceptedMethods)).toEqual([METHOD.TRANSFER, METHOD.STABLECOIN]);
  });

  it('the advertised methods are covered by the driver signature', () => {
    const w = buildTrip({ policy: only(METHOD.CASH) });
    const rec = w.rs.exportRecord();
    const at =
      32 +
      (1 + 'Juan Perez'.length) +
      (1 + 'AB123CD'.length) +
      1 + // vehicle type
      (1 + 'TOYOTA'.length) +
      (1 + 'COROLLA'.length) +
      (1 + 'D1'.length) +
      6; // offset of the methods byte
    expect(rec.offerPlain[at]).toBe(methodMask([METHOD.CASH]));
    const forged = { ...rec, offerPlain: Uint8Array.from(rec.offerPlain) };
    forged.offerPlain[at] = 0x07; // pretend the driver accepted everything
    expect(verifyRecord(forged).ok).toBe(false);
  });

  it('matches what both sides can use, best protected first', () => {
    expect(methodMask([METHOD.CASH, METHOD.STABLECOIN])).toBe(0b101);
    expect(methodsFromMask(0b110)).toEqual([METHOD.TRANSFER, METHOD.STABLECOIN]);
    expect(methodsFromMask(0)).toEqual([]);
    const all = [METHOD.CASH, METHOD.TRANSFER, METHOD.STABLECOIN];
    expect(compatibleMethods(all, all)).toEqual([METHOD.STABLECOIN, METHOD.TRANSFER, METHOD.CASH]);
    expect(compatibleMethods([METHOD.TRANSFER], all)).toEqual([METHOD.TRANSFER]); // a rider holding only pesos
    expect(compatibleMethods([METHOD.STABLECOIN], [METHOD.TRANSFER, METHOD.CASH])).toEqual([]); // would need a conversion: not offered by the app
  });

  it('a driver that does not take the method still refuses it at start', () => {
    const w = buildTrip({ policy: only(METHOD.STABLECOIN) });
    w.agreeFare(CASH_5000);
    w.start();
    expect(w.events.driver).toContainEqual(
      expect.objectContaining({ type: 'START_REFUSED', reason: REFUSAL.METHOD_NOT_ACCEPTED }),
    );
  });
});

describe('deposit lane: no crypto, and neither side can lose more than a bounded part', () => {
  const FARE = {
    amountPesos: 5000,
    method: METHOD.TRANSFER,
    timing: TIMING.ON_ARRIVAL,
    depositPesos: 1500,
  };
  const deposit = (w, pesos = 1500) => {
    w.rs.claimPayment({ amountPesos: pesos, reference: 'op-dep' });
    w.hub.flush();
    w.ds.confirmPayment(pesos);
    w.hub.flush();
  };

  it('validates the deposit: a strict part of the fare, never with escrow, never with a full prepayment', () => {
    expect(validateFare({ ...FARE })).toEqual([]);
    for (const bad of [-1, 5000, 6000, 1.5, '100']) {
      expect(validateFare({ ...FARE, depositPesos: bad })).toContain('FARE_DEPOSIT');
    }
    expect(validateFare({ ...FARE, timing: TIMING.PREPAID })).toContain('FARE_DEPOSIT');
  });

  it('the trip starts only after the driver confirmed the deposit; the rest is paid on arrival', () => {
    const w = buildTrip();
    expect(w.agreeFare(FARE)).toBe(true);
    expect(w.start().failures).toContain('PREPAYMENT_NOT_CONFIRMED');
    deposit(w);
    expect(w.rs.settlement).toBe('DEPOSIT_PAID');
    expect(w.start()).toEqual({ ok: true });
    w.rs.claimPayment({ amountPesos: 3500, reference: 'op-rest' });
    w.hub.flush();
    w.ds.confirmPayment(3500);
    w.hub.flush();
    expect(w.rs.settlement).toBe('PAID');
  });

  it('a deposit followed by "the rest is missing" is not mistaken for a contested payment', () => {
    const w = buildTrip();
    w.agreeFare(FARE);
    deposit(w);
    w.start();
    w.rs.end();
    w.hub.flush();
    w.ds.reportMissingPayment(); // owed: 3500
    const v = verifyRecord(w.ds.exportRecord());
    expect(v.settlement).toMatchObject({
      status: 'DEPOSIT_PAID',
      confirmedPesos: 1500,
      missingPesos: 3500,
    });
  });

  it('the driver policy sets how much of the fare every rider must prepay', () => {
    const pct = (n) => ({ acceptedMethods: [1, 2, 3], prepayPct: n });

    const strictDefault = buildTrip({ policy: strict });
    strictDefault.agreeFare(FARE);
    deposit(strictDefault);
    strictDefault.start();
    expect(strictDefault.events.driver).toContainEqual(
      expect.objectContaining({ type: 'START_REFUSED', reason: REFUSAL.PREPAY_REQUIRED }),
    );

    const thirty = buildTrip({ policy: pct(30) });
    thirty.agreeFare(FARE);
    deposit(thirty); // 1500 of 5000 is exactly 30%
    expect(thirty.start()).toEqual({ ok: true });
    expect(thirty.ds.state).toBe('ACTIVE');

    const twenty = buildTrip({ policy: pct(30) });
    twenty.agreeFare({ ...FARE, depositPesos: 1000 }); // 20%: the rider is willing, the driver is not
    deposit(twenty, 1000);
    twenty.start();
    expect(twenty.ds.state).toBe('ABORTED');
  });

  it("the rider's loss is bounded by the deposit when the driver never shows, and the record proves it", () => {
    const w = buildTrip();
    w.agreeFare(FARE);
    deposit(w);
    // the driver vanishes: no START_ACK is ever written
    const v = verifyRecord(w.rs.exportRecord());
    expect(v.ok).toBe(true);
    expect(v.timeline.some((e) => e.name === 'START_ACK')).toBe(false);
    expect(v.settlement.confirmedPesos).toBe(1500);
  });
});
