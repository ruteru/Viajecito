/** @jest-environment node */
import { randomBytes } from 'crypto';
import { newIdentity } from '../p2p/crypto';
import {
  ZERO32,
  OUTCOME,
  PAYMENT,
  decodeReceipt,
  encodeReceipt,
  newReceipt,
  signReceipt,
  verifyReceipt,
  receiptId,
} from './receipt';
import {
  ENTRY,
  SUCCESSION_DAYS,
  buildCheckpoint,
  buildClaim,
  buildContest,
  buildEntry,
  compareLedgers,
  decodeEntry,
  encodeClaim,
  encodeEntry,
  evaluateProfile,
  genesisBody,
} from './ledger';
import {
  FACT,
  commitRating,
  countedRatings,
  decodeReveal,
  encodeReveal,
  factsValid,
  revealRating,
} from './rating';
import { computeReputation, reputationOf, wilsonLower } from './score';
import { ledgerIdOf } from '../naming/ids';

const random = (n) => new Uint8Array(randomBytes(n));

/** A person with a profile and a ledger in memory. */
function person() {
  const identity = newIdentity(random);
  const id = ledgerIdOf(identity.pub);
  const p = { identity, id, entries: [], head: ZERO32, key: identity };
  p.append = (type, body, day, { signer = p.key, cosigner } = {}) => {
    const e = buildEntry({
      profileId: id,
      type,
      seq: p.entries.length,
      prev: p.head,
      day,
      body,
      signer,
      cosigner,
    });
    p.entries.push(e);
    p.head = e.hash;
    return e;
  };
  p.append(ENTRY.GENESIS, genesisBody(identity.pub), 100);
  return p;
}

/** A trip between two people, co-signed, added to both ledgers. */
function trip(
  rider,
  driver,
  { day = 200, outcome = OUTCOME.COMPLETED, payment = PAYMENT.TRANSFER_CONFIRMED } = {},
) {
  let r = newReceipt({
    tripId: random(8),
    recordHash: random(32),
    riderProfile: rider.id,
    driverProfile: driver.id,
    riderPrev: rider.head,
    driverPrev: driver.head,
    day,
    outcome,
    payment,
  });
  r = signReceipt(signReceipt(r, 'rider', rider.key), 'driver', driver.key);
  const decoded = decodeReceipt(encodeReceipt(r));
  rider.append(ENTRY.RECEIPT, encodeReceipt(r), day);
  driver.append(ENTRY.RECEIPT, encodeReceipt(r), day);
  return decoded;
}
const verdict = (p, extra = {}) =>
  evaluateProfile({ profileId: p.id, entries: p.entries, ...extra });
const clone = (entries) => entries.map((e) => ({ ...e }));

describe('ledger id', () => {
  it("is the hash of the first key: a ledger cannot be filed under somebody else's name", () => {
    const a = person();
    expect(a.id).toEqual(ledgerIdOf(a.identity.pub));
    const other = ledgerIdOf(newIdentity(random).pub);
    // the same entries under another name do not verify, and neither does a genesis freshly signed for a name that is not its key's
    expect(evaluateProfile({ profileId: other, entries: a.entries }).status).toBe('INVALID');
    const forged = buildEntry({
      profileId: other,
      type: ENTRY.GENESIS,
      seq: 0,
      prev: ZERO32,
      day: 100,
      body: genesisBody(a.identity.pub),
      signer: a.identity,
    });
    expect(evaluateProfile({ profileId: other, entries: [forged] }).reasons[0]).toMatch(
      /LEDGER_ID_MISMATCH/,
    );
  });
});

describe('receipts', () => {
  const a = person();
  const b = person();
  const base = () =>
    newReceipt({
      tripId: random(8),
      recordHash: random(32),
      riderProfile: a.id,
      driverProfile: b.id,
      riderPrev: ZERO32,
      driverPrev: ZERO32,
      day: 300,
      outcome: OUTCOME.COMPLETED,
      payment: PAYMENT.CASH_CONFIRMED,
    });

  it('are valid only with both signatures over exactly the same facts', () => {
    const r = base();
    expect(verifyReceipt(signReceipt(r, 'rider', a.identity))).toEqual({
      ok: false,
      reason: 'NOT_COSIGNED',
    });
    const both = signReceipt(signReceipt(r, 'rider', a.identity), 'driver', b.identity);
    expect(verifyReceipt(both)).toEqual({ ok: true });
    const forged = { ...both, outcome: OUTCOME.INCIDENT }; // changing the outcome without the body
    expect(verifyReceipt(forged).ok).toBe(false);
    const swapped = signReceipt(signReceipt(r, 'rider', b.identity), 'driver', a.identity); // keys in the wrong roles still verify, ids tell who is who
    expect(verifyReceipt(swapped).ok).toBe(true);
    const other = signReceipt(signReceipt(base(), 'rider', a.identity), 'driver', b.identity);
    expect(verifyReceipt({ ...both, driverSig: other.driverSig }).reason).toBe(
      'BAD_DRIVER_SIGNATURE',
    ); // a signature from another trip
  });

  it('survive encoding and nobody can sign both sides alone', () => {
    const both = signReceipt(signReceipt(base(), 'rider', a.identity), 'driver', b.identity);
    const back = decodeReceipt(encodeReceipt(both));
    expect(verifyReceipt(back)).toEqual({ ok: true });
    expect(back.id).toEqual(receiptId(both.body));
    expect(decodeReceipt(new Uint8Array(10))).toBeNull();
    const solo = signReceipt(signReceipt(base(), 'rider', a.identity), 'driver', a.identity);
    expect(verifyReceipt(solo).reason).toBe('SAME_PARTY');
  });
});

describe('a ledger', () => {
  it('is valid when it is whole, and says so with the state it reaches', () => {
    const a = person();
    const b = person();
    trip(a, b, { day: 200 });
    trip(a, b, { day: 201 });
    const v = verdict(a);
    expect(v.status).toBe('VALID');
    expect(v.state.receipts).toHaveLength(2);
    expect(v.warnings).toContain('NO_IDENTITY_PROOF'); // stage 2 ties the first key to the person
  });

  it('survives encoding', () => {
    const a = person();
    const b = person();
    trip(a, b);
    const back = a.entries.map((e) => decodeEntry(encodeEntry(e), a.id));
    expect(verdict({ ...a, entries: back }).status).toBe('VALID');
  });

  it.each([
    [
      'an entry edited',
      (e) => {
        const x = clone(e);
        x[1].body = x[1].body.slice();
        x[1].body[40] ^= 1;
        return x;
      },
    ],
    ['an entry deleted from the middle', (e) => e.filter((_, i) => i !== 2)],
    [
      'entries reordered',
      (e) => {
        const x = [...e];
        [x[1], x[2]] = [x[2], x[1]];
        return x;
      },
    ],
    [
      'the genesis replaced',
      (e) => {
        const x = clone(e);
        x[0] = { ...x[0], day: 99 };
        return x;
      },
    ],
  ])('is invalid with %s', (_, tamper) => {
    const a = person();
    const b = person();
    trip(a, b, { day: 200 });
    trip(a, b, { day: 201 });
    trip(a, b, { day: 202 });
    const r = verdict({ ...a, entries: tamper(a.entries) });
    expect(r.status).toBe('INVALID');
  });

  it('refuses a receipt that names another profile, one signed by the wrong key, or one that promised a different past', () => {
    const a = person();
    const b = person();
    const c = person();
    const foreign = trip(b, c); // not a's
    a.append(ENTRY.RECEIPT, encodeReceipt(foreign), 210);
    expect(verdict(a).reasons[0]).toMatch(/NOT_A_PARTY/);

    const a2 = person();
    const b2 = person();
    trip(a2, b2);
    let r = newReceipt({
      tripId: random(8),
      recordHash: random(32),
      riderProfile: a2.id,
      driverProfile: b2.id,
      riderPrev: random(32),
      driverPrev: b2.head,
      day: 210,
      outcome: OUTCOME.COMPLETED,
      payment: PAYMENT.TRANSFER_CONFIRMED,
    });
    r = signReceipt(signReceipt(r, 'rider', a2.key), 'driver', b2.key);
    a2.append(ENTRY.RECEIPT, encodeReceipt(r), 210);
    expect(verdict(a2).reasons[0]).toMatch(/RECEIPT_PREV_MISMATCH/);
  });

  it('refuses a receipt only one party signed', () => {
    const a = person();
    const b = person();
    let r = newReceipt({
      tripId: random(8),
      recordHash: random(32),
      riderProfile: a.id,
      driverProfile: b.id,
      riderPrev: a.head,
      driverPrev: b.head,
      day: 210,
      outcome: OUTCOME.INCIDENT,
      payment: PAYMENT.NONE,
    });
    r = signReceipt(r, 'rider', a.key);
    a.append(
      ENTRY.RECEIPT,
      encodeReceipt({ ...r, driverKey: b.key.pub, driverSig: new Uint8Array(64) }),
      210,
    );
    expect(verdict(a).status).toBe('INVALID');
  });

  it('does not let the dates go backwards', () => {
    const a = person();
    const b = person();
    trip(a, b, { day: 300 });
    a.append(ENTRY.KEY_CHANGE, newIdentity(random).pub, 250, { cosigner: a.key });
    expect(verdict(a).status).toBe('INVALID');
  });
});

describe('omission and forks', () => {
  it('a receipt the owner left out is caught when the owner went on without it, and a copy that is simply behind is not blamed', () => {
    const rider = person();
    const driver = person();
    trip(rider, driver, { day: 200 });
    const hidden = trip(rider, driver, {
      day: 201,
      outcome: OUTCOME.INCIDENT,
      payment: PAYMENT.UNSETTLED,
    });
    // the rider publishes a ledger without the bad trip and carries on: the copy it shows has the entry before and then something else
    const shown = rider.entries.slice(0, 2);
    const copy = { ...rider, entries: [...shown] };
    // behind: nothing after the point the receipt continues from, so nothing is proven
    expect(verdict(copy, { publicReceipts: [hidden] }).status).toBe('VALID');
    // moved on: the owner signed another entry on top of the same point, and ALSO the receipt
    const newKey = newIdentity(random);
    const other = buildEntry({
      profileId: rider.id,
      type: ENTRY.KEY_CHANGE,
      seq: 2,
      prev: shown[1].hash,
      day: 202,
      body: newKey.pub,
      signer: rider.key,
      cosigner: newKey,
    });
    const r = verdict({ ...copy, entries: [...shown, other] }, { publicReceipts: [hidden] });
    expect(r.status).toBe('INVALID');
    expect(r.reasons[0]).toMatch(/OMITTED@2/);
    // and the person who was never party to it is not affected
    expect(verdict(person(), { publicReceipts: [hidden] }).status).toBe('VALID');
  });

  it('flags a profile whose two valid copies differ at the same position', () => {
    const a = person();
    const b = person();
    const c = person();
    const base = a.entries.slice();
    trip(a, b, { day: 200 });
    const one = a.entries.slice();
    // build the alternative second entry from the same base
    const baseHead = base[base.length - 1].hash;
    let r = newReceipt({
      tripId: random(8),
      recordHash: random(32),
      riderProfile: a.id,
      driverProfile: c.id,
      riderPrev: baseHead,
      driverPrev: c.head,
      day: 200,
      outcome: OUTCOME.COMPLETED,
      payment: PAYMENT.TRANSFER_CONFIRMED,
    });
    r = signReceipt(signReceipt(r, 'rider', a.key), 'driver', c.key);
    const two = [
      ...base,
      buildEntry({
        profileId: a.id,
        type: ENTRY.RECEIPT,
        seq: base.length,
        prev: baseHead,
        day: 200,
        body: encodeReceipt(r),
        signer: a.key,
      }),
    ];
    expect(compareLedgers(a.id, one, two)).toEqual({ kind: 'EQUIVOCATION', seq: base.length });
    const v = verdict({ ...a, entries: one }, { others: [two] });
    expect(v.status).toBe('INVALID');
    expect(v.reasons[0]).toMatch(/FORK@/);
    // a ledger that only grew is not a fork
    expect(compareLedgers(a.id, base, one)).toBeNull();
  });
});

describe('checkpoints', () => {
  it('catch a ledger cut short and a ledger rewritten under a checkpoint the owner already signed', () => {
    const a = person();
    const b = person();
    trip(a, b, { day: 200 });
    trip(a, b, { day: 201 });
    const cp = buildCheckpoint({
      profileId: a.id,
      seq: 2,
      head: a.entries[2].hash,
      day: 201,
      identity: a.key,
    });
    expect(verdict(a, { checkpoints: [cp] }).status).toBe('VALID');
    expect(
      verdict({ ...a, entries: a.entries.slice(0, 2) }, { checkpoints: [cp] }).reasons[0],
    ).toMatch(/TRUNCATED@2/);
    // rewritten: another valid entry at seq 2
    const c = person();
    let r = newReceipt({
      tripId: random(8),
      recordHash: random(32),
      riderProfile: a.id,
      driverProfile: c.id,
      riderPrev: a.entries[1].hash,
      driverPrev: c.head,
      day: 201,
      outcome: OUTCOME.COMPLETED,
      payment: PAYMENT.TRANSFER_CONFIRMED,
    });
    r = signReceipt(signReceipt(r, 'rider', a.key), 'driver', c.key);
    const rewritten = [
      ...a.entries.slice(0, 2),
      buildEntry({
        profileId: a.id,
        type: ENTRY.RECEIPT,
        seq: 2,
        prev: a.entries[1].hash,
        day: 201,
        body: encodeReceipt(r),
        signer: a.key,
      }),
    ];
    expect(verdict({ ...a, entries: rewritten }, { checkpoints: [cp] }).reasons[0]).toMatch(
      /FORK@2/,
    );
  });

  it('ignore a checkpoint nobody with the profile key signed, or one for another profile', () => {
    const a = person();
    const b = person();
    trip(a, b);
    const stranger = newIdentity(random);
    const forged = buildCheckpoint({
      profileId: a.id,
      seq: 9,
      head: random(32),
      day: 300,
      identity: stranger,
    });
    expect(verdict(a, { checkpoints: [forged] }).status).toBe('VALID');
    const other = buildCheckpoint({
      profileId: b.id,
      seq: 9,
      head: random(32),
      day: 300,
      identity: b.key,
    });
    expect(verdict(a, { checkpoints: [other] }).status).toBe('VALID');
  });
});

describe('moving a profile to another device', () => {
  it('the owner changes key with both keys signing, and the old key no longer works', () => {
    const a = person();
    const b = person();
    trip(a, b, { day: 200 });
    const phone2 = newIdentity(random);
    a.append(ENTRY.KEY_CHANGE, phone2.pub, 210, { cosigner: phone2 });
    a.key = phone2;
    trip(a, b, { day: 211 });
    expect(verdict(a).status).toBe('VALID');
    const old = a.entries.slice();
    const lost = buildEntry({
      profileId: a.id,
      type: ENTRY.KEY_CHANGE,
      seq: old.length,
      prev: a.head,
      day: 212,
      body: newIdentity(random).pub,
      signer: a.identity,
      cosigner: newIdentity(random),
    });
    expect(verdict({ ...a, entries: [...old, lost] }).status).toBe('INVALID'); // the first phone's key is not the profile key any more (and the cosigner is wrong anyway)
  });

  it('a lost phone: the new key claims the profile and it takes effect only after the public waiting period without a contest', () => {
    const a = person();
    const b = person();
    trip(a, b, { day: 200 });
    const phone2 = newIdentity(random);
    const claim = buildClaim(a.id, phone2, 300);
    const succ = (day) =>
      buildEntry({
        profileId: a.id,
        type: ENTRY.SUCCESSION,
        seq: a.entries.length,
        prev: a.head,
        day,
        body: encodeClaim(claim),
        signer: phone2,
      });
    expect(
      verdict({ ...a, entries: [...a.entries, succ(300 + SUCCESSION_DAYS - 1)] }).reasons[0],
    ).toMatch(/SUCCESSION_TOO_EARLY/);
    expect(verdict({ ...a, entries: [...a.entries, succ(300 + SUCCESSION_DAYS)] }).status).toBe(
      'VALID',
    );
    // the real owner (the old key still exists) contests in time
    const contest = buildContest(a.identity, claim.hash);
    expect(
      verdict(
        { ...a, entries: [...a.entries, succ(300 + SUCCESSION_DAYS)] },
        { contests: [contest] },
      ).reasons[0],
    ).toMatch(/SUCCESSION_CONTESTED/);
    // a contest by somebody who is not the profile key does nothing
    const fake = buildContest(newIdentity(random), claim.hash);
    expect(
      verdict({ ...a, entries: [...a.entries, succ(300 + SUCCESSION_DAYS)] }, { contests: [fake] })
        .status,
    ).toBe('VALID');
  });

  it('a succession and the owner carrying on are a dispute, not a proof against the owner', () => {
    const a = person();
    const b = person();
    trip(a, b, { day: 200 });
    const phone2 = newIdentity(random);
    const claim = buildClaim(a.id, phone2, 300);
    const succession = [
      ...a.entries,
      buildEntry({
        profileId: a.id,
        type: ENTRY.SUCCESSION,
        seq: a.entries.length,
        prev: a.head,
        day: 320,
        body: encodeClaim(claim),
        signer: phone2,
      }),
    ];
    trip(a, b, { day: 321 });
    expect(compareLedgers(a.id, a.entries, succession)).toEqual({
      kind: 'DISPUTED_SUCCESSION',
      seq: succession.length - 1,
    });
    const v = verdict(a, { others: [succession] });
    expect(v).toMatchObject({ status: 'UNVERIFIABLE', reasons: ['DISPUTED_SUCCESSION'] });
  });
});

describe('ratings', () => {
  const setup = () => {
    const rider = person();
    const driver = person();
    const rc = trip(rider, driver, { day: 400 });
    const receipt = { ...rc, id: rc.id };
    return { rider, driver, receipt };
  };
  const commit = (who, bits, receipt, nonce = random(16)) => ({
    nonce,
    bits,
    c: commitRating({
      receiptId: receipt.id,
      raterProfile: who.id,
      bits,
      nonce,
      identity: who.key,
    }),
  });
  const reveal = (who, x, receipt) =>
    revealRating({
      receiptId: receipt.id,
      raterProfile: who.id,
      bits: x.bits,
      nonce: x.nonce,
      identity: who.key,
    });

  it('count only after both sides committed (or the window closed), and only what was committed', () => {
    const { rider, driver, receipt } = setup();
    const r = commit(rider, FACT.PUNCTUAL | FACT.SAFE, receipt);
    const d = commit(driver, FACT.RESPECTFUL, receipt);
    const rr = reveal(rider, r, receipt);
    const dr = reveal(driver, d, receipt);
    // only the rider committed: nothing counts yet, even if the rider reveals
    expect(countedRatings({ receipt, commits: [r.c], reveals: [rr], today: 401 })).toEqual({
      riderOnDriver: null,
      driverOnRider: null,
    });
    // both committed: both count
    expect(countedRatings({ receipt, commits: [r.c, d.c], reveals: [rr, dr], today: 401 })).toEqual(
      { riderOnDriver: FACT.PUNCTUAL | FACT.SAFE, driverOnRider: FACT.RESPECTFUL },
    );
    // the driver never committed: after the window the rider's rating counts alone
    expect(countedRatings({ receipt, commits: [r.c], reveals: [rr], today: 403 })).toEqual({
      riderOnDriver: FACT.PUNCTUAL | FACT.SAFE,
      driverOnRider: null,
    });
    // a reveal that does not open the commitment
    const wrong = revealRating({
      receiptId: receipt.id,
      raterProfile: rider.id,
      bits: FACT.UNSAFE,
      nonce: r.nonce,
      identity: rider.key,
    });
    expect(
      countedRatings({ receipt, commits: [r.c, d.c], reveals: [wrong], today: 401 }).riderOnDriver,
    ).toBeNull();
  });

  it('cannot be written by anybody else, about another trip, or outside the allowed facts', () => {
    const { rider, driver, receipt } = setup();
    const stranger = person();
    const s = commit(stranger, FACT.UNSAFE, receipt);
    expect(
      countedRatings({
        receipt,
        commits: [s.c],
        reveals: [reveal(stranger, s, receipt)],
        today: 500,
      }),
    ).toEqual({ riderOnDriver: null, driverOnRider: null });
    // the driver may not judge a vehicle, nobody may say punctual and late
    expect(factsValid(FACT.VEHICLE_OK, 'driver_rates_rider')).toBe(false);
    expect(factsValid(FACT.PUNCTUAL | FACT.LATE, 'rider_rates_driver')).toBe(false);
    expect(factsValid(FACT.PUNCTUAL | FACT.VEHICLE_ISSUE, 'rider_rates_driver')).toBe(true);
    expect(factsValid(256, 'rider_rates_driver')).toBe(false);
    const bad = commit(driver, FACT.VEHICLE_OK, receipt);
    expect(
      countedRatings({
        receipt,
        commits: [bad.c],
        reveals: [reveal(driver, bad, receipt)],
        today: 500,
      }).driverOnRider,
    ).toBeNull();
    const other = trip(rider, driver, { day: 420 });
    const elsewhere = commit(rider, FACT.SAFE, other);
    expect(
      countedRatings({
        receipt,
        commits: [elsewhere.c],
        reveals: [reveal(rider, elsewhere, other)],
        today: 500,
      }).riderOnDriver,
    ).toBeNull();
  });

  it('a reveal survives encoding', () => {
    const { rider, receipt } = setup();
    const x = commit(rider, FACT.RESPECTFUL, receipt);
    const rv = reveal(rider, x, receipt);
    expect(decodeReveal(encodeReveal(rv)).bits).toBe(FACT.RESPECTFUL);
    expect(decodeReveal(new Uint8Array(3))).toBeNull();
  });
});

describe('the score', () => {
  const score = (p, opt = {}) =>
    reputationOf({ profileId: p.id, entries: p.entries, today: 500, ...opt });

  it('has no number when there is nothing to base it on, and reports the facts', () => {
    const a = person();
    expect(score(a)).toMatchObject({ status: 'VALID', score: null, trips: 0 });
  });

  it('grows with distinct counterparts and stays modest with the same one over and over', () => {
    const farmer = person();
    const friend = person();
    for (let i = 0; i < 12; i++) trip(farmer, friend, { day: 200 + i });
    const honest = person();
    for (let i = 0; i < 12; i++) trip(honest, person(), { day: 200 + i });
    const f = score(farmer);
    const h = score(honest);
    expect(h.counterparts).toBe(12);
    expect(f.counterparts).toBe(1);
    expect(h.score).toBeGreaterThan(f.score + 0.2);
    expect(f.evidence).toBeLessThan(h.evidence / 2);
  });

  it('weighs cash half, counts an incident and an unpaid fare against, and ignores a cancelled trip', () => {
    const cash = person();
    const transfer = person();
    for (let i = 0; i < 6; i++) {
      trip(cash, person(), { day: 200 + i, payment: PAYMENT.CASH_CONFIRMED });
      trip(transfer, person(), { day: 200 + i, payment: PAYMENT.TRANSFER_CONFIRMED });
    }
    expect(score(transfer).score).toBeGreaterThan(score(cash).score);
    const bad = person();
    for (let i = 0; i < 6; i++) trip(bad, person(), { day: 200 + i });
    const before = score(bad).score;
    trip(bad, person(), { day: 210, outcome: OUTCOME.INCIDENT, payment: PAYMENT.NONE });
    trip(bad, person(), { day: 211, payment: PAYMENT.UNSETTLED });
    const after = score(bad);
    expect(after.score).toBeLessThan(before);
    expect(after).toMatchObject({ incidents: 1, unsettled: 1 });
    const c = score(bad);
    trip(bad, person(), { day: 212, outcome: OUTCOME.CANCELLED, payment: PAYMENT.NONE });
    expect(score(bad).score).toBe(c.score);
    expect(score(bad).cancelled).toBe(1);
  });

  it('uses the ratings that count, and the same inputs give the same output', () => {
    const a = person();
    const b = person();
    const rc = trip(a, b, { day: 300 });
    const ratings = new Map([
      [
        Buffer.from(rc.id).toString('hex'),
        { riderOnDriver: null, driverOnRider: FACT.RESPECTFUL | FACT.PUNCTUAL },
      ],
    ]);
    const plain = score(a);
    const rated = score(a, { ratings });
    expect(rated.score).toBeGreaterThan(plain.score);
    expect(rated.positiveFacts).toBe(2);
    expect(score(a, { ratings })).toEqual(rated);
  });

  it('is withheld for an invalid profile: no flattering number for a ledger that does not verify', () => {
    const a = person();
    const b = person();
    trip(a, b);
    trip(a, b);
    const broken = { ...a, entries: a.entries.filter((_, i) => i !== 1) };
    const s = score(broken);
    expect(s).toMatchObject({ status: 'INVALID', score: null });
    expect(
      computeReputation({
        profileId: a.id,
        evaluation: { status: 'UNVERIFIABLE', reasons: ['EMPTY'] },
        today: 1,
      }).score,
    ).toBeNull();
  });

  it('the interval is cautious: a few perfect trips rank below many', () => {
    expect(wilsonLower(3, 3)).toBeLessThan(wilsonLower(30, 30));
    expect(wilsonLower(0, 0)).toBe(0);
    expect(wilsonLower(30, 30)).toBeGreaterThan(0.85);
  });
});
