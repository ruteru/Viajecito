/**
 * What the SIGNED log proves about a claim, before any human judgement. Arbiters still decide; this removes
 * the factual arguments ("what was the fare?", "did he confirm payment?") because the log answers them.
 */
import { equalBytes, fromHex, toHex } from '../p2p/bytes';
import { hash } from '../p2p/crypto';
import { verifyRecord } from '../p2p/tripLog';
import { EVIDENCE } from '../core';
import { CLAIM, ROLE, claimIsTimely, recordHash } from './claim';

/** Does this file match the hash committed in the log? */
export const evidenceFileMatches = (entry, bytes) => equalBytes(hash(bytes), fromHex(entry.sha256));

/**
 * @returns {{
 *   valid:boolean, problems:string[], strength:'STRONG'|'CONTESTED'|'WEAK'|'NEEDS_JUDGEMENT'|'UNSUPPORTED',
 *   notes:string[], settlement:object, evidence:object[]
 * }}
 */
export function analyzeClaim(record, claim) {
  const v = verifyRecord(record);
  const notes = [];
  const out = {
    valid: false,
    problems: [...(v.problems ?? [])],
    strength: 'UNSUPPORTED',
    notes,
    settlement: v.settlement,
    evidence: v.settlement?.evidence ?? [],
  };
  if (!v.ok) return out;
  if (!equalBytes(record.tripId, claim.tripId))
    return { ...out, problems: [...out.problems, 'claim is about another trip'] };
  if (v.riderPub !== toHex(claim.riderPub) || v.driver.pub !== toHex(claim.driverPub)) {
    return { ...out, problems: [...out.problems, 'parties do not match the record'] };
  }
  if (!claimIsTimely(claim, v.startedAt))
    return { ...out, problems: [...out.problems, 'claim filed outside the 72 h window'] };
  out.valid = true;
  if (equalBytes(recordHash(record), claim.recordHash))
    notes.push('record is exactly the one the claimant relied on');
  else
    notes.push(
      "record differs from the claimant's (normal for the other party: compare the unsigned tails)",
    );

  const s = v.settlement;
  const fare = s.fare;
  const claimantIsDriver = claim.role === ROLE.DRIVER;
  if (
    claim.amountPesos > 0 &&
    fare &&
    claim.amountPesos > fare.amountPesos &&
    claim.type !== CLAIM.DAMAGE
  ) {
    notes.push('amount claimed exceeds the agreed fare');
    return { ...out, strength: 'UNSUPPORTED' };
  }

  switch (claim.type) {
    case CLAIM.NON_PAYMENT:
    case CLAIM.UNDERPAYMENT: {
      if (!claimantIsDriver)
        return { ...out, notes: [...notes, 'only the driver can claim non-payment'] };
      if (!fare?.accepted) return { ...out, notes: [...notes, 'no fare was agreed in the log'] };
      if (s.status === 'PAID')
        return { ...out, notes: [...notes, 'the driver himself confirmed receipt in the log'] };
      if (s.status === 'CONTESTED') {
        notes.push(
          'rider claims it paid and driver says it was not received: needs off-band proof (bank statement)',
        );
        return { ...out, strength: 'CONTESTED' };
      }
      if (s.missingPesos > 0) {
        notes.push(
          `fare ${fare.amountPesos}, confirmed ${s.confirmedPesos}, reported missing ${s.missingPesos}`,
        );
        return { ...out, strength: 'STRONG' };
      }
      notes.push('the driver did not report the missing payment in the log at the time');
      return { ...out, strength: 'WEAK' };
    }
    case CLAIM.NO_SHOW: {
      // The trip never started: the signed log has no START_ACK from the driver.
      const started = v.timeline.some((e) => e.name === 'START_ACK');
      if (started)
        return {
          ...out,
          notes: [...notes, 'the trip did start (the driver acknowledged it in the log)'],
        };
      if (claimantIsDriver) {
        notes.push(
          'the trip never started; whether the rider was absent needs the location evidence',
        );
        return { ...out, strength: 'NEEDS_JUDGEMENT' };
      }
      if (s.confirmedPesos > 0) {
        notes.push(
          `the driver confirmed ${s.confirmedPesos} in advance and the trip never started: the rider is owed that back`,
        );
        return { ...out, strength: 'STRONG' };
      }
      notes.push('the trip never started and nothing was paid in advance');
      return { ...out, strength: 'NEEDS_JUDGEMENT' };
    }
    case CLAIM.OVERCHARGE: {
      if (claimantIsDriver)
        return { ...out, notes: [...notes, 'only the rider can claim overcharge'] };
      if (fare?.accepted && s.confirmedPesos > fare.amountPesos) {
        notes.push(
          `driver confirmed ${s.confirmedPesos} against an agreed fare of ${fare.amountPesos}`,
        );
        return { ...out, strength: 'STRONG' };
      }
      return { ...out, notes: [...notes, 'the log shows no collection above the agreed fare'] };
    }
    case CLAIM.DAMAGE: {
      const ev = s.evidence;
      const before = ev.filter((e) => e.kind === EVIDENCE.CAR_BEFORE);
      const damage = ev.filter(
        (e) => e.kind === EVIDENCE.DAMAGE && e.who === (claimantIsDriver ? 'driver' : 'rider'),
      );
      const respondent = claimantIsDriver ? 'rider' : 'driver';
      notes.push(
        `${before.length} 'before' record(s), ${damage.length} damage record(s) by the claimant`,
      );
      if (before.some((e) => e.who === respondent))
        notes.push(
          'the respondent also recorded the "before" state, so both saw the same starting condition',
        );
      if (!damage.length) return { ...out, strength: 'WEAK' };
      return { ...out, strength: before.length ? 'NEEDS_JUDGEMENT' : 'WEAK' }; // photos still have to be inspected
    }
    default:
      return { ...out, strength: 'NEEDS_JUDGEMENT' };
  }
}
