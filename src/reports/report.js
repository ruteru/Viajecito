/**
 * A report of impersonation, from somebody who made a trip with the person (or thought they were about to): the person who showed up was not
 * the one the verified identity showed, or the vehicle was not the one the credentials named. A closed list: no free text, because free text is
 * how a report becomes an insult, a leak or a lawsuit. The report names the identity KEY the reporter saw in the trip (the key is the one thing
 * both sides always see) and carries the reporter's signature; only the naming nodes can turn that key into a profile.
 */
import { Reader, Writer, utf8 } from '../p2p/bytes';
import { hash, sign, verify } from '../p2p/crypto';

export const REPORT_KIND = { PERSON: 1, VEHICLE: 2 };
const DOM = utf8('viajecito/report/v1');

/** @param {{kind:number, targetKey:Uint8Array, tripId:Uint8Array, day:number, reporter:{seed:Uint8Array,pub:Uint8Array}}} o */
export function buildReport({ kind, targetKey, tripId, day, reporter }) {
  const body = new Writer().u8(kind).raw(targetKey).raw(tripId).u16(day).raw(reporter.pub).finish();
  return {
    kind,
    targetKey,
    tripId,
    day,
    reporterKey: reporter.pub,
    sig: sign(reporter, hash(DOM, body)),
  };
}
export const encodeReport = (r) =>
  new Writer()
    .u8(r.kind)
    .raw(r.targetKey)
    .raw(r.tripId)
    .u16(r.day)
    .raw(r.reporterKey)
    .raw(r.sig)
    .finish();

export function decodeReport(bytes) {
  try {
    const rd = new Reader(bytes);
    const r = {
      kind: rd.u8(),
      targetKey: rd.raw(32),
      tripId: rd.raw(8),
      day: rd.u16(),
      reporterKey: rd.raw(32),
      sig: rd.raw(64),
    };
    rd.end();
    return verifyReport(r) ? r : null;
  } catch {
    return null;
  }
}

export function verifyReport(r) {
  if (!Object.values(REPORT_KIND).includes(r.kind)) return false;
  const body = new Writer()
    .u8(r.kind)
    .raw(r.targetKey)
    .raw(r.tripId)
    .u16(r.day)
    .raw(r.reporterKey)
    .finish();
  return verify(r.reporterKey, hash(DOM, body), r.sig);
}
