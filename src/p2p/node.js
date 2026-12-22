/**
 * An Viajecito node = one phone. It is simultaneously client and server for its own trips:
 * no backend exists, and nothing is stored or relayed on anyone's behalf.
 *
 * Handshake. Each side proves its BUILD to the other before anything personal is revealed:
 *   rider  ──REQUEST (broadcast, throw-away key, ~5 km area only)────────────▶ everyone nearby
 *   driver ──OFFER   (sealed: only the driver's build proof, nothing personal)▶ rider checks the build
 *   rider  ──VERIFY  (sealed: only the rider's build proof)──────────────────▶ driver checks the build
 *   driver ──CREDS   (sealed: credentials signed by the driver key, price)────▶ rider
 *   rider  ──ACCEPT  (sealed: rider identity + EXACT pickup/drop-off)────────▶ driver
 * If a build cannot be verified, the receiving phone refuses automatically with a signed DENY and the
 * refused phone warns its user ("unverified app"). From ACCEPT on, both hold a TripSession.
 */
import { concat, equalBytes, toHex } from './bytes';
import { PublicStore } from './publicStore';
import {
  REQUEST_TTL_SECONDS,
  T_ACCEPT,
  T_CREDS,
  T_DATA,
  T_DENY,
  T_OFFER,
  T_REQUEST,
  T_VERIFY,
  TRIP_ID_BYTES,
  areaCell,
  buildAcceptPlain,
  buildOfferPlain,
  buildDeny,
  buildRequest,
  cellsAreNear,
  denyIsValid,
  parseAcceptPlain,
  parseOfferPlain,
  parseRequest,
  readDeny,
  sealAad,
} from './codec';
import { newIdentity, openSealed, seal } from './crypto';
import { Reader, Writer } from './bytes';
import { TripSession } from './session';
import { e2eChallenge, rejectName, warningKind } from '../release/admission';
import { METHOD, methodMask, methodsFromMask } from '../core';
import { DEFAULT_DISCLOSURE, attestationHolds, buildBundle, disclose } from '../identity';

export class ViajecitoNode {
  /**
   * @param {Object} o
   * @param {{seed:Uint8Array,pub:Uint8Array}} o.identity  long-term key (create once, keep in secure storage)
   * @param {object} o.carrier  see network.js (normally a MeshRouter)
   * @param {{credential:object, attestation:object}} o.kyc  REQUIRED: this user's verified identity and their own signed statement (see src/identity). Stays on this device
   * @param {import('../identity').KycPolicy} [o.kycPolicy]  what a COUNTERPART must reveal (the default is enough)
   * @param {import('../release/admission').Admission} [o.admission]  REQUIRED (taken from the router if omitted)
   * @param {(n:number)=>Uint8Array} o.random
   * @param {()=>number} [o.nowSec]
   */
  constructor({
    identity,
    carrier,
    random,
    admission,
    kyc,
    kycPolicy,
    nowSec = () => Math.floor(Date.now() / 1000),
  }) {
    Object.assign(this, { identity, carrier, random, nowSec });
    // No unadmitted mode exists: a node without build admission cannot be constructed.
    this.admission = admission ?? carrier.admission;
    if (!this.admission) throw new Error('ViajecitoNode requires build admission');
    this.guard = this.admission.guard;
    // Everybody is verified from the start: a node without a verified identity cannot be constructed.
    if (!kyc?.credential || !kyc?.attestation) {
      throw new Error('ViajecitoNode requires a verified identity (KYC)');
    }
    this.kyc = kyc;
    this.kycPolicy = kycPolicy ?? {};
    this.kycDisclosure = DEFAULT_DISCLOSURE; // name, adult-from date, photo. Never the document number unless the user opts in
    // The driver's own risk policy: the payment methods taken and how much of the fare is asked in advance (0 = nothing).
    this.driverPolicy = { acceptedMethods: [1, 2, 3], prepayPct: 0 };
    this.onRejected = () => {}; // WE refused a counterpart's build: fn({ tripIdHex, role, reason })
    this.onBuildWarning = () => {}; // OUR build was refused by someone: fn({ kind, reason, scope, tripIdHex })
    this.myRequests = new Map(); // tripId hex -> { eph, createdAt, requestBytes, cell }
    this.heardRequests = new Map(); // tripId hex -> { req, requestBytes, from }
    this.pendingOffers = new Map(); // tripId hex -> { driverEph, req, requestBytes, offerPlain, from, creds }
    this.sessions = new Map(); // tripId hex -> TripSession
    this.sessionPeer = new Map(); // tripId hex -> carrier addr
    this.onRideRequest = () => {}; // driver: someone nearby wants a ride
    this.onOffer = () => {}; // rider: a driver made an offer
    this.onSession = () => {}; // both: a 2-party session is live

    // Public data (relay announcements) lives in the router's replicated store when running on a mesh.
    this.store = carrier.store ?? new PublicStore(nowSec);
    carrier.setLocalCheck?.(
      (id) => this.myRequests.has(id) || this.pendingOffers.has(id) || this.sessions.has(id),
    );
    carrier.onMessage((bytes, from) => this.handle(bytes, from));
    carrier.onRejected?.(({ reason }) => this._warn(reason, 'neighbor')); // a neighbour refused our build
    carrier.onPeerGone((addr) => {
      for (const [id, peer] of this.sessionPeer)
        if (peer === addr) this.sessions.get(id)?.linkClosed();
    });
  }

  // ---- rider ------------------------------------------------------------------------------------

  /**
   * Broadcasts a request. Reveals only a throw-away key, the time, a ~5 km cell and the trip's shape:
   * vehicle type, rounded kilometres and the price the rider offers (all optional).
   */
  requestRide({ lat, lng, vehicle = 1, km = 0, offerPesos = 0 }) {
    this._requireAllowed();
    const eph = newIdentity(this.random);
    const createdAt = this.nowSec();
    const cell = areaCell(lat, lng);
    const requestBytes = buildRequest(eph, cell, createdAt, {
      vehicle,
      km,
      offerHundreds: Math.round(offerPesos / 100),
    });
    const tripId = parseRequest(requestBytes).tripId;
    this.myRequests.set(toHex(tripId), { eph, createdAt, requestBytes, offers: new Map() });
    this.carrier.broadcast(requestBytes);
    return toHex(tripId);
  }

  cancelRequest(tripIdHex) {
    this.myRequests.delete(tripIdHex);
  }

  /**
   * Accept an offer previously delivered to `onOffer`. Only now does the driver learn who you are
   * (a key, never a name) and the exact pickup/drop-off. Both builds were verified long before this.
   */
  accept(offer, { pickup, dropoff }) {
    this._requireAllowed();
    const mine = this.myRequests.get(offer.tripIdHex);
    if (!mine) throw new Error('unknown or expired request');
    const { tripId, driverEphPub } = offer;
    const riderEphPub = mine.eph.pub;
    const plain = buildAcceptPlain({
      tripId,
      riderEphPub,
      driverEphPub,
      rider: this.identity,
      pickup,
      dropoff,
      proof: offer.riderProof,
    });
    const sealed = seal(driverEphPub, plain, sealAad(T_ACCEPT, tripId), this.random);
    // The 4-byte tag (prefix of the driver's trip key, already visible in the OFFER) lets relays pick the path.
    this.carrier.send(
      offer.from,
      new Writer()
        .u8(T_ACCEPT)
        .raw(tripId)
        .raw(driverEphPub.slice(0, 4))
        .blob(sealed.blob)
        .finish(),
    );
    this.myRequests.delete(offer.tripIdHex); // one request becomes one trip
    return this._startSession({
      role: 'rider',
      tripId,
      mySessionSeed: mine.eph.seed,
      peerSessionPub: driverEphPub,
      peerLongPub: offer.driverPub,
      handshake: {
        request: mine.requestBytes,
        driverEphPub,
        offerPlain: offer.offerPlain,
        acceptPlain: plain,
        driverProof: offer.driverProof,
        riderProof: offer.riderProof,
      },
      creds: offer.creds,
      createdAt: mine.createdAt,
      peerAddr: offer.from,
    });
  }

  // ---- driver -----------------------------------------------------------------------------------

  /**
   * Answer a request delivered to `onRideRequest`. Only the driver's BUILD proof goes out now; the credentials
   * follow once the rider has proven an official build too.
   * @param {Object} heard  the object given to onRideRequest
   * @param {import('./codec').Credentials} creds
   * @param {{pricePesos?:number}} [o]  the price asked; by default the rider's own offer
   */
  offer(heard, creds, { pricePesos } = {}) {
    this._requireAllowed();
    const { req, requestBytes, from } = heard;
    const driverEph = newIdentity(this.random);
    const proofD = this.admission.prove(
      e2eChallenge('offer', req.tripId, req.riderEphPub, driverEph.pub),
    );
    // With no explicit price the driver takes the rider's offer; it is signed in the CREDS message either way.
    const priceHundreds = pricePesos == null ? req.offerHundreds : Math.round(pricePesos / 100);
    const sealed = seal(
      req.riderEphPub,
      proofD,
      sealAad(T_OFFER, req.tripId),
      this.random,
      driverEph.seed,
    );
    this.carrier.send(from, new Writer().u8(T_OFFER).raw(req.tripId).blob(sealed.blob).finish());
    this.pendingOffers.set(toHex(req.tripId), {
      stage: 'OFFERED',
      driverEph,
      req,
      requestBytes,
      from,
      creds,
      proofD,
      priceHundreds,
    });
  }

  // ---- inbound ----------------------------------------------------------------------------------

  /** Malformed or unexpected input is dropped silently: a node never crashes or answers noise. */
  handle(bytes, from) {
    if (!this.guard.allowed()) return; // a blocked build does nothing
    try {
      switch (bytes[0]) {
        case T_REQUEST:
          return this._onRequest(bytes, from);
        case T_OFFER:
          return this._onOffer(bytes, from);
        case T_VERIFY:
          return this._onVerify(bytes, from);
        case T_CREDS:
          return this._onCreds(bytes, from);
        case T_ACCEPT:
          return this._onAccept(bytes, from);
        case T_DENY:
          return this._onDeny(bytes, from);
        case T_DATA: {
          const id = toHex(bytes.slice(1, 1 + TRIP_ID_BYTES));
          return this.sessions.get(id)?.receive(bytes);
        }
        default:
      }
    } catch {
      /* drop */
    }
  }

  _onRequest(bytes, from) {
    const req = parseRequest(bytes);
    if (!req) return;
    const age = this.nowSec() - req.createdAt;
    if (age > REQUEST_TTL_SECONDS || age < -30) return; // stale or from the future
    if (this.myRequests.has(toHex(req.tripId))) return;
    const heard = { req, requestBytes: bytes, from, tripIdHex: toHex(req.tripId), cell: req.cell };
    this.heardRequests.set(heard.tripIdHex, heard);
    this.onRideRequest(heard);
  }

  _onOffer(bytes, from) {
    const r = new Reader(bytes);
    r.u8();
    const tripId = r.raw(TRIP_ID_BYTES);
    const sealedBlob = r.blob(65536);
    r.end();
    const idHex = toHex(tripId);
    const mine = this.myRequests.get(idHex);
    if (!mine) return;
    const { ephPub: driverEphPub, plaintext: proofD } = openSealed(
      mine.eph,
      sealedBlob,
      sealAad(T_OFFER, tripId),
    );
    const tag = driverEphPub.slice(0, 4);
    // 1) Verify the DRIVER's build before telling it anything at all.
    const chk = this.admission.check(
      proofD,
      e2eChallenge('offer', tripId, mine.eph.pub, driverEphPub),
    );
    if (!chk.ok) {
      this.carrier.send(from, buildDeny(mine.eph, tripId, tag, chk.code)); // automatic refusal
      this.onRejected({ tripIdHex: idHex, role: 'driver', reason: chk.reason });
      return;
    }
    // 2) Build is official: answer with OUR build proof (still nothing personal).
    const proofR = this.admission.prove(e2eChallenge('verify', tripId, mine.eph.pub, driverEphPub));
    mine.offers.set(toHex(tag), { driverEphPub, proofD, proofR, from });
    const sealed = seal(driverEphPub, proofR, sealAad(T_VERIFY, tripId), this.random);
    this.carrier.send(
      from,
      new Writer().u8(T_VERIFY).raw(tripId).raw(tag).blob(sealed.blob).finish(),
    );
  }

  _onVerify(bytes, from) {
    const r = new Reader(bytes);
    r.u8();
    const tripId = r.raw(TRIP_ID_BYTES);
    const tag = r.raw(4);
    const sealedBlob = r.blob(65536);
    r.end();
    const idHex = toHex(tripId);
    const pend = this.pendingOffers.get(idHex);
    if (!pend || pend.stage !== 'OFFERED' || pend.from !== from) return;
    if (!equalBytes(tag, pend.driverEph.pub.slice(0, 4))) return;
    const { plaintext: proofR } = openSealed(pend.driverEph, sealedBlob, sealAad(T_VERIFY, tripId));
    // Verify the RIDER's build. If it fails nothing personal has been sent and nothing ever will be.
    const chk = this.admission.check(
      proofR,
      e2eChallenge('verify', tripId, pend.req.riderEphPub, pend.driverEph.pub),
    );
    if (!chk.ok) {
      this.pendingOffers.delete(idHex);
      this.carrier.send(from, buildDeny(pend.driverEph, tripId, tag, chk.code)); // automatic refusal
      this.onRejected({ tripIdHex: idHex, role: 'rider', reason: chk.reason });
      return;
    }
    const credsPlain = buildOfferPlain({
      tripId,
      riderEphPub: pend.req.riderEphPub,
      driverEphPub: pend.driverEph.pub,
      driver: this.identity,
      creds: pend.creds,
      proof: pend.proofD,
      methods: methodMask(this.driverPolicy.acceptedMethods ?? Object.values(METHOD)),
      priceHundreds: pend.priceHundreds,
    });
    const sealed = seal(pend.req.riderEphPub, credsPlain, sealAad(T_CREDS, tripId), this.random);
    this.carrier.send(
      from,
      new Writer().u8(T_CREDS).raw(tripId).raw(tag).blob(sealed.blob).finish(),
    );
    Object.assign(pend, { stage: 'CREDS_SENT', proofR, offerPlain: credsPlain });
  }

  _onCreds(bytes, from) {
    const r = new Reader(bytes);
    r.u8();
    const tripId = r.raw(TRIP_ID_BYTES);
    const tag = r.raw(4);
    const sealedBlob = r.blob(65536);
    r.end();
    const idHex = toHex(tripId);
    const mine = this.myRequests.get(idHex);
    const entry = mine?.offers.get(toHex(tag));
    if (!entry) return;
    const { plaintext } = openSealed(mine.eph, sealedBlob, sealAad(T_CREDS, tripId));
    const parsed = parseOfferPlain(plaintext, {
      tripId,
      riderEphPub: mine.eph.pub,
      driverEphPub: entry.driverEphPub,
      proof: entry.proofD,
    });
    if (!parsed) return;
    const creds = {
      driverId: toHex(parsed.driverPub),
      fullName: parsed.creds.name,
      plate: parsed.creds.plate,
      licenseClass: parsed.creds.licenseClass,
      vehicleType: parsed.creds.vehicleType,
      make: parsed.creds.make,
      model: parsed.creds.model,
      licenseExpires: parsed.creds.licenseExpires,
      vtvExpires: parsed.creds.vtvExpires,
      insuranceExpires: parsed.creds.insuranceExpires,
    };
    this.onOffer({
      pricePesos: parsed.priceHundreds * 100, // what the driver asks; signed by its key
      acceptedMethods: methodsFromMask(parsed.methods), // pay in what you hold: no conversion, nobody in the middle
      tripIdHex: idHex,
      tripId,
      from: entry.from,
      driverEphPub: entry.driverEphPub,
      driverPub: parsed.driverPub,
      offerPlain: plaintext,
      driverProof: entry.proofD,
      riderProof: entry.proofR,
      creds,
    });
  }

  _onAccept(bytes, from) {
    const r = new Reader(bytes);
    r.u8();
    const tripId = r.raw(TRIP_ID_BYTES);
    const tag = r.raw(4);
    const sealedBlob = r.blob(65536);
    r.end();
    const idHex = toHex(tripId);
    const pend = this.pendingOffers.get(idHex);
    if (!pend || pend.stage !== 'CREDS_SENT' || pend.from !== from) return;
    if (!equalBytes(tag, pend.driverEph.pub.slice(0, 4))) return;
    const { plaintext } = openSealed(pend.driverEph, sealedBlob, sealAad(T_ACCEPT, tripId));
    const acc = parseAcceptPlain(plaintext, {
      tripId,
      riderEphPub: pend.req.riderEphPub,
      driverEphPub: pend.driverEph.pub,
      proof: pend.proofR,
    });
    if (!acc) return;
    this.pendingOffers.delete(idHex);
    const session = this._startSession({
      role: 'driver',
      tripId,
      mySessionSeed: pend.driverEph.seed,
      peerSessionPub: pend.req.riderEphPub,
      peerLongPub: acc.riderPub,
      handshake: {
        request: pend.requestBytes,
        driverEphPub: pend.driverEph.pub,
        offerPlain: pend.offerPlain,
        acceptPlain: plaintext,
        driverProof: pend.proofD,
        riderProof: pend.proofR,
      },
      creds: pend.creds,
      createdAt: pend.req.createdAt,
      peerAddr: from,
      driverPolicy: this.driverPolicy,
    });
    session.trip = { pickup: acc.pickup, dropoff: acc.dropoff, riderPub: acc.riderPub };
  }

  /**
   * The other side refused OUR build for this trip. The refusal is signed with their trip key, so a stranger
   * cannot forge it. We drop the pending trip and warn the user.
   */
  _onDeny(bytes) {
    const d = readDeny(bytes);
    if (!d) return;
    const idHex = toHex(d.tripId);
    const reason = rejectName(d.reason);
    const pend = this.pendingOffers.get(idHex); // we are the driver, the rider refused us
    if (pend && equalBytes(d.tag, pend.driverEph.pub.slice(0, 4))) {
      if (!denyIsValid(d, pend.req.riderEphPub)) return;
      this.pendingOffers.delete(idHex);
      return this._warn(reason, 'peer', idHex);
    }
    const mine = this.myRequests.get(idHex); // we are the rider, a driver refused us
    const entry = mine?.offers.get(toHex(d.tag));
    if (entry && denyIsValid(d, entry.driverEphPub)) {
      mine.offers.delete(toHex(d.tag));
      this._warn(reason, 'peer', idHex);
    }
  }

  _warn(reason, scope, tripIdHex) {
    const kind = warningKind(reason);
    if (kind !== 'NONE') this.onBuildWarning({ kind, reason, scope, tripIdHex });
  }

  _startSession({ peerAddr, ...p }) {
    const idHex = toHex(p.tripId);
    const link = { send: (b) => this.carrier.send(peerAddr, b) };
    const session = new TripSession({
      ...p,
      me: this.identity,
      link,
      random: this.random,
      nowSec: this.nowSec,
      kycBundle: buildBundle(
        disclose(this.kyc.credential, this.kycDisclosure),
        this._currentAttestation(),
      ),
      kycPolicy: this.kycPolicy,
    });
    this.sessions.set(idHex, session);
    this.sessionPeer.set(idHex, peerAddr);
    this.onSession(session);
    session.shareIdentity(); // both sides, immediately: each must know who the other is before anybody drives
    return session;
  }

  /** Call periodically (e.g. every 5 s): detects dead peers and sends keep-alives. */
  tick() {
    for (const s of this.sessions.values()) s.tick();
  }

  _requireAllowed() {
    const st = this.guard.status();
    if (st.state !== 'OK') throw new Error(`BUILD_NOT_ADMITTED:${st.state}`);
    if (!this._currentAttestation()) throw new Error('KYC_REQUIRED');
  }

  /** The user's own signed statement, if it holds for THIS key and root and has not expired; otherwise null (they must verify again). */
  _currentAttestation() {
    const todayDays = Math.floor(this.nowSec() / 86_400) - 18_262;
    const a = this.kyc.attestation;
    return attestationHolds(a, this.identity.pub, this.kyc.credential.root, todayDays) ? a : null;
  }

  /** Drivers: is this request in/next to the area I'm working? */
  static nearby(heard, lat, lng) {
    return cellsAreNear(heard.cell, areaCell(lat, lng));
  }
}
