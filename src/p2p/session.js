/**
 * One trip between exactly two devices. A session only exists while BOTH are connected:
 * it is created at the end of the REQUEST → OFFER → ACCEPT handshake over a live link, and if the
 * link drops it stops (PEER_LOST) instead of continuing alone.
 *
 * States: AWAITING_PICKUP → STARTING → ACTIVE → ENDING → ENDED
 *         any → PEER_LOST | ABORTED
 */
import { Reader, Writer, concat, equalBytes, toHex, utf8 } from './bytes';
import {
  ALERT_CODES,
  K,
  KIND_NAMES,
  T_DATA,
  TRIP_ID_BYTES,
  decodeEntry,
  encodeEntry,
  payload,
  toMicro,
} from './codec';
import { decryptFrame, deriveSessionKeys, encryptFrame, hash } from './crypto';
import { Chain, checkCheckpoint, signCheckpoint } from './tripLog';
import { checkEscrowMatchesFare } from '../defi/escrow';
import { namesCompatible, verifyIdentityBundle } from '../identity';
import {
  EVIDENCE,
  METHOD,
  TIMING,
  applyPaymentEntry,
  emptyPayment,
  evaluateDriverAcceptance,
  evaluateRideStart,
  generatePin,
  needsPrepayment,
  prepaymentConfirmed,
  validRiderAddr,
  pinsMatch,
  settlementStatus,
  validateFare,
} from '../core';

export const CHECKPOINT_EVERY = 10; // entries
export const MAX_PIN_ATTEMPTS = 3;
export const PEER_TIMEOUT_SECONDS = 45; // no frame from the peer for this long ⇒ treat as lost
export const KEEPALIVE_SECONDS = 15;

export class TripSession {
  /**
   * @param {Object} p
   * @param {'rider'|'driver'} p.role
   * @param {Uint8Array} p.tripId
   * @param {{seed:Uint8Array,pub:Uint8Array}} p.me  long-term identity (signs checkpoints)
   * @param {Uint8Array} p.mySessionSeed  trip ephemeral seed (rider eph / driver eph)
   * @param {Uint8Array} p.peerSessionPub
   * @param {Uint8Array} p.peerLongPub
   * @param {Object} p.handshake  raw material kept for the evidence record
   * @param {Object} p.creds  driver credentials as the gate expects them (signed by the driver key, already checked)
   * @param {number} p.createdAt  request time (epoch seconds); entry times are relative to it
   * @param {{send:(b:Uint8Array)=>void}} p.link
   * @param {(n:number)=>Uint8Array} p.random
   * @param {()=>number} p.nowSec
   * @param {Uint8Array} p.kycBundle  OUR identity disclosure + our own signed statement, sent to the counterpart over this encrypted session
   * @param {import('../identity').KycPolicy} p.kycPolicy  what the counterpart must reveal
   */
  constructor(p) {
    Object.assign(this, p);
    this.state = 'AWAITING_PICKUP';
    this.keys = deriveSessionKeys(p.mySessionSeed, p.peerSessionPub, p.tripId, p.role);
    this.sendSeq = 0;
    this.recvSeq = 0;
    this.mine = new Chain(p.tripId, p.me.pub);
    this.theirs = new Chain(p.tripId, p.peerLongPub);
    this.sinceCheckpoint = 0;
    this.incident = false;
    this.peerLostAt = 0;
    this.pin = p.role === 'rider' ? generatePin(p.random) : null; // rider shows it; driver reads it back
    this.givenPin = '';
    this.pay = emptyPayment(); // what was agreed and paid, derived from the signed log by one shared reducer
    this.driverPolicy = p.driverPolicy ?? { acceptedMethods: [] }; // fail closed: no method is accepted
    this.wrongPins = 0;
    this.peerPayTo = null; // the driver's transfer destination, in memory only
    this.peerIdentity = null; // what the counterpart disclosed and signed for. Lives only in memory of this session
    this.identityVerified = false;
    this.identityAdult = false;
    this.driverNameMatches = false;
    this._idChunks = null;
    this.kycPolicy = p.kycPolicy ?? {};
    this.endSent = false;
    this.lastRecvAt = p.nowSec();
    this.lastSentAt = p.nowSec();
    this.onEvent = () => {};
  }

  emit(type, data = {}) {
    this.onEvent({ type, ...data });
  }
  setState(s) {
    if (this.state === s) return;
    this.state = s;
    this.emit('STATE', { state: s });
  }

  get live() {
    return !['ENDED', 'PEER_LOST', 'ABORTED'].includes(this.state);
  }
  get tSec() {
    return Math.max(0, this.nowSec() - this.createdAt);
  }

  // ---- sending -------------------------------------------------------------------------------

  _sendBody(body, { chained, afterEnd = false }) {
    // Settlement facts (payment, evidence) may still be recorded after the trip ended or the peer vanished.
    if (!this.live && !(afterEnd && ['ENDED', 'PEER_LOST'].includes(this.state))) return false;
    const seq = this.sendSeq++;
    this.lastSentAt = this.nowSec();
    if (chained) this.mine.push(seq, body);
    const aad = concat(Uint8Array.of(T_DATA), this.tripId);
    const ct = encryptFrame(this.keys.send, seq, aad, body);
    try {
      this.link.send(
        concat(Uint8Array.of(T_DATA), this.tripId, new Writer().varint(seq).finish(), ct),
      );
    } catch {
      /* peer unreachable: the entry still lives in OUR signed chain */
    }
    return true;
  }

  _entry(kind, payload, opts = {}) {
    const body = encodeEntry(kind, this.tSec, payload, this.recvSeq);
    const ok = this._sendBody(body, { chained: true, ...opts });
    if (ok) this._track({ name: KIND_NAMES[kind], ...decodeEntry(body) }, this.role);
    return ok;
  }

  _track(entry, who) {
    this.pay = applyPaymentEntry(this.pay, entry, who);
  }

  // ---- identity (docs/KYC.md) --------------------------------------------------------------------------------------

  /**
   * Send OUR identity bundle to the counterpart. It travels inside this session's AEAD frames, so only the two phones can
   * read it, and in frames that are NOT part of the hash chain: the shared record never contains personal data.
   */
  shareIdentity() {
    const bytes = this.kycBundle;
    const CHUNK = 1100;
    const count = Math.ceil(bytes.length / CHUNK);
    if (count < 1 || count > 64) return false;
    for (let i = 0; i < count; i++) {
      const part = bytes.slice(i * CHUNK, (i + 1) * CHUNK);
      this._sendBody(concat(Uint8Array.of(K.ID_CHUNK, i, count), part), { chained: false });
    }
    return true;
  }

  _onIdChunk(body) {
    if (this.identityVerified) return; // first valid identity wins: a replay or a swap changes nothing
    const [index, count] = [body[1], body[2]];
    if (!(count >= 1 && count <= 64 && index < count) || body.length > 3 + 1200) return;
    if (!this._idChunks || this._idChunks.count !== count)
      this._idChunks = { count, parts: new Map() };
    this._idChunks.parts.set(index, body.slice(3));
    if (this._idChunks.parts.size < count) return;
    const bytes = concat(...Array.from({ length: count }, (_, i) => this._idChunks.parts.get(i)));
    this._idChunks = null;
    this._onIdentityBundle(bytes);
  }

  _onIdentityBundle(bytes) {
    const todayDays = Math.floor(this.nowSec() / 86_400) - 18_262;
    const r = verifyIdentityBundle({
      bytes,
      userPub: this.peerLongPub,
      policy: this.kycPolicy,
      todayDays,
    });
    if (!r.ok) {
      this.emit('IDENTITY_REJECTED', { failures: r.failures });
      return;
    }
    this.peerIdentity = r.identity;
    this.identityVerified = true;
    this.identityAdult = r.adult;
    if (this.role === 'rider')
      this.driverNameMatches = namesCompatible(r.identity.fullName, this.creds.fullName);
    // The shared record gets the commitment, never the data.
    this._entry(K.IDENTITY_OK, payload.identityOk({ root: r.root }));
    this.emit('IDENTITY', {
      identity: r.identity,
      adult: r.adult,
      nameMatches: this.driverNameMatches,
    });
  }

  /**
   * Driver: tell the rider where to transfer (alias, CBU or CVU). Sent over the encrypted session and kept OUT of the shared record.
   * @returns {boolean}
   */
  sharePayTo(payTo) {
    if (this.role !== 'driver' || !/^([A-Za-z0-9._-]{6,40}|\d{22})$/.test(payTo ?? ''))
      return false;
    return this._sendBody(concat(Uint8Array.of(K.PAYTO), utf8(payTo)), { chained: false });
  }

  _onPayTo(body) {
    if (this.role !== 'rider' || body.length > 1 + 40) return;
    const text = new TextDecoder().decode(body.slice(1));
    if (!/^([A-Za-z0-9._-]{6,40}|\d{22})$/.test(text)) return;
    this.peerPayTo = text;
    this.emit('PAYTO', { payTo: text });
  }

  // ---- money: fare, payment, evidence (docs/PAYMENTS.md) -----------------------------------------------

  get settlement() {
    return settlementStatus(this.pay);
  }

  /** Driver: propose the fare before the trip starts. The rider must accept exactly this amount and method. */
  proposeFare({ amountPesos, method, timing, estMeters = 0, defi, depositPesos = 0 }) {
    if (this.role !== 'driver' || this.state !== 'AWAITING_PICKUP') return false;
    if (validateFare({ amountPesos, method, timing, defi, depositPesos }).length) return false;
    return this._entry(
      K.FARE,
      payload.fare({ amountPesos, method, timing, estMeters, defi, depositPesos }),
    );
  }

  /** Rider: accept the driver's current proposal as is. */
  acceptFare({ riderAddr } = {}) {
    const f = this.pay.fare;
    if (this.role !== 'rider' || this.state !== 'AWAITING_PICKUP' || !f || f.accepted) return false;
    // A stablecoin fare also commits the address the rider will pay from, so the driver can recognise the escrow.
    if (f.method === METHOD.STABLECOIN && !validRiderAddr(f, riderAddr)) return false;
    return this._entry(K.FARE_OK, payload.fareOk({ ...f, riderAddr }));
  }

  /**
   * Driver: check what is ACTUALLY locked on chain (fetched by the app from a chain RPC) against the signed fare.
   * Only an exact match is recorded as ESCROW_OK, which is what lets the trip start. The chain, not anyone's word.
   * @param {object} onchain  see defi/escrow.js checkEscrowMatchesFare
   * @param {object|null} deployment  from defi/config.js deploymentFor(chain)
   * @param {string} txHash  the lock transaction (hex, 32 bytes), kept in the log for arbiters
   * @returns {{ok:true} | {ok:false, failures:string[]}}
   */
  verifyEscrow(onchain, deployment, txHash) {
    if (this.role !== 'driver') return { ok: false, failures: ['NOT_THE_DRIVER'] };
    const failures = checkEscrowMatchesFare(onchain, this.pay.fare, deployment);
    if (failures.length) {
      this.emit('ESCROW_MISMATCH', { failures });
      return { ok: false, failures };
    }
    return this._entry(K.ESCROW_OK, payload.tx(txHash))
      ? { ok: true }
      : { ok: false, failures: ['NOT_LIVE'] };
  }

  /**
   * Rider: hand the driver the signature (made by the rider's wallet over the EIP-712 `Start` data) that proves the rider
   * boarded. Without it the driver can never collect, and if it never arrives the rider can cancel and recover everything.
   * @param {string} sigHex 65-byte signature, hex
   */
  recordStartSignature(sigHex) {
    if (this.role !== 'rider' || !this.pay.escrow.verified || !/^[0-9a-f]{130}$/.test(sigHex))
      return false;
    return this._entry(K.ESCROW_START, payload.sig65(sigHex));
  }

  /** Either side: the escrow ended on chain (released, refunded or resolved by the panel). */
  recordEscrowOutcome({ outcome, txHash, driverPaidMicro = 0 }) {
    if (!this.pay.escrow.verified) return false;
    return this._entry(K.ESCROW_DONE, payload.escrowDone({ outcome, txHash, driverPaidMicro }), {
      afterEnd: true,
    });
  }

  /** Either side: a party opened the on-chain dispute. Keeps the record (incident). */
  recordEscrowDispute(txHash) {
    if (!this.pay.escrow.verified) return false;
    this.incident = true;
    const ok = this._entry(K.ESCROW_DISPUTE, payload.tx(txHash), { afterEnd: true });
    if (ok) this.checkpoint(true);
    return ok;
  }

  /** Rider: "I paid". `reference` (for example a transfer operation number) is stored only as a hash. */
  claimPayment({ amountPesos, reference } = {}) {
    const f = this.pay.fare;
    if (this.role !== 'rider' || !f?.accepted) return false;
    const ref = reference ? hash(utf8(String(reference))) : new Uint8Array(32);
    return this._entry(
      K.PAY_CLAIM,
      payload.payClaim({ amountPesos: amountPesos ?? f.amountPesos, method: f.method, ref }),
      { afterEnd: true },
    );
  }

  /**
   * Driver: "I RECEIVED this amount". Only the receiver can confirm, never a screenshot, never the payer.
   * Confirmations add up (partial payments).
   */
  confirmPayment(amountPesos) {
    const f = this.pay.fare;
    if (this.role !== 'driver' || !f?.accepted) return false;
    const amount = amountPesos ?? this.pay.claimed?.amountPesos ?? f.amountPesos;
    return this._entry(K.PAY_OK, payload.amount(amount), { afterEnd: true });
  }

  /** Driver: payment was not (fully) received. Marks the trip as an incident so its record is kept. */
  reportMissingPayment(amountPesos) {
    const f = this.pay.fare;
    if (this.role !== 'driver' || !f?.accepted) return false;
    this.incident = true;
    const owed = amountPesos ?? Math.max(0, f.amountPesos - this.pay.confirmedPesos);
    const ok = this._entry(K.PAY_MISSING, payload.amount(owed), { afterEnd: true });
    if (ok) this.checkpoint(true);
    return ok;
  }

  /**
   * Either side: commit to a photo or file by its SHA-256 (car before pickup, after drop-off, damage…).
   * The file itself stays on the device and is shown only to the other party or to arbiters.
   */
  addEvidence(kind, sha256) {
    if (!Object.values(EVIDENCE).includes(kind) || sha256?.length !== 32) return false;
    if (kind === EVIDENCE.DAMAGE) this.incident = true;
    const ok = this._entry(K.EVIDENCE, payload.evidence(kind, sha256), { afterEnd: true });
    if (ok) this.checkpoint(true);
    return ok;
  }

  /** Driver: does this driver's own policy ask for part of the fare in advance? */
  needsPrepay() {
    return (this.driverPolicy.prepayPct ?? 0) > 0;
  }

  checkpoint(afterEnd = false) {
    if (this.mine.lastSeq < 0) return;
    const cp = signCheckpoint(this.me, this.mine);
    this.mine.checkpoints.push(cp);
    this.sinceCheckpoint = 0;
    const body = new Writer().u8(K.CHECKPOINT).varint(cp.seq).raw(cp.head).raw(cp.sig).finish();
    this._sendBody(body, { chained: false, afterEnd });
  }

  _entryThenCheckpoint(kind, payload) {
    const ok = this._entry(kind, payload);
    if (ok) this.checkpoint();
    return ok;
  }

  /** ~13 bytes of plaintext → ~40 bytes on the wire. */
  location(lat, lng) {
    const ok = this._entry(K.LOC, new Writer().i32(toMicro(lat)).i32(toMicro(lng)).finish());
    if (ok && ++this.sinceCheckpoint >= CHECKPOINT_EVERY) this.checkpoint();
    return ok;
  }
  checkIn() {
    return this._entry(K.CHECKIN);
  }
  /** Alerts and SOS mark the trip as an incident: its record is kept until the owner deletes it. */
  alert(name, { incident = true } = {}) {
    this.incident = this.incident || incident;
    return this._entryThenCheckpoint(K.ALERT, Uint8Array.of(ALERT_CODES[name]));
  }
  sos(lat, lng) {
    this.incident = true;
    return this._entryThenCheckpoint(
      K.SOS,
      new Writer().i32(toMicro(lat)).i32(toMicro(lng)).finish(),
    );
  }

  /** Driver: reads back the rider's PIN. At most MAX_PIN_ATTEMPTS wrong tries before the ride is aborted. */
  submitPin(pin) {
    if (!/^\d{4}$/.test(pin)) return false;
    return this._entry(K.PIN, new Writer().u16(Number(pin)).finish());
  }
  /** Rider: records what they saw on the car (kept as evidence even if the gate blocks). */
  observePlate(plate) {
    return this._entry(K.PLATE, new Writer().str(plate).finish());
  }

  /**
   * Rider: run the full safety gate (SAF-001..006, 010). Only if EVERYTHING passes do we send START.
   * @returns {import('../core').GateResult}
   */
  tryStart({ observedPlate, trustedContacts }) {
    if (this.role !== 'rider' || this.state !== 'AWAITING_PICKUP') {
      return { ok: false, failures: ['INVALID_INPUT'] };
    }
    const result = evaluateRideStart({
      today: new Date(this.nowSec() * 1000).toISOString().slice(0, 10), // UTC date is never behind Argentina's: never lenient
      credentials: this.creds,
      trustedContacts,
      observedPlate,
      expectedPin: this.pin,
      givenPin: this.givenPin,
      identity: {
        counterpartVerified: this.identityVerified,
        counterpartAdult: this.identityAdult,
        nameMatchesCredentials: this.driverNameMatches,
      },
      fare: {
        agreed: !!this.pay.fare?.accepted,
        prepaid: !!this.pay.fare && needsPrepayment(this.pay.fare),
        prepaidConfirmed: prepaymentConfirmed(this.pay),
      },
    });
    if (!result.ok) {
      // A wrong plate is the classic "wrong car" signal: keep that record. Other blocks are just logged.
      this.alert('GATE_BLOCKED', { incident: result.failures.includes('PLATE_MISMATCH') });
      this.emit('GATE_BLOCKED', { failures: result.failures });
      return result;
    }
    this.setState('STARTING');
    this._entryThenCheckpoint(K.START);
    return result;
  }

  end() {
    if (!this.live) return false;
    const ok = this._entry(K.END, this.theirs.head);
    if (ok) {
      this.checkpoint();
      this.endSent = true;
      this.setState('ENDING');
      this._flagIfUnsettled();
    }
    return ok;
  }

  /** A trip that ends with an agreed fare not confirmed as paid is kept (SAF-063) so it can become a dispute. */
  _flagIfUnsettled() {
    if (this.pay.fare?.accepted && this.settlement !== 'PAID') {
      this.incident = true;
      this.emit('UNSETTLED', { settlement: this.settlement });
    }
  }

  /**
   * With relays in between, the peer is not our neighbour, so a closed link is not enough: silence is
   * the signal. Keep-alives are tiny (≈26 B) and are not recorded in the hash chain.
   */
  tick() {
    if (!this.live) return;
    const now = this.nowSec();
    if (now - this.lastRecvAt > PEER_TIMEOUT_SECONDS) return this.linkClosed();
    if (now - this.lastSentAt >= KEEPALIVE_SECONDS)
      this._sendBody(Uint8Array.of(K.PING), { chained: false });
  }

  linkClosed() {
    if (!this.live) return;
    this.peerLostAt = this.nowSec();
    this.incident = true;
    this.setState('PEER_LOST');
    this.emit('ALERT', { alert: { kind: 'PEER_LOST' } });
  }

  // ---- receiving ---------------------------------------------------------------------------------

  /** @param {Uint8Array} frame a full DATA frame (type byte included) */
  receive(frame) {
    try {
      this._receive(frame);
    } catch (e) {
      this.emit('ERROR', { reason: 'MALFORMED', detail: String(e?.message ?? e) });
    }
  }

  _receive(frame) {
    if (!this.live && this.state !== 'ENDED') return;
    const r = new Reader(frame);
    if (r.u8() !== T_DATA) throw new RangeError('not a data frame');
    r.raw(TRIP_ID_BYTES);
    const seq = r.varint();
    const ct = r.rest();

    // Strict order: replays, reordering and gaps are rejected (the hash chain needs every entry).
    if (seq !== this.recvSeq) return this.emit('ERROR', { reason: 'SEQUENCE', seq });
    let body;
    try {
      body = decryptFrame(this.keys.recv, seq, concat(Uint8Array.of(T_DATA), this.tripId), ct);
    } catch {
      return this.emit('ERROR', { reason: 'AUTH' });
    }
    this.recvSeq++;
    this.lastRecvAt = this.nowSec();
    if (body[0] === K.PING) return; // keep-alive: not part of the record
    if (body[0] === K.PAYTO) return this._onPayTo(body);
    if (body[0] === K.ID_CHUNK) return this._onIdChunk(body); // identity data: encrypted end to end, never in the record

    if (body[0] === K.CHECKPOINT) return this._onCheckpoint(body);

    this.theirs.push(seq, body);
    const e = decodeEntry(body);
    // Apply the entry to the derived payment state BEFORE telling anyone, so listeners never read stale state.
    this._track({ name: KIND_NAMES[e.kind], ...e }, this.role === 'rider' ? 'driver' : 'rider');
    this.emit('ENTRY', { from: 'peer', entry: e });
    this._onEntry(e);
  }

  _onCheckpoint(body) {
    const r = new Reader(body);
    r.u8();
    const cp = { seq: r.varint(), head: r.raw(32), sig: r.raw(64) };
    r.end();
    if (!checkCheckpoint(this.theirs, cp)) {
      this.incident = true;
      this.emit('ERROR', { reason: 'BAD_CHECKPOINT' });
      return this.setState('ABORTED');
    }
    this.theirs.checkpoints.push(cp);
  }

  _onEntry(e) {
    switch (e.kind) {
      case K.PIN:
        if (this.role !== 'rider') return;
        this.givenPin = e.pin;
        if (!pinsMatch(this.pin, e.pin) && ++this.wrongPins >= MAX_PIN_ATTEMPTS) {
          this.incident = true;
          this.emit('ERROR', { reason: 'PIN_ATTEMPTS_EXCEEDED' });
          this.setState('ABORTED');
        }
        break;
      case K.START:
        if (this.role === 'driver' && this.state === 'AWAITING_PICKUP') {
          // The driver's own risk policy (identity, prepaid, accepted method) decides, automatically.
          const dec = evaluateDriverAcceptance({
            policy: this.driverPolicy,
            state: this.pay,
            identity: { verified: this.identityVerified, adult: this.identityAdult },
          });
          if (!dec.ok) {
            this._entryThenCheckpoint(K.START_REFUSED, Uint8Array.of(dec.reason));
            this.setState('ABORTED');
            this.emit('START_REFUSED', { reason: dec.reason, failures: dec.failures });
            break;
          }
          this.setState('ACTIVE');
          this._entryThenCheckpoint(K.START_ACK); // co-signature: both chains now commit to the start
        }
        break;
      case K.START_REFUSED:
        if (this.role === 'rider' && ['AWAITING_PICKUP', 'STARTING'].includes(this.state)) {
          this.setState('ABORTED');
          this.emit('START_REFUSED', { reason: e.reason });
        }
        break;
      case K.START_ACK:
        if (this.role === 'rider' && this.state === 'STARTING') this.setState('ACTIVE');
        break;
      case K.SOS:
      case K.ALERT:
        this.incident = true;
        this.emit('ALERT', {
          alert: { kind: e.kind === K.SOS ? 'PEER_SOS' : 'PEER_ALERT' },
          entry: e,
        });
        break;
      case K.END:
        if (this.endSent) {
          this.setState('ENDED');
        } else {
          this._entry(K.END, this.theirs.head);
          this.checkpoint();
          this.endSent = true;
          this.setState('ENDED');
        }
        this._flagIfUnsettled();
        break;
      default:
    }
  }

  // ---- evidence -------------------------------------------------------------------------------------

  /** Everything needed to verify this trip offline later (see verifyRecord). Contains location data: store encrypted. */
  exportRecord() {
    const riderIsMe = this.role === 'rider';
    return {
      tripId: this.tripId,
      request: this.handshake.request,
      driverEphPub: this.handshake.driverEphPub,
      offerPlain: this.handshake.offerPlain,
      acceptPlain: this.handshake.acceptPlain,
      driverProof: this.handshake.driverProof,
      riderProof: this.handshake.riderProof,
      incident: this.incident,
      peerLostAt: this.peerLostAt,
      rider: riderIsMe ? chainData(this.mine) : chainData(this.theirs),
      driver: riderIsMe ? chainData(this.theirs) : chainData(this.mine),
    };
  }

  headHex() {
    return toHex(this.mine.head);
  }
}

const chainData = (c) => ({ entries: [...c.entries], checkpoints: [...c.checkpoints] });
