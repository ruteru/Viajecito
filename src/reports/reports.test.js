/** @jest-environment node */
import { randomBytes } from 'crypto';
import { newIdentity } from '../p2p/crypto';
import { toHex } from '../p2p/bytes';
import { dealShares } from '../naming/oprf';
import { NamingNode } from '../naming/committee';
import { ledgerIdOf } from '../naming/ids';
import { REPORT_KIND, buildReport, decodeReport, encodeReport, verifyReport } from './report';
import {
  FLAG_CONFIG,
  FlagStore,
  ReportBook,
  reporterWeight,
  signNotice,
  verifyNotice,
} from './flags';

const random = (n) => new Uint8Array(randomBytes(n));

function world() {
  const dealt = dealShares(2, 3, random);
  const clock = { t: 86400 * 1000 };
  const nodes = dealt.shares.map(
    (share) =>
      new NamingNode({
        share,
        identity: newIdentity(random),
        random,
        nowSec: () => clock.t,
        authorizeRegister: () => true,
        authorizeResolve: () => true,
      }),
  );
  const people = new Map();
  const person = (name) => {
    const identity = newIdentity(random);
    const root = random(32);
    for (const n of nodes)
      n.register({ root, ledgerId: ledgerIdOf(identity.pub), key: identity.pub, evidence: 'ok' });
    people.set(name, { identity, root });
    return identity;
  };
  const committee = new Map(nodes.map((n) => [n.share.index, n.identity.pub]));
  const book = new ReportBook({ node: nodes[0] });
  return { nodes, person, committee, book };
}
const report = (reporter, target, day, kind = REPORT_KIND.PERSON) =>
  buildReport({ kind, targetKey: target.pub, tripId: random(8), day, reporter });
const full = { weightOf: () => 1 };

describe('a report', () => {
  const a = newIdentity(random);
  const b = newIdentity(random);
  it('is signed by its author and survives encoding; a change breaks it', () => {
    const r = report(a, b, 500);
    expect(verifyReport(r)).toBe(true);
    expect(decodeReport(encodeReport(r))).toMatchObject({ kind: REPORT_KIND.PERSON, day: 500 });
    expect(verifyReport({ ...r, day: 501 })).toBe(false);
    expect(verifyReport({ ...r, kind: 9 })).toBe(false);
    expect(decodeReport(new Uint8Array(5))).toBeNull();
    const tampered = encodeReport(r);
    tampered[3] ^= 1;
    expect(decodeReport(tampered)).toBeNull();
  });
});

describe('turning reports into a flag', () => {
  it('needs enough independent reporters with enough weight, not just a number of reports', () => {
    const w = world();
    const target = w.person('target');
    const [r1, r2, r3] = ['r1', 'r2', 'r3'].map(w.person);
    expect(w.book.ingest(report(r1, target, 500), full).ok).toBe(true);
    expect(w.book.ingest(report(r2, target, 501), full).ok).toBe(true);
    expect(w.book.flags(502)).toEqual([]); // two people are not enough
    expect(w.book.ingest(report(r3, target, 502), full).ok).toBe(true);
    const flags = w.book.flags(503);
    expect(flags).toHaveLength(1);
    expect(flags[0]).toMatchObject({ kind: REPORT_KIND.PERSON, count: 3 });
    // reporters of little weight (no history) do not add up so fast
    const w2 = world();
    const t2 = w2.person('t');
    for (const n of ['a', 'b', 'c'])
      w2.book.ingest(report(w2.person(n), t2, 500), { weightOf: () => 0.5 });
    expect(w2.book.flags(503)).toEqual([]);
  });

  it('refuses reports that cannot count: same reporter twice, yourself, strangers, a bad signature, no standing', () => {
    const w = world();
    const target = w.person('t');
    const r1 = w.person('r1');
    const stranger = newIdentity(random);
    expect(w.book.ingest(report(r1, target, 500), full).ok).toBe(true);
    expect(w.book.ingest(report(r1, target, 510), full)).toEqual({
      ok: false,
      reason: 'DUPLICATE',
    });
    expect(w.book.ingest(report(r1, target, 531), full).ok).toBe(true); // after 30 days it is a new report
    expect(w.book.ingest(report(target, target, 500), full)).toEqual({
      ok: false,
      reason: 'SELF_REPORT',
    });
    expect(w.book.ingest(report(r1, stranger, 500), full)).toEqual({
      ok: false,
      reason: 'UNKNOWN_TARGET',
    });
    expect(w.book.ingest(report(stranger, target, 500), full)).toEqual({
      ok: false,
      reason: 'UNKNOWN_REPORTER',
    });
    expect(w.book.ingest({ ...report(r1, target, 500), day: 501 }, full)).toEqual({
      ok: false,
      reason: 'BAD_SIGNATURE',
    });
    expect(w.book.ingest(report(w.person('nobody'), target, 500), { weightOf: () => 0 })).toEqual({
      ok: false,
      reason: 'NO_STANDING',
    });
  });

  it('forgets old reports and lets a flag expire', () => {
    const w = world();
    const target = w.person('t');
    ['a', 'b', 'c'].forEach((n) => w.book.ingest(report(w.person(n), target, 500), full));
    expect(w.book.flags(520)).toHaveLength(1);
    expect(w.book.flags(500 + FLAG_CONFIG.windowDays)).toEqual([]); // older than the window: no longer counts
  });

  it('halves the weight of both sides when the accused reported the reporter in the same week', () => {
    const w = world();
    const a = w.person('a');
    const b = w.person('b');
    w.book.ingest(report(b, a, 500), full);
    const back = w.book.ingest(report(a, b, 503), full);
    expect(back.weight).toBe(0.5);
    expect(w.book.reports.find((r) => r.weight === 0.5)).toBeTruthy();
    expect(w.book.reports.filter((r) => r.weight === 0.5)).toHaveLength(2);
  });

  it('weighs a reporter by their public reputation', () => {
    expect(reporterWeight(null)).toBe(0);
    expect(reporterWeight({ status: 'INVALID' })).toBe(0);
    expect(reporterWeight({ status: 'VALID', evidence: 0, suspicion: 0 })).toBe(0.25);
    expect(reporterWeight({ status: 'VALID', evidence: 5, suspicion: 0 })).toBe(1);
    expect(reporterWeight({ status: 'VALID', evidence: 9, suspicion: 0.8 })).toBe(0.25); // looks like a farm: little weight
  });
});

describe('notices and what a phone does with them', () => {
  function flagged() {
    const w = world();
    const target = w.person('target');
    ['a', 'b', 'c'].forEach((n, i) => w.book.ingest(report(w.person(n), target, 500 + i), full));
    const flag = w.book.flags(505)[0];
    const notice = w.book.noticeFor(flag);
    return { w, target, notice };
  }

  it('need t committee signatures, over exactly these keys', () => {
    const { w, notice } = flagged();
    const one = signNotice(notice, { index: 1, identity: w.nodes[0].identity });
    expect(verifyNotice(one, { committee: w.committee, t: 2 })).toBe(false);
    const two = signNotice(one, { index: 2, identity: w.nodes[1].identity });
    expect(verifyNotice(two, { committee: w.committee, t: 2 })).toBe(true);
    expect(
      verifyNotice({ ...two, keys: [toHex(random(32))] }, { committee: w.committee, t: 2 }),
    ).toBe(false);
    expect(verifyNotice({ ...two, count: 99 }, { committee: w.committee, t: 2 })).toBe(false);
    const impostor = signNotice(signNotice(notice, { index: 1, identity: newIdentity(random) }), {
      index: 2,
      identity: newIdentity(random),
    });
    expect(verifyNotice(impostor, { committee: w.committee, t: 2 })).toBe(false);
    const sameTwice = { ...notice, sigs: [two.sigs[0], two.sigs[0]] };
    expect(verifyNotice(sameTwice, { committee: w.committee, t: 2 })).toBe(false);
  });

  it('become warnings for the key, with no network, until they expire, and an unsigned notice is ignored', () => {
    const { w, target, notice } = flagged();
    const signed = signNotice(signNotice(notice, { index: 1, identity: w.nodes[0].identity }), {
      index: 2,
      identity: w.nodes[1].identity,
    });
    const store = new FlagStore({ committee: w.committee, t: 2 });
    expect(store.add(notice)).toBe(false);
    expect(store.add(signed)).toBe(true);
    expect(store.alertsFor(toHex(target.pub), 510)).toEqual([
      { kind: REPORT_KIND.PERSON, count: 3, expires: signed.expires },
    ]);
    expect(store.alertsFor(toHex(newIdentity(random).pub), 510)).toEqual([]);
    expect(store.alertsFor(toHex(target.pub), signed.expires)).toEqual([]);
  });

  it('follow the profile to a new key: the notice lists every key the network knows for it', () => {
    const w = world();
    const target = w.person('t');
    const second = newIdentity(random);
    for (const n of w.nodes) n.addKey(ledgerIdOf(target.pub), second.pub);
    ['a', 'b', 'c'].forEach((n, i) => w.book.ingest(report(w.person(n), target, 500 + i), full));
    const keys = w.book.noticeFor(w.book.flags(505)[0]).keys;
    expect(keys).toEqual(expect.arrayContaining([toHex(target.pub), toHex(second.pub)]));
  });
});
