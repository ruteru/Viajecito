/**
 * Tamper-evident trip log.
 *
 * Each participant authors their own hash chain: h_i = H(h_{i-1} || seq || entry). Chains are cheap
 * (nothing extra travels per entry). Authenticity/non-repudiation comes from CHECKPOINTS: an Ed25519
 * signature over the chain head, sent at start, every few location updates, on SOS and at the end.
 * Everything after the last checkpoint is only as strong as the peer's AEAD (see docs/PROTOCOL.md).
 */
import { Reader, Writer, concat, equalBytes, toHex, utf8 } from './bytes';
import { hash, sign, verify } from './crypto';
import { applyPaymentEntry, emptyPayment, settlementStatus } from '../core/payment';
import { describeProof, e2eChallenge, proofSignatureValid } from '../release/admission';
import {
  K,
  KIND_NAMES,
  decodeEntry,
  parseAcceptPlain,
  parseOfferPlain,
  parseRequest,
  daysToIso,
} from './codec';

const varintBytes = (n) => new Writer().varint(n).finish();

export class Chain {
  constructor(tripId, authorPub) {
    this.tripId = tripId;
    this.author = authorPub;
    this.head = hash(utf8('viajecito/chain/v1'), tripId, authorPub);
    /** @type {{seq:number, body:Uint8Array}[]} */
    this.entries = [];
    /** @type {{seq:number, head:Uint8Array, sig:Uint8Array}[]} */
    this.checkpoints = [];
    this.lastSeq = -1;
  }
  push(seq, body) {
    this.head = hash(this.head, varintBytes(seq), body);
    this.entries.push({ seq, body });
    this.lastSeq = seq;
  }
}

export const checkpointMessage = (tripId, authorPub, seq, head) =>
  concat(utf8('CHK'), tripId, authorPub, new Writer().u32(seq).finish(), head);

export function signCheckpoint(identity, chain) {
  return {
    seq: chain.lastSeq,
    head: chain.head,
    sig: sign(identity, checkpointMessage(chain.tripId, chain.author, chain.lastSeq, chain.head)),
  };
}

export function checkCheckpoint(chain, cp) {
  return (
    cp.seq === chain.lastSeq &&
    equalBytes(cp.head, chain.head) &&
    verify(chain.author, checkpointMessage(chain.tripId, chain.author, cp.seq, cp.head), cp.sig)
  );
}

/** Recompute an author's chain from stored entries and check every checkpoint. */
function verifyAuthor(label, tripId, authorPub, side, problems) {
  const c = new Chain(tripId, authorPub);
  const headAt = new Map();
  let prev = -1;
  for (const e of side.entries) {
    if (e.seq <= prev) problems.push(`${label}: entries out of order at seq ${e.seq}`);
    prev = e.seq;
    c.push(e.seq, e.body);
    headAt.set(e.seq, c.head);
  }
  let lastSigned = -1;
  for (const cp of side.checkpoints) {
    const h = headAt.get(cp.seq);
    if (!h || !equalBytes(h, cp.head))
      problems.push(`${label}: checkpoint ${cp.seq} does not match the entries`);
    else if (!verify(authorPub, checkpointMessage(tripId, authorPub, cp.seq, cp.head), cp.sig))
      problems.push(`${label}: checkpoint ${cp.seq} has an invalid signature`);
    else lastSigned = Math.max(lastSigned, cp.seq);
  }
  const unsignedTail = side.entries.filter((e) => e.seq > lastSigned).length;
  return { lastSigned, unsignedTail };
}

/**
 * Verify a trip record OFFLINE, with no network and no trust in either participant.
 * @returns {{ok:boolean, problems:string[], driver?:object, riderPub?:string, timeline:object[], coverage:object}}
 */
/**
 * Merges the two authors' chains into ONE order using the signed `seen` counters (an entry is placed after every peer
 * entry that its author had already received), never by comparing the two phones' clocks. When nothing constrains the
 * order, the earlier timestamp goes first. Contradictory counters (only possible from a tampering party) are reported.
 */
export function causalMerge(riderList, driverList, problems = []) {
  const out = [];
  let i = 0;
  let j = 0;
  while (i < riderList.length || j < driverList.length) {
    const r = riderList[i];
    const d = driverList[j];
    const rOk = r && (!d || d.seq >= r.seen); // every driver entry the rider had seen is already placed
    const dOk = d && (!r || r.seq >= d.seen);
    let take;
    if (rOk && dOk) take = r.at <= d.at ? 'r' : 'd';
    else if (rOk) take = 'r';
    else if (dOk) take = 'd';
    else {
      problems.push('causal order of the two chains is inconsistent');
      take = r && (!d || r.at <= d.at) ? 'r' : 'd';
    }
    out.push(take === 'r' ? riderList[i++] : driverList[j++]);
  }
  return out;
}

export function verifyRecord(record) {
  const problems = [];
  const fail = (m) => {
    problems.push(m);
    return { ok: false, problems, timeline: [], coverage: {} };
  };

  const req = parseRequest(record.request);
  if (!req) return fail('request signature invalid');
  if (!equalBytes(req.tripId, record.tripId)) return fail('tripId does not match request');

  const offer = parseOfferPlain(record.offerPlain, {
    tripId: req.tripId,
    riderEphPub: req.riderEphPub,
    driverEphPub: record.driverEphPub,
    proof: record.driverProof,
  });
  if (!offer) return fail('offer signature invalid');
  const accept = parseAcceptPlain(record.acceptPlain, {
    tripId: req.tripId,
    riderEphPub: req.riderEphPub,
    driverEphPub: record.driverEphPub,
    proof: record.riderProof,
  });
  if (!accept) return fail('rider binding signature invalid');

  // Which app build did each party run? (signature checked here; whether the build was OFFICIAL needs the registry)
  const builds = {};
  for (const [who, proof, label, args] of [
    ['driver', record.driverProof, 'offer', [req.tripId, req.riderEphPub, record.driverEphPub]],
    ['rider', record.riderProof, 'verify', [req.tripId, req.riderEphPub, record.driverEphPub]],
  ]) {
    const d = describeProof(proof);
    if (!d || !proofSignatureValid(proof, e2eChallenge(label, ...args))) {
      problems.push(`${who}: build proof is missing or invalid`);
      continue;
    }
    builds[who] = {
      versionCode: d.versionCode,
      platform: d.platform,
      sourceHash: toHex(d.buildHash),
      attested: d.evidence.length > 0,
    };
  }

  const riderSide = verifyAuthor('rider', req.tripId, accept.riderPub, record.rider, problems);
  const driverSide = verifyAuthor('driver', req.tripId, offer.driverPub, record.driver, problems);

  const decoded = { rider: [], driver: [] };
  for (const [who, side] of [
    ['rider', record.rider],
    ['driver', record.driver],
  ]) {
    for (const e of side.entries) {
      try {
        const d = decodeEntry(e.body);
        decoded[who].push({
          who,
          seq: e.seq,
          at: req.createdAt + d.t,
          name: KIND_NAMES[d.kind],
          ...d,
        });
      } catch {
        problems.push(`${who}: entry ${e.seq} is malformed`);
      }
    }
  }
  const timeline = causalMerge(decoded.rider, decoded.driver, problems);

  // Identity: only commitments are in the record. A trip that started without both sides verifying the other is a defect.
  const idEntries = (who) => timeline.filter((e) => e.who === who && e.name === 'IDENTITY_OK');
  if (timeline.some((e) => e.name === 'START_ACK')) {
    for (const who of ['rider', 'driver']) {
      if (!idEntries(who).length)
        problems.push(`${who}: the trip started with no identity verification recorded`);
    }
  }
  const idSummary = (who) => {
    const e = idEntries(who)[0];
    return e ? { root: e.root } : null;
  };

  // What was agreed and what was paid, from the signed entries only (same reducer the phones use).
  const pay = timeline.reduce((st, e) => applyPaymentEntry(st, e, e.who), emptyPayment());

  return {
    ok: problems.length === 0,
    problems,
    tripId: toHex(req.tripId),
    startedAt: req.createdAt,
    driver: { pub: toHex(offer.driverPub), ...offer.creds },
    riderPub: toHex(accept.riderPub),
    pickup: accept.pickup,
    dropoff: accept.dropoff,
    builds,
    driverAcceptedMethods: offer.methods,
    // commitments to the identity each side checked in the OTHER (the data itself is held by the parties, and checks against these)
    identity: {
      driverVerifiedByRider: idSummary('rider'),
      riderVerifiedByDriver: idSummary('driver'),
    },
    settlement: { status: settlementStatus(pay), ...pay },
    timeline,
    coverage: { rider: riderSide, driver: driverSide },
    incident: !!record.incident,
  };
}

// ---- archival encoding -------------------------------------------------------------------------

export function encodeRecord(rec) {
  const w = new Writer().u8(1).raw(rec.tripId).blob(rec.request).raw(rec.driverEphPub);
  w.blob(rec.offerPlain)
    .blob(rec.acceptPlain)
    .blob(rec.driverProof)
    .blob(rec.riderProof)
    .u8(rec.incident ? 1 : 0)
    .u32(rec.peerLostAt ?? 0);
  for (const side of [rec.rider, rec.driver]) {
    w.varint(side.entries.length);
    for (const e of side.entries) w.varint(e.seq).blob(e.body);
    w.varint(side.checkpoints.length);
    for (const c of side.checkpoints) w.varint(c.seq).raw(c.head).raw(c.sig);
  }
  return w.finish();
}

export function decodeRecord(bytes) {
  const r = new Reader(bytes);
  if (r.u8() !== 1) throw new RangeError('unknown record version');
  const rec = {
    tripId: r.raw(8),
    request: r.blob(),
    driverEphPub: r.raw(32),
    offerPlain: r.blob(),
    acceptPlain: r.blob(),
    driverProof: r.blob(32768),
    riderProof: r.blob(32768),
    incident: r.u8() === 1,
    peerLostAt: r.u32(),
  };
  for (const key of ['rider', 'driver']) {
    const entries = [];
    for (let n = r.varint(); n > 0; n--) entries.push({ seq: r.varint(), body: r.blob() });
    const checkpoints = [];
    for (let n = r.varint(); n > 0; n--)
      checkpoints.push({ seq: r.varint(), head: r.raw(32), sig: r.raw(64) });
    rec[key] = { entries, checkpoints };
  }
  r.end();
  return rec;
}
