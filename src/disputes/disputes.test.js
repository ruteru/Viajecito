import { buildTrip, CASH_5000, random, T0 } from '../p2p/testkit';
import { newIdentity, PublicStore, toHex } from '../p2p';
import { hash } from '../p2p/crypto';
import { utf8 } from '../p2p/bytes';
import { EVIDENCE, METHOD } from '../core';
import {
  CLAIM,
  CLAIM_WINDOW_SECONDS,
  OUTCOME,
  analyzeClaim,
  buildClaim,
  buildReceipt,
  buildVote,
  claimIsTimely,
  debtFrom,
  evidenceFileMatches,
  parseClaim,
  parseVote,
  receiptSettlesDebt,
  selectPanel,
  tally,
} from './index';

/** A finished trip where the rider left without paying. */
function unpaidTrip() {
  const w = buildTrip();
  w.agreeFare();
  w.start();
  w.rs.end();
  w.hub.flush();
  return w;
}
const driverClaim = (w, extra = {}) =>
  buildClaim({
    record: w.ds.exportRecord(),
    role: 'driver',
    claimant: w.driverId,
    type: CLAIM.NON_PAYMENT,
    amountPesos: 5000,
    nowSec: T0 + 3600,
    ...extra,
  });

describe('claims are signed, bound to the record, and free of personal data', () => {
  it('round-trips and only the real party can file it', () => {
    const w = unpaidTrip();
    const bytes = driverClaim(w);
    const c = parseClaim(bytes);
    expect(c).toMatchObject({ type: CLAIM.NON_PAYMENT, amountPesos: 5000 });
    expect(toHex(c.claimantPub)).toBe(toHex(w.driverId.pub));
    expect(toHex(c.respondentPub)).toBe(toHex(w.riderId.pub));
    expect(c.id).toMatch(/^[0-9a-f]{16}$/);
    // the rider cannot file as the driver, nor the driver as the rider
    expect(driverClaim(w, { claimant: w.riderId })).toBeNull();
    expect(
      buildClaim({
        record: w.ds.exportRecord(),
        role: 'rider',
        claimant: w.driverId,
        type: CLAIM.OTHER,
        nowSec: T0,
      }),
    ).toBeNull();
  });

  it('detects tampering and refuses claims on broken records', () => {
    const w = unpaidTrip();
    const bytes = driverClaim(w);
    const evil = Uint8Array.from(bytes);
    evil[evil.length - 100] ^= 1; // change the claimed amount or type
    expect(parseClaim(evil)).toBeNull();
    expect(parseClaim(bytes.slice(0, 50))).toBeNull();
    const rec = w.ds.exportRecord();
    rec.driver.entries[0] = {
      ...rec.driver.entries[0],
      body: Uint8Array.from(rec.driver.entries[0].body).map((x) => x ^ 1),
    };
    expect(
      buildClaim({
        record: rec,
        role: 'driver',
        claimant: w.driverId,
        type: CLAIM.OTHER,
        nowSec: T0,
      }),
    ).toBeNull();
  });
});

describe('what the signed log proves', () => {
  it('NON_PAYMENT is STRONG when the driver reported it at the time and the rider never claimed to pay', () => {
    const w = unpaidTrip();
    w.ds.reportMissingPayment();
    const a = analyzeClaim(w.ds.exportRecord(), parseClaim(driverClaim(w)));
    expect(a.valid).toBe(true);
    expect(a.strength).toBe('STRONG');
    expect(a.settlement.status).toBe('UNPAID_REPORTED');
  });

  it('is WEAK if the driver said nothing at the time, CONTESTED if the rider says it paid', () => {
    const quiet = unpaidTrip();
    expect(analyzeClaim(quiet.ds.exportRecord(), parseClaim(driverClaim(quiet))).strength).toBe(
      'WEAK',
    );

    const w = buildTrip();
    w.agreeFare();
    w.start();
    w.rs.claimPayment({ reference: 'op-77' });
    w.hub.flush();
    w.ds.reportMissingPayment();
    w.rs.end();
    w.hub.flush();
    expect(analyzeClaim(w.ds.exportRecord(), parseClaim(driverClaim(w))).strength).toBe(
      'CONTESTED',
    );
  });

  it('does not support a claim the log contradicts, or one that exceeds the fare', () => {
    const w = buildTrip();
    w.agreeFare();
    w.start();
    w.ds.confirmPayment(); // the driver himself confirmed receipt
    w.rs.end();
    w.hub.flush();
    const paid = analyzeClaim(w.ds.exportRecord(), parseClaim(driverClaim(w)));
    expect(paid.strength).toBe('UNSUPPORTED');
    expect(paid.notes.join(' ')).toMatch(/confirmed receipt/);

    const greedy = unpaidTrip();
    greedy.ds.reportMissingPayment();
    const a = analyzeClaim(
      greedy.ds.exportRecord(),
      parseClaim(driverClaim(greedy, { amountPesos: 9000 })),
    );
    expect(a.strength).toBe('UNSUPPORTED');
    expect(a.notes.join(' ')).toMatch(/exceeds the agreed fare/);
  });

  it('OVERCHARGE is STRONG when the driver confirmed more than the agreed fare; only riders can claim it', () => {
    const w = buildTrip();
    w.agreeFare();
    w.start();
    w.ds.confirmPayment(7000);
    w.rs.end();
    w.hub.flush();
    const bytes = buildClaim({
      record: w.rs.exportRecord(),
      role: 'rider',
      claimant: w.riderId,
      type: CLAIM.OVERCHARGE,
      amountPesos: 2000,
      nowSec: T0 + 100,
    });
    expect(analyzeClaim(w.rs.exportRecord(), parseClaim(bytes)).strength).toBe('STRONG');
    const asDriver = buildClaim({
      record: w.ds.exportRecord(),
      role: 'driver',
      claimant: w.driverId,
      type: CLAIM.OVERCHARGE,
      amountPesos: 1,
      nowSec: T0 + 100,
    });
    expect(analyzeClaim(w.ds.exportRecord(), parseClaim(asDriver)).strength).toBe('UNSUPPORTED');
  });

  it('DAMAGE needs a documented starting condition; files are checked against the committed hashes', () => {
    const photos = { before: utf8('before.jpg bytes'), damage: utf8('scratch.jpg bytes') };
    const w = buildTrip();
    w.agreeFare();
    w.ds.addEvidence(EVIDENCE.CAR_BEFORE, hash(photos.before));
    w.rs.addEvidence(EVIDENCE.CAR_BEFORE, hash(utf8('rider-before.jpg')));
    w.hub.flush();
    w.start();
    w.rs.end();
    w.hub.flush();
    w.ds.addEvidence(EVIDENCE.DAMAGE, hash(photos.damage));
    const claim = parseClaim(
      buildClaim({
        record: w.ds.exportRecord(),
        role: 'driver',
        claimant: w.driverId,
        type: CLAIM.DAMAGE,
        amountPesos: 40000,
        evidence: [hash(photos.damage)],
        nowSec: T0 + 7200,
      }),
    );
    const a = analyzeClaim(w.ds.exportRecord(), claim);
    expect(a.strength).toBe('NEEDS_JUDGEMENT');
    expect(a.notes.join(' ')).toMatch(/respondent also recorded/);
    const damageEntry = a.evidence.find((e) => e.kind === EVIDENCE.DAMAGE);
    expect(evidenceFileMatches(damageEntry, photos.damage)).toBe(true);
    expect(evidenceFileMatches(damageEntry, utf8('a different photo'))).toBe(false); // swapped or edited file

    const noBefore = buildTrip();
    noBefore.agreeFare();
    noBefore.start();
    noBefore.rs.end();
    noBefore.hub.flush();
    noBefore.ds.addEvidence(EVIDENCE.DAMAGE, hash(photos.damage));
    const weak = analyzeClaim(
      noBefore.ds.exportRecord(),
      parseClaim(
        buildClaim({
          record: noBefore.ds.exportRecord(),
          role: 'driver',
          claimant: noBefore.driverId,
          type: CLAIM.DAMAGE,
          amountPesos: 1,
          nowSec: T0 + 60,
        }),
      ),
    );
    expect(weak.strength).toBe('WEAK'); // no proof of the car's condition before the trip
  });

  it('claims about another trip, other parties, or filed too late are invalid', () => {
    const a = unpaidTrip();
    const b = unpaidTrip();
    const claimA = parseClaim(driverClaim(a));
    expect(analyzeClaim(b.ds.exportRecord(), claimA).valid).toBe(false);

    const late = parseClaim(driverClaim(a, { nowSec: T0 + CLAIM_WINDOW_SECONDS + 10 }));
    const r = analyzeClaim(a.ds.exportRecord(), late);
    expect(r.valid).toBe(false);
    expect(r.problems.join(' ')).toMatch(/72 h/);
    expect(claimIsTimely({ filedAt: 100 }, 200)).toBe(false); // filed before the trip began
  });
});

describe('choosing arbiters without anyone in charge', () => {
  const pool = Array.from({ length: 12 }, () => toHex(newIdentity(random).pub));
  const id = '0011223344556677';

  it('is deterministic, so every phone computes the same panel', () => {
    const a = selectPanel({ pool, disputeId: id });
    const b = selectPanel({ pool: [...pool].reverse(), disputeId: id });
    expect(a).toEqual(b);
    expect(a.panel).toHaveLength(3);
    expect(selectPanel({ pool, disputeId: 'ffeeddccbbaa9988' }).panel).not.toEqual(a.panel);
  });

  it('excludes conflicts of interest and honours strikes, but strikes cannot hand-pick the panel', () => {
    const base = selectPanel({ pool, disputeId: id }).panel;
    const without = selectPanel({ pool, disputeId: id, exclude: [base[0]] }).panel;
    expect(without).not.toContain(base[0]);
    const struck = selectPanel({
      pool,
      disputeId: id,
      strikes: { claimant: [base[1]], respondent: [base[2]] },
    }).panel;
    expect(struck).not.toContain(base[1]);
    expect(struck).not.toContain(base[2]);
    expect(
      selectPanel({ pool, disputeId: id, strikes: { claimant: [pool[0], pool[1], pool[2]] } }),
    ).toEqual({ ok: false, reason: 'TOO_MANY_STRIKES' });
  });

  it('refuses a pool too small to survive the strikes', () => {
    expect(selectPanel({ pool: pool.slice(0, 6), disputeId: id })).toEqual({
      ok: false,
      reason: 'POOL_TOO_SMALL',
    });
    expect(selectPanel({ pool: ['not a key', ...pool.slice(0, 6)], disputeId: id }).ok).toBe(false);
  });
});

describe('a ruling needs a strict majority of the panel', () => {
  const arbiters = Array.from({ length: 3 }, () => newIdentity(random));
  const panel = arbiters.map((a) => toHex(a.pub));
  const id = 'aabbccddeeff0011';
  const vote = (i, outcome = OUTCOME.CLAIMANT, awardPesos = 5000, disputeId = id) =>
    buildVote({ arbiter: arbiters[i], disputeId, outcome, awardPesos });

  it('two matching votes out of three decide', () => {
    const r = tally({
      votes: [vote(0), vote(1), vote(2, OUTCOME.RESPONDENT, 0)],
      panel,
      disputeId: id,
    });
    expect(r.final).toMatchObject({ outcome: OUTCOME.CLAIMANT, awardPesos: 5000 });
    expect(r.final.signers.sort()).toEqual([panel[0], panel[1]].sort());
  });

  it('does not decide on split votes, or the same award with a different amount', () => {
    expect(
      tally({
        votes: [vote(0), vote(1, OUTCOME.RESPONDENT, 0), vote(2, OUTCOME.SPLIT, 2500)],
        panel,
        disputeId: id,
      }),
    ).toMatchObject({ final: null, reason: 'NO_MAJORITY' });
    expect(
      tally({ votes: [vote(0), vote(1, OUTCOME.CLAIMANT, 4000)], panel, disputeId: id }).final,
    ).toBeNull();
    expect(tally({ votes: [vote(0)], panel, disputeId: id })).toMatchObject({
      final: null,
      reason: 'NOT_ENOUGH_VOTES',
    });
  });

  it('ignores duplicates, outsiders, forgeries and votes about another dispute', () => {
    const outsider = buildVote({
      arbiter: newIdentity(random),
      disputeId: id,
      outcome: OUTCOME.CLAIMANT,
      awardPesos: 5000,
    });
    const forged = Uint8Array.from(vote(1));
    forged[forged.length - 1] ^= 1;
    const r = tally({
      votes: [
        vote(0),
        vote(0),
        outsider,
        forged,
        vote(1, OUTCOME.CLAIMANT, 5000, 'ffffffffffffffff'),
      ],
      panel,
      disputeId: id,
    });
    expect(r.final).toBeNull();
    expect(parseVote(forged)).toBeNull();
  });
});

describe('the whole loop: unpaid trip, claim, panel, ruling, receipt', () => {
  it('works without any central party and leaves the debtor able to fix it', () => {
    // 1) the trip ends unpaid and the driver files within the window
    const w = unpaidTrip();
    w.ds.reportMissingPayment();
    const claim = parseClaim(driverClaim(w));
    expect(analyzeClaim(w.ds.exportRecord(), claim).strength).toBe('STRONG');

    // 2) a panel is formed from the public pool, excluding the parties themselves
    const arbiters = Array.from({ length: 10 }, () => newIdentity(random));
    const picked = selectPanel({
      pool: arbiters.map((a) => toHex(a.pub)),
      disputeId: claim.id,
      exclude: [toHex(w.riderId.pub), toHex(w.driverId.pub)],
    });
    expect(picked.ok).toBe(true);
    const panelKeys = arbiters.filter((a) => picked.panel.includes(toHex(a.pub)));

    // 3) two of three rule for the driver
    const votes = panelKeys
      .slice(0, 2)
      .map((arbiter) =>
        buildVote({ arbiter, disputeId: claim.id, outcome: OUTCOME.CLAIMANT, awardPesos: 5000 }),
      );
    const { final } = tally({ votes, panel: picked.panel, disputeId: claim.id });
    const debt = debtFrom(final, claim);
    expect(debt).toEqual({
      debtor: toHex(w.riderId.pub),
      creditor: toHex(w.driverId.pub),
      amountPesos: 5000,
    });
    // nobody can suspend an account: the ruling is a signed document that goes into the debtor's reputation, not a ban list
    expect(new PublicStore().revokedBy).toBeUndefined();

    // 4) the creditor signs a receipt once paid; only a receipt for THIS debt, in full, settles it
    const receipt = buildReceipt({
      creditor: w.driverId,
      disputeId: claim.id,
      debtorPub: w.riderId.pub,
      amountPesos: 5000,
    });
    const ctx = { disputeId: claim.id, debt };
    expect(receiptSettlesDebt(receipt, ctx)).toBe(true);
    expect(
      receiptSettlesDebt(
        buildReceipt({
          creditor: w.driverId,
          disputeId: claim.id,
          debtorPub: w.riderId.pub,
          amountPesos: 100,
        }),
        ctx,
      ),
    ).toBe(false); // short
    expect(
      receiptSettlesDebt(
        buildReceipt({
          creditor: w.riderId,
          disputeId: claim.id,
          debtorPub: w.riderId.pub,
          amountPesos: 5000,
        }),
        ctx,
      ),
    ).toBe(false); // the debtor cannot sign its own receipt
    expect(
      receiptSettlesDebt(
        buildReceipt({
          creditor: w.driverId,
          disputeId: 'ffffffffffffffff',
          debtorPub: w.riderId.pub,
          amountPesos: 5000,
        }),
        ctx,
      ),
    ).toBe(false); // other dispute
    const tampered = Uint8Array.from(receipt);
    tampered[tampered.length - 1] ^= 1;
    expect(receiptSettlesDebt(tampered, ctx)).toBe(false);
  });

  it('a ruling for the respondent creates no debt', () => {
    const claim = parseClaim(driverClaim(unpaidTrip()));
    expect(debtFrom({ outcome: OUTCOME.RESPONDENT, awardPesos: 0, signers: [] }, claim)).toBeNull();
    expect(debtFrom(null, claim)).toBeNull();
  });
});

describe('deposit lane and no-shows', () => {
  const FARE = { amountPesos: 5000, method: METHOD.TRANSFER, timing: 0, depositPesos: 1500 };
  const withDeposit = () => {
    const w = buildTrip();
    w.agreeFare(FARE);
    w.rs.claimPayment({ amountPesos: 1500, reference: 'op-dep' });
    w.hub.flush();
    w.ds.confirmPayment(1500);
    w.hub.flush();
    return w;
  };
  const riderClaim = (w, type, amountPesos) =>
    parseClaim(
      buildClaim({
        record: w.rs.exportRecord(),
        role: 'rider',
        claimant: w.riderId,
        type,
        amountPesos,
        nowSec: T0 + 7200,
      }),
    );

  it('a driver who never starts owes the rider the deposit back, and the log proves it (NO_SHOW is STRONG)', () => {
    const w = withDeposit();
    const a = analyzeClaim(w.rs.exportRecord(), riderClaim(w, CLAIM.NO_SHOW, 1500));
    expect(a.valid).toBe(true);
    expect(a.strength).toBe('STRONG');
    expect(a.notes.join(' ')).toMatch(/owed that back/);
  });

  it('is not supported once the trip did start, and needs judgement when nothing was prepaid', () => {
    const started = withDeposit();
    started.start();
    expect(
      analyzeClaim(started.rs.exportRecord(), riderClaim(started, CLAIM.NO_SHOW, 1500)).strength,
    ).toBe('UNSUPPORTED');

    const free = buildTrip();
    free.agreeFare();
    expect(analyzeClaim(free.rs.exportRecord(), riderClaim(free, CLAIM.NO_SHOW, 0)).strength).toBe(
      'NEEDS_JUDGEMENT',
    );
  });

  it('a rider who vanishes after the deposit owes only the rest, reported at the time', () => {
    const w = withDeposit();
    w.start();
    w.rs.end();
    w.hub.flush();
    w.ds.reportMissingPayment();
    const a = analyzeClaim(w.ds.exportRecord(), parseClaim(driverClaim(w, { amountPesos: 3500 })));
    expect(a.strength).toBe('STRONG');
    expect(a.settlement).toMatchObject({
      status: 'DEPOSIT_PAID',
      confirmedPesos: 1500,
      missingPesos: 3500,
    });
  });
});
