/**
 * From reports to a warning on the next phone. Done by the naming nodes (they can turn a key into a profile and phones cannot): they weigh the
 * reports and, when enough independent people reported the same profile, publish a FLAG NOTICE signed by t of them. A notice lists the identity
 * KEYS of the profile (already public in every trip) and the kind. Every phone keeps the notices it hears and checks them locally when an offer
 * or an identity arrives, so nobody has to ask a server whom they are about to meet.
 *
 * What it can and cannot know. It cannot know a report is TRUE: it counts distinct, real, weighted reporters, and a flag is a warning to read,
 * not a verdict: the next person decides whether to go ahead, and if they do they are told to compare the verified photo with the face and the
 * plate with the car (the identity of the app is the verification photo, and it cannot be changed). Abuse is limited by: one report per reporter
 * per target per kind in 30 days, a minimum of 3 independent reporters, less weight for reporters with no history or who look like a farm, and
 * half weight for retaliation (the accused reported the reporter in the last week). An accused person can ask for a review (not built).
 */
import { Writer, toHex, utf8 } from '../p2p/bytes';
import { hash, sign, verify } from '../p2p/crypto';
import { verifyReport } from './report';

export const FLAG_CONFIG = {
  limit: 3.0, // total weight of reports
  minReporters: 3, // distinct reporters (profiles, not keys)
  windowDays: 60, // reports older than this stop counting
  ttlDays: 90, // a flag lasts this long after its last report
  dedupeDays: 30,
  retaliationDays: 7,
  retaliationFactor: 0.5,
};
const DOM_NOTICE = utf8('viajecito/flag/notice/v1');

/** How much a reporter's word weighs, from their public reputation (the output of computeReputation): none if invalid, little if no history. */
export function reporterWeight(rep) {
  if (!rep || rep.status !== 'VALID') return 0;
  const w = 0.25 + 0.75 * Math.min(1, (rep.evidence ?? 0) / 5);
  return rep.suspicion > 0.5 ? w * 0.25 : w;
}

/** The node side: collects reports and decides when there is a flag. `node` is a NamingNode (`rootOfKey`, `keysOfRoot`). */
export class ReportBook {
  constructor({ node, config = FLAG_CONFIG }) {
    this.node = node;
    this.cfg = config;
    this.reports = []; // { reporterRoot, targetRoot, kind, day, weight }
  }

  /** @returns {{ok:true, weight:number}|{ok:false, reason:string}} */
  ingest(report, { weightOf }) {
    if (!verifyReport(report)) return { ok: false, reason: 'BAD_SIGNATURE' };
    const target = this.node.rootOfKey(toHex(report.targetKey));
    const reporter = this.node.rootOfKey(toHex(report.reporterKey));
    if (!target) return { ok: false, reason: 'UNKNOWN_TARGET' };
    if (!reporter) return { ok: false, reason: 'UNKNOWN_REPORTER' }; // only registered profiles can report
    if (reporter === target) return { ok: false, reason: 'SELF_REPORT' };
    const dup = this.reports.some(
      (r) =>
        r.reporterRoot === reporter &&
        r.targetRoot === target &&
        r.kind === report.kind &&
        report.day - r.day < this.cfg.dedupeDays,
    );
    if (dup) return { ok: false, reason: 'DUPLICATE' };
    let weight = weightOf(reporter);
    if (!(weight > 0)) return { ok: false, reason: 'NO_STANDING' };
    // retaliation: the accused reported this reporter recently, so both sides are discounted
    const back = this.reports.filter(
      (r) =>
        r.reporterRoot === target &&
        r.targetRoot === reporter &&
        Math.abs(report.day - r.day) <= this.cfg.retaliationDays,
    );
    if (back.length) {
      weight *= this.cfg.retaliationFactor;
      for (const r of back) r.weight *= this.cfg.retaliationFactor;
    }
    this.reports.push({
      reporterRoot: reporter,
      targetRoot: target,
      kind: report.kind,
      day: report.day,
      weight,
    });
    return { ok: true, weight };
  }

  /** Profiles that should carry a flag on `day`: enough independent weight inside the window, and the last report not older than the ttl. */
  flags(day) {
    const out = [];
    const groups = new Map();
    for (const r of this.reports) {
      if (day - r.day >= this.cfg.windowDays) continue;
      const k = `${r.targetRoot}|${r.kind}`;
      groups.set(k, [...(groups.get(k) ?? []), r]);
    }
    for (const [k, list] of groups) {
      const weight = list.reduce((a, r) => a + r.weight, 0);
      const reporters = new Set(list.map((r) => r.reporterRoot)).size;
      const last = Math.max(...list.map((r) => r.day));
      if (
        weight >= this.cfg.limit &&
        reporters >= this.cfg.minReporters &&
        day - last < this.cfg.ttlDays
      ) {
        const [root, kind] = k.split('|');
        out.push({
          root,
          kind: Number(kind),
          count: reporters,
          weight,
          lastDay: last,
          expires: last + this.cfg.ttlDays,
        });
      }
    }
    return out;
  }

  /** The notice for a flag: every identity key the profile has, so a phone can match whichever key it sees. */
  noticeFor(flag) {
    return {
      kind: flag.kind,
      keys: this.node.keysOfRoot(flag.root),
      count: flag.count,
      expires: flag.expires,
      sigs: [],
    };
  }
}

// ---- notices -------------------------------------------------------------------------------------------------------------------------

const noticeHash = (n) => {
  const w = new Writer().u8(n.kind).u16(n.count).u16(n.expires).u8(n.keys.length);
  for (const k of [...n.keys].sort())
    w.raw(Uint8Array.from(k.match(/../g), (x) => parseInt(x, 16)));
  return hash(DOM_NOTICE, w.finish());
};

/** A node adds its signature (the committee needs t of them). */
export function signNotice(notice, { index, identity }) {
  return {
    ...notice,
    sigs: [
      ...notice.sigs.filter((s) => s.index !== index),
      { index, sig: sign(identity, noticeHash(notice)) },
    ],
  };
}
export function verifyNotice(notice, { committee, t }) {
  const h = noticeHash(notice);
  const seen = new Set();
  let good = 0;
  for (const { index, sig } of notice.sigs) {
    const pub = committee.get(index);
    if (!pub || seen.has(index)) continue;
    seen.add(index);
    if (verify(pub, h, sig)) good++;
  }
  return good >= t;
}

/** The phone side: keeps the notices it has verified and answers "is this key flagged?" with no network. */
export class FlagStore {
  constructor({ committee, t }) {
    this.committee = committee;
    this.t = t;
    this.byKey = new Map(); // key hex -> notice[]
  }
  add(notice) {
    if (!verifyNotice(notice, { committee: this.committee, t: this.t })) return false;
    for (const k of notice.keys) {
      const list = (this.byKey.get(k) ?? []).filter((n) => n.kind !== notice.kind);
      this.byKey.set(k, [...list, notice]); // a newer notice of the same kind replaces the older
    }
    return true;
  }
  /** @returns {{kind:number, count:number, expires:number}[]} what the person about to meet this key should be told */
  alertsFor(keyHex, today) {
    return (this.byKey.get(keyHex) ?? [])
      .filter((n) => today < n.expires)
      .map(({ kind, count, expires }) => ({ kind, count, expires }));
  }
}
