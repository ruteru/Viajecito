/** @jest-environment node */
import { randomBytes } from 'crypto';
import { newIdentity } from '../p2p/crypto';
import {
  LATENCY,
  OUTCOME,
  PAYMENT,
  ZERO32,
  latencyBucket,
  newReceipt,
  signReceipt,
  waitBucket,
  encodeReceipt,
  verifyReceipt,
  decodeReceipt,
} from './receipt';
import { ENTRY, buildEntry, genesisBody } from './ledger';
import { PATTERN_CONFIG, evaluatePatterns, findClosedRings } from './patterns';
import { reputationOf } from './score';
import { ledgerIdOf } from '../naming/ids';

const random = (n) => new Uint8Array(randomBytes(n));
const ev = (counterpart, day, latency = LATENCY.NORMAL, outcome = OUTCOME.COMPLETED) => ({
  counterpart,
  day,
  latency,
  wait: 3,
  outcome,
  role: 'driver',
  seq: 0,
});
/** response times as they really vary */
const V = (i) => [LATENCY.FAST, LATENCY.QUICK, LATENCY.NORMAL, LATENCY.SLOW][i % 4];
const ids = (n) => Array.from({ length: n }, (_, i) => `rider-${i}`);
const fired = (r) => r.matches.map((m) => m.id).sort();

describe('what a normal driver looks like', () => {
  it('meets a different passenger almost every time, and a return trip the same day does not count against anyone', () => {
    const riders = ids(30);
    const events = [];
    riders.forEach((r, i) =>
      events.push(
        ev(
          r,
          100 + Math.floor(i * 1.5),
          [LATENCY.FAST, LATENCY.QUICK, LATENCY.NORMAL, LATENCY.SLOW][i % 4],
        ),
      ),
    );
    events.push(ev('rider-3', 104, LATENCY.NORMAL)); // the return, same day as their first trip
    events.push(ev('rider-9', 113, LATENCY.QUICK));
    const r = evaluatePatterns(events, { firstDay: 90 });
    expect(r.matches).toEqual([]);
    expect(r.suspicion).toBe(0);
  });

  it('a regular commuter and their driver fire the pair pattern, which flags and reduces a little, and nothing else', () => {
    const events = [
      ...ids(20).map((r, i) => ev(r, 100 + i, V(i))),
      ev('commuter', 110, V(1)),
      ev('commuter', 111, V(2)),
      ev('commuter', 118, V(3)),
      ev('commuter', 125, V(0)),
    ];
    const r = evaluatePatterns(events, { firstDay: 90 });
    expect(fired(r)).toEqual(['REPEAT_PAIR']);
    expect(r.suspicion).toBeCloseTo(0.35, 2);
  });

  it('ignores cancelled trips: they build nothing', () => {
    const events = Array.from({ length: 30 }, () =>
      ev('friend', 100, LATENCY.INSTANT, OUTCOME.CANCELLED),
    );
    expect(evaluatePatterns(events).matches).toEqual([]);
  });
});

describe('farms', () => {
  it('two accounts riding with each other: several patterns fire on the same person and corroborate each other', () => {
    const events = Array.from({ length: 24 }, (_, i) =>
      ev('accomplice', 100 + Math.floor(i / 2), LATENCY.INSTANT),
    );
    const r = evaluatePatterns(events, { firstDay: 100 });
    expect(fired(r)).toEqual(
      expect.arrayContaining([
        'CONCENTRATION',
        'FEW_COUNTERPARTS',
        'INSTANT_ACCEPT',
        'REPEAT_PAIR',
      ]),
    );
    expect(r.matches.filter((m) => m.correlated).length).toBeGreaterThan(1);
    expect(r.suspicion).toBeGreaterThan(0.75);
    // and the same patterns on unrelated counterparts would not be boosted
    const sumIndependent = 1 - r.matches.reduce((k, m) => k * (1 - m.severity), 1);
    expect(r.suspicion).toBeGreaterThan(sumIndependent);
  });

  it('a script that answers every request instantly, and always in the same way', () => {
    const events = ids(30).map((r, i) => ev(r, 100 + i, LATENCY.INSTANT));
    expect(fired(evaluatePatterns(events))).toEqual(['INSTANT_ACCEPT', 'UNIFORM_TIMING']);
  });

  it('instant answers to a few specific people and ordinary ones to everybody else', () => {
    const events = [
      ...Array.from({ length: 6 }, (_, i) => ev('friend', 100 + i * 5, LATENCY.INSTANT)),
      ...ids(14).map((r, i) =>
        ev(r, 100 + i * 2, [LATENCY.QUICK, LATENCY.NORMAL, LATENCY.SLOW][i % 3]),
      ),
    ];
    const r = evaluatePatterns(events);
    expect(fired(r)).toContain('INSTANT_ACCEPT_SPECIFIC');
    expect(r.matches.find((m) => m.id === 'INSTANT_ACCEPT_SPECIFIC').counterparts).toEqual([
      'friend',
    ]);
  });

  it('more trips in a day than anybody can drive, and a rush in the first days of an account', () => {
    const day = Array.from({ length: 22 }, (_, i) => ev(`r${i}`, 200, LATENCY.NORMAL));
    expect(fired(evaluatePatterns(day))).toEqual(expect.arrayContaining(['DAILY_BURST']));
    const fresh = Array.from({ length: 9 }, (_, i) => ev(`r${i}`, 300 + (i % 3), LATENCY.NORMAL));
    expect(fired(evaluatePatterns(fresh, { firstDay: 300 }))).toContain('NEW_ACCOUNT_BURST');
    expect(fired(evaluatePatterns(fresh, { firstDay: 250 }))).not.toContain('NEW_ACCOUNT_BURST'); // the same trips on an old account
  });

  it('alerts when the hits reach the limit, and not before: the limits are the configuration', () => {
    const trips = (n) =>
      Array.from({ length: n }, (_, i) => ev('same', 100 + i * 2, LATENCY.NORMAL));
    expect(
      fired(evaluatePatterns([...trips(2), ...ids(20).map((r, i) => ev(r, 100 + i, V(i + 1)))])),
    ).toEqual([]);
    expect(
      fired(evaluatePatterns([...trips(3), ...ids(20).map((r, i) => ev(r, 100 + i, V(i + 1)))])),
    ).toEqual(['REPEAT_PAIR']);
    const strict = {
      ...PATTERN_CONFIG,
      repeatPair: { ...PATTERN_CONFIG.repeatPair, limitDays: 5 },
    };
    expect(
      fired(
        evaluatePatterns([...trips(3), ...ids(20).map((r, i) => ev(r, 100 + i, V(i + 1)))], {
          config: strict,
        }),
      ),
    ).toEqual([]);
    // the window matters: three days with the same person spread over a year are not a farm
    const spread = ['same', 'same', 'same'].map((c, i) => ev(c, 100 + i * 200, V(i)));
    expect(
      fired(evaluatePatterns([...spread, ...ids(20).map((r, i) => ev(r, 100 + i, V(i + 1)))])),
    ).toEqual([]);
  });
});

describe('closed rings over many accounts', () => {
  const trip = (a, b, n = 1) => Array.from({ length: n }, () => ({ a, b, day: 100 }));
  it('finds a small group that rides almost only with itself, and leaves ordinary people alone', () => {
    const ring = [
      ...trip('A', 'B', 4),
      ...trip('B', 'C', 4),
      ...trip('C', 'D', 4),
      ...trip('D', 'A', 4),
      ...trip('A', 'x1'),
      ...trip('C', 'x2'),
    ];
    const honest = [];
    for (let i = 0; i < 30; i++) honest.push(...trip(`d${i % 5}`, `p${i}`));
    const found = findClosedRings([...ring, ...honest]);
    expect([...found].sort()).toEqual(['A', 'B', 'C', 'D']);
  });

  it('does not take a busy driver with a few regulars for a ring', () => {
    const t = [
      ...trip('D', 'r1', 3),
      ...trip('D', 'r2', 3),
      ...Array.from({ length: 40 }, (_, i) => ({ a: 'D', b: `p${i}`, day: 100 })),
    ];
    expect(findClosedRings(t).size).toBe(0);
  });

  it('two accounts that only ever ride with each other are a ring of two', () => {
    expect([...findClosedRings(trip('X', 'Y', 14))].sort()).toEqual(['X', 'Y']);
    expect(findClosedRings(trip('X', 'Y', 6)).size).toBe(0); // too few to say
  });
});

describe('timing buckets and receipts', () => {
  it('map seconds to coarse buckets that cannot be used to follow somebody', () => {
    expect([1, 2, 5, 15, 60, 300, 9999].map(latencyBucket)).toEqual([1, 2, 3, 4, 5, 6, 6]);
    expect([30, 60, 180, 600, 1800, 7200].map(waitBucket)).toEqual([1, 2, 3, 4, 5, 5]);
  });

  it('are part of what both sign: changing the timing after the fact breaks the signatures', () => {
    const a = newIdentity(random);
    const b = newIdentity(random);
    let r = newReceipt({
      tripId: random(8),
      recordHash: random(32),
      riderProfile: ledgerIdOf(a.pub),
      driverProfile: ledgerIdOf(b.pub),
      riderPrev: ZERO32,
      driverPrev: ZERO32,
      day: 10,
      outcome: OUTCOME.COMPLETED,
      payment: PAYMENT.TRANSFER_CONFIRMED,
      latency: LATENCY.NORMAL,
      wait: 2,
    });
    r = signReceipt(signReceipt(r, 'rider', a), 'driver', b);
    const back = decodeReceipt(encodeReceipt(r));
    expect(back).toMatchObject({ latency: LATENCY.NORMAL, wait: 2 });
    expect(verifyReceipt(back)).toEqual({ ok: true });
    expect(verifyReceipt({ ...back, latency: LATENCY.INSTANT }).ok).toBe(false);
    expect(verifyReceipt({ ...back, latency: 9 }).reason).toBe('BAD_CODE');
  });
});

describe('the score of a farm', () => {
  function ledgerOf(identity) {
    const id = ledgerIdOf(identity.pub);
    const p = { identity, id, entries: [], head: ZERO32 };
    const add = (type, body, day) => {
      const e = buildEntry({
        profileId: id,
        type,
        seq: p.entries.length,
        prev: p.head,
        day,
        body,
        signer: identity,
      });
      p.entries.push(e);
      p.head = e.hash;
    };
    add(ENTRY.GENESIS, genesisBody(identity.pub), 90);
    p.add = add;
    return p;
  }
  function ride(rider, driver, day, latency) {
    let r = newReceipt({
      tripId: random(8),
      recordHash: random(32),
      riderProfile: rider.id,
      driverProfile: driver.id,
      riderPrev: rider.head,
      driverPrev: driver.head,
      day,
      outcome: OUTCOME.COMPLETED,
      payment: PAYMENT.TRANSFER_CONFIRMED,
      latency,
      wait: WAITVAL,
    });
    r = signReceipt(signReceipt(r, 'rider', rider.identity), 'driver', driver.identity);
    rider.add(ENTRY.RECEIPT, encodeReceipt(r), day);
    driver.add(ENTRY.RECEIPT, encodeReceipt(r), day);
  }
  const WAITVAL = 2;

  it('is much lower than an honest one with the same number of trips, and says why', () => {
    const farmer = ledgerOf(newIdentity(random));
    const friend = ledgerOf(newIdentity(random));
    const honest = ledgerOf(newIdentity(random));
    for (let i = 0; i < 20; i++) {
      ride(farmer, friend, 100 + Math.floor(i / 2), LATENCY.INSTANT);
      ride(
        ledgerOf(newIdentity(random)),
        honest,
        100 + i,
        [LATENCY.FAST, LATENCY.QUICK, LATENCY.NORMAL, LATENCY.SLOW][i % 4],
      );
    }
    const f = reputationOf({ profileId: farmer.id, entries: farmer.entries, today: 200 });
    const h = reputationOf({ profileId: honest.id, entries: honest.entries, today: 200 });
    expect(h.patterns).toEqual([]);
    expect(f.patterns.map((p) => p.id)).toEqual(
      expect.arrayContaining(['REPEAT_PAIR', 'FEW_COUNTERPARTS']),
    );
    expect(f.suspicion).toBeGreaterThan(0.7);
    expect(h.score).toBeGreaterThan(f.score * 3);
    expect(f.scoreBeforePatterns).toBeGreaterThan(f.score);
    // a ring found elsewhere adds to it
    const ringed = reputationOf({
      profileId: honest.id,
      entries: honest.entries,
      today: 200,
      inRing: true,
    });
    expect(ringed.patterns.map((p) => p.id)).toContain('CLOSED_RING');
    expect(ringed.score).toBeLessThan(h.score);
  });
});
