/**
 * Mesh router: turns a carrier of direct neighbours into a multi-hop network. Every phone running it helps
 * every other phone, and none of them learns anything private.
 *
 * Gate zero, BUILD ADMISSION (src/release): before anything else, a neighbour must prove it runs a build
 * listed in the quorum-signed registry (challenge/response bound to both addresses). We ignore, never relay
 * for, and never send trip data to a neighbour that is not admitted, and if OUR OWN build is not allowed
 * the router does nothing at all except fetch a newer registry. Only registry gossip passes unadmitted peers,
 * because a peer that is merely outdated needs it to learn it must update.
 *
 * Then three kinds of traffic (see docs/DATA_CLASSIFICATION.md):
 *  1. PUBLIC items (relay announcements)           → replicated on EVERY node via inventory gossip.
 *  2. EPHEMERAL requests (REQUEST)                  → flooded a few hops, deduplicated, expire in 120 s.
 *  3. PRIVATE trip traffic (OFFER, ACCEPT, DATA)    → forwarded blindly along a circuit learned from the request.
 */
import { Reader, Writer, concat, toHex } from './bytes';
import {
  T_ACCEPT,
  T_CREDS,
  T_DATA,
  T_DENY,
  T_FLOOD,
  T_GET,
  T_HELLO,
  T_INV,
  T_OFFER,
  T_PROOF,
  T_PUB,
  T_REJECT,
  T_REQUEST,
  T_SNAP,
  T_SNAPGET,
  T_VERIFY,
  REQUEST_TTL_SECONDS,
  TRIP_ID_BYTES,
  parseRequest,
} from './codec';
import { hash } from './crypto';
import { ITEM_ID_BYTES, PublicStore } from './publicStore';
import { REJECT, hopChallenge, rejectName } from '../release/admission';

export const DEFAULT_FLOOD_TTL = 4;
export const MAX_CIRCUITS = 2000;
export const CIRCUIT_IDLE_SECONDS = 900;
const MAX_INV = 128;
const CONTROL = new Set([T_HELLO, T_PROOF, T_SNAP, T_SNAPGET, T_REJECT]);

const REJECT_FOR = {
  SELF_BLOCKED: REJECT.SELF_BLOCKED,
  UNREGISTERED: REJECT.UNREGISTERED,
  REVOKED: REJECT.REVOKED,
  OUTDATED: REJECT.OUTDATED,
  UNVERIFIED_NEWER: REJECT.UNVERIFIABLE,
};
const idBytes = (hex) => Uint8Array.from(hex.match(/../g).map((h) => parseInt(h, 16)));

export class MeshRouter {
  /**
   * @param {Object} o
   * @param {object} o.carrier
   * @param {import('../release/admission').Admission} o.admission  REQUIRED: there is no unadmitted mode
   * @param {()=>number} [o.nowSec]
   * @param {PublicStore} [o.store]
   */
  constructor({
    carrier,
    admission,
    nowSec = () => Math.floor(Date.now() / 1000),
    store,
    ttl = DEFAULT_FLOOD_TTL,
  }) {
    if (!admission) throw new Error('MeshRouter requires build admission');
    this.carrier = carrier;
    this.admission = admission;
    this.guard = admission.guard;
    this.nowSec = nowSec;
    this.store = store ?? new PublicStore(nowSec);
    this.ttl = ttl;
    this.addr = carrier.addr;
    this.handlers = { message: [], gone: [], rejected: [] };
    this.isLocal = () => false; // set by the ViajecitoNode: "am I an endpoint of this trip?"
    this.seen = new Map();
    this.circuits = new Map(); // tripId hex -> { riderSide, driverSide, offers:Map<tag,hop>, last }
    this.admitted = new Map(); // neighbour addr -> build the neighbour proved
    this.nonces = new Map(); // neighbour addr -> nonce we challenged it with
    this.rejections = new Map(); // neighbour addr -> reason they gave us
    this.stats = { relayed: 0, dropped: 0, selfBlocked: 0, notAdmitted: 0 };

    carrier.onMessage((b, from) => this._onRaw(b, from));
    carrier.onPeerUp((addr) => this._sendHello(addr));
    carrier.onPeerGone((addr) => this._peerGone(addr));
    this.guard.onChange(() => this._onGuardChange());
  }

  // ---- Carrier-shaped interface used by ViajecitoNode ----------------------------------------------------
  /** Only admitted neighbours (and nothing at all while our own build is blocked). */
  neighbors() {
    if (!this.guard.allowed()) return [];
    return this.carrier.neighbors().filter((n) => this.admitted.has(n));
  }
  onMessage(fn) {
    this.handlers.message.push(fn);
  }
  onPeerGone(fn) {
    this.handlers.gone.push(fn);
  }
  /** fn({ addr, reason }) when a neighbour refuses our build (e.g. OUTDATED: tell the user to update). */
  onRejected(fn) {
    this.handlers.rejected.push(fn);
  }
  onPeerUp() {}
  setLocalCheck(fn) {
    this.isLocal = fn;
  }
  leave() {
    this.carrier.leave();
  }

  /** Flood an ephemeral signed message a few hops. */
  broadcast(inner) {
    if (!this.guard.allowed()) return;
    this.seen.set(this._floodId(inner), this.nowSec() + REQUEST_TTL_SECONDS * 2);
    const frame = concat(Uint8Array.of(T_FLOOD, this.ttl), inner);
    for (const n of this.neighbors()) this.carrier.send(n, frame);
  }

  /** Direct send to a neighbour (the next hop toward the other endpoint). */
  send(to, bytes) {
    if (!this.guard.allowed() || !this.admitted.has(to)) return false;
    this.carrier.send(to, bytes);
    return true;
  }

  /** Publish a public item (a relay announcement) from this node. */
  publish(frame) {
    const r = this.store.add(frame);
    if (r === 'new') this._announce([toHex(hash(frame).slice(0, ITEM_ID_BYTES))], null);
    return r;
  }

  // ---- admission (hop level) ----------------------------------------------------------------------------
  _sendHello(addr) {
    const nonce = this.admission.random(16);
    this.nonces.set(addr, nonce);
    this.carrier.send(addr, concat(Uint8Array.of(T_HELLO), nonce));
  }

  _onHello(bytes, from) {
    if (bytes.length !== 17) return;
    const challenge = hopChallenge(bytes.slice(1), from, this.addr); // verifier = them, prover = us
    const w = new Writer().u8(T_PROOF).u32(this.guard.seq).blob(this.admission.prove(challenge));
    this.carrier.send(from, w.finish());
  }

  _onProof(bytes, from) {
    const nonce = this.nonces.get(from);
    if (!nonce) return; // we never challenged this neighbour
    this.nonces.delete(from);
    const r = new Reader(bytes);
    r.u8();
    const theirSeq = r.u32();
    const proof = r.blob(32768);
    r.end();
    const res = this.admission.check(proof, hopChallenge(nonce, this.addr, from)); // verifier = us, prover = them
    if (res.ok) {
      this.admitted.set(from, res.build);
      this._sendInv(from, this.store.ids());
    } else {
      this.admitted.delete(from);
      this.carrier.send(from, Uint8Array.of(T_REJECT, res.code));
    }
    // Registry sync runs for everyone, admitted or not: an outdated peer needs the newer registry to learn why.
    if (theirSeq > this.guard.seq) this.carrier.send(from, Uint8Array.of(T_SNAPGET));
    else if (theirSeq < this.guard.seq) this._sendSnapshot(from);
  }

  _onReject(bytes, from) {
    const reason = rejectName(bytes[1]);
    this.rejections.set(from, reason);
    this.handlers.rejected.forEach((fn) => fn({ addr: from, reason }));
  }

  _sendSnapshot(to) {
    if (this.guard.snapshotBytes)
      this.carrier.send(to, concat(Uint8Array.of(T_SNAP), this.guard.snapshotBytes));
  }

  _onSnap(bytes, from) {
    const res = this.guard.ingest(bytes.slice(1));
    if (res.result !== 'accepted') return;
    for (const n of this.carrier.neighbors()) if (n !== from) this._sendSnapshot(n); // gossip it onward
  }

  /** A new registry can change everything: re-judge every neighbour, and try again with those we refused. */
  _onGuardChange() {
    for (const [addr, build] of [...this.admitted]) {
      const cls = this.guard.allowed()
        ? this.guard.classify({ versionCode: build.versionCode, hash: idBytes(build.hash) }).cls
        : 'SELF_BLOCKED';
      if (cls !== 'OK') {
        this.admitted.delete(addr);
        this.carrier.send(addr, Uint8Array.of(T_REJECT, REJECT_FOR[cls] ?? REJECT.UNREGISTERED));
        this._dropCircuitsVia(addr);
      }
    }
    if (this.guard.allowed()) {
      for (const n of this.carrier.neighbors()) if (!this.admitted.has(n)) this._sendHello(n);
    }
  }

  // ---- inbound -----------------------------------------------------------------------------------------
  _deliver(bytes, from) {
    this.handlers.message.forEach((fn) => fn(bytes, from));
  }

  _onRaw(bytes, from) {
    try {
      this._sweep();
      const t = bytes[0];
      if (CONTROL.has(t)) {
        switch (t) {
          case T_HELLO:
            return this._onHello(bytes, from);
          case T_PROOF:
            return this._onProof(bytes, from);
          case T_SNAP:
            return this._onSnap(bytes, from);
          case T_SNAPGET:
            return this._sendSnapshot(from);
          default:
            return this._onReject(bytes, from);
        }
      }
      if (!this.guard.allowed()) return void this.stats.selfBlocked++; // a blocked build uses no network
      if (!this.admitted.has(from)) return void this.stats.notAdmitted++; // unknown or refused build: ignore completely
      switch (t) {
        case T_FLOOD:
          return this._onFlood(bytes, from);
        case T_OFFER:
        case T_VERIFY:
        case T_CREDS:
        case T_ACCEPT:
        case T_DENY:
        case T_DATA:
          return this._onTrip(bytes, from);
        case T_PUB:
          return this._onPub(bytes, from);
        case T_INV:
          return this._onInv(bytes, from);
        case T_GET:
          return this._onGet(bytes, from);
        default:
          this.stats.dropped++;
      }
    } catch {
      this.stats.dropped++;
    }
  }

  _floodId(inner) {
    return toHex(hash(inner).slice(0, 8));
  }

  _onFlood(bytes, from) {
    const ttl = bytes[1];
    const inner = bytes.slice(2);
    const id = this._floodId(inner);
    if (this.seen.has(id)) return;
    this.seen.set(id, this.nowSec() + REQUEST_TTL_SECONDS * 2);

    if (inner[0] !== T_REQUEST) return void this.stats.dropped++; // only requests are flooded
    const req = parseRequest(inner);
    if (!req) return void this.stats.dropped++; // relays never forward unsigned garbage
    const age = this.nowSec() - req.createdAt;
    if (age > REQUEST_TTL_SECONDS || age < -30) return void this.stats.dropped++;

    const tripHex = toHex(req.tripId);
    const canRelay = ttl > 1 && this._makeRoom() && !this.isLocal(tripHex);
    if (canRelay) {
      this.circuits.set(tripHex, {
        riderSide: from,
        driverSide: null,
        offers: new Map(),
        last: this.nowSec(),
      });
    }
    this._deliver(inner, from);
    if (!canRelay) return;
    const fwd = concat(Uint8Array.of(T_FLOOD, ttl - 1), inner);
    for (const n of this.neighbors()) if (n !== from) this.carrier.send(n, fwd);
    this.stats.relayed++;
  }

  _onTrip(bytes, from) {
    const r = new Reader(bytes);
    const type = r.u8();
    const tripId = r.raw(TRIP_ID_BYTES);
    const tripHex = toHex(tripId);

    if (this.isLocal(tripHex)) return this._deliver(bytes, from); // we are an endpoint

    const c = this.circuits.get(tripHex);
    if (!c) return void this.stats.dropped++;
    c.last = this.nowSec();

    let next = null;
    if (type === T_OFFER) {
      // driver to rider: remember which neighbour each driver's offer came from, keyed by its trip key prefix
      if (from === c.riderSide) return void this.stats.dropped++;
      const blob = r.blob(65536);
      c.offers.set(toHex(blob.slice(0, 4)), from);
      if (c.offers.size > 16) c.offers.delete(c.offers.keys().next().value);
      next = c.riderSide;
    } else if (type === T_CREDS || (type === T_DENY && from !== c.riderSide)) {
      // driver to rider
      if (from === c.riderSide) return void this.stats.dropped++;
      next = c.riderSide;
    } else if (type === T_VERIFY || type === T_ACCEPT || type === T_DENY) {
      // rider to one specific driver: the 4-byte tag picks the path; ACCEPT locks it and forgets the other offers
      if (from !== c.riderSide) return void this.stats.dropped++;
      const hop = c.driverSide ?? c.offers.get(toHex(r.raw(4)));
      if (!hop) return void this.stats.dropped++;
      if (type === T_ACCEPT) {
        c.driverSide = hop;
        c.offers.clear();
      }
      next = hop;
    } else {
      if (from === c.riderSide) next = c.driverSide;
      else if (from === c.driverSide) next = c.riderSide;
    }
    if (!next || !this.admitted.has(next)) return void this.stats.dropped++;
    this.carrier.send(next, bytes);
    this.stats.relayed++;
  }

  // ---- public-data gossip --------------------------------------------------------------------------------
  _onPub(bytes, from) {
    if (this.store.add(bytes) === 'new') {
      this._announce([toHex(hash(bytes).slice(0, ITEM_ID_BYTES))], from);
    }
  }

  _announce(idHexes, except) {
    for (const n of this.neighbors()) if (n !== except) this._sendInv(n, idHexes);
  }

  _sendInv(to, idHexes) {
    for (let i = 0; i < idHexes.length; i += MAX_INV) {
      const chunk = idHexes.slice(i, i + MAX_INV);
      const w = new Writer().u8(T_INV).varint(chunk.length);
      for (const id of chunk) w.raw(idBytes(id));
      this.carrier.send(to, w.finish());
    }
  }

  _readIds(bytes) {
    const r = new Reader(bytes);
    r.u8();
    const n = r.varint();
    if (n > MAX_INV) throw new RangeError('too many ids');
    const ids = [];
    for (let i = 0; i < n; i++) ids.push(toHex(r.raw(ITEM_ID_BYTES)));
    r.end();
    return ids;
  }

  _onInv(bytes, from) {
    const missing = this._readIds(bytes).filter((id) => !this.store.has(id));
    if (!missing.length) return;
    const w = new Writer().u8(T_GET).varint(missing.length);
    for (const id of missing) w.raw(idBytes(id));
    this.carrier.send(from, w.finish());
  }

  _onGet(bytes, from) {
    for (const id of this._readIds(bytes)) {
      const f = this.store.frame(id);
      if (f) this.carrier.send(from, f);
    }
  }

  // ---- housekeeping ----------------------------------------------------------------------------------------
  _dropCircuitsVia(addr) {
    for (const [id, c] of this.circuits) {
      if (c.riderSide === addr || c.driverSide === addr) this.circuits.delete(id);
      else for (const [tag, hop] of c.offers) if (hop === addr) c.offers.delete(tag);
    }
  }

  _peerGone(addr) {
    this.admitted.delete(addr);
    this.nonces.delete(addr);
    this.rejections.delete(addr);
    this._dropCircuitsVia(addr);
    this.handlers.gone.forEach((fn) => fn(addr));
  }

  _makeRoom() {
    if (this.circuits.size < MAX_CIRCUITS) return true;
    this._sweep(true);
    return this.circuits.size < MAX_CIRCUITS;
  }

  _sweep(force = false) {
    const now = this.nowSec();
    if (!force && this._lastSweep === now) return;
    this._lastSweep = now;
    for (const [id, until] of this.seen) if (until < now) this.seen.delete(id);
    for (const [id, c] of this.circuits)
      if (now - c.last > CIRCUIT_IDLE_SECONDS) this.circuits.delete(id);
  }
}
