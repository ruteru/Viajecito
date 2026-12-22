/**
 * The bridge between the protocol (a node and its trip sessions) and what a person sees. It owns no rules of its own: it asks the
 * core what is allowed, passes the user's settings in, and turns the session's state into PHASES a screen can render, the way every
 * ride-hailing app has a "searching / driver found / on the way / in trip / finished" flow.
 *
 * Passenger phases: IDLE, SEARCHING, OFFERS, WAITING_FARE, REVIEW_FARE, PICKUP, STARTING, ACTIVE, FINISHED, CANCELLED
 * Driver phases:    OFFLINE, ONLINE, REQUEST, OFFERED, PROPOSE_FARE, WAITING_RIDER, PICKUP, ACTIVE, FINISHED, CANCELLED
 */
import {
  DEFAULT_MONITOR,
  buildShareMessage,
  buildSosMessage,
  evaluateTrip,
  METHOD,
  TIMING,
} from '../core';
import { REQUEST_TTL_SECONDS } from '../p2p/codec';
import { driverStatus } from './driverStatus';
import { REPORT_KIND, buildReport } from '../reports';
import { isoToDays } from '../p2p/codec';
import {
  VEHICLE,
  checkOffer,
  estimateForKm,
  estimatePrice,
  judgeOffer,
  offerRange,
  vehicleOf,
} from '../pricing';
import { Navigator, thin } from '../routing';

const CHECK_IN_EVERY_MS = 5 * 60_000;
const CHECK_IN_GRACE_MS = 60_000;
const LOCATION_EVERY_MS = 5_000;
const END_STATES = ['ENDED', 'ABORTED', 'PEER_LOST'];

const initial = {
  role: null,
  phase: 'IDLE',
  offers: [],
  requests: [],
  trip: null,
  alerts: [],
  checkInDue: false,
  notice: null,
};

/** Pure: which phase is this session in, for this role? */
export function derivePhase(role, session, wasActive = true) {
  if (!session) return null;
  // Ending before the trip ever started is a cancellation, not a finished trip.
  if (!wasActive && (session.state === 'ENDED' || session.state === 'ENDING')) return 'CANCELLED';
  if (END_STATES.includes(session.state))
    return session.state === 'ENDED' ? 'FINISHED' : 'CANCELLED';
  const fare = session.pay.fare;
  if (session.state === 'ACTIVE' || session.state === 'ENDING') return 'ACTIVE';
  if (session.state === 'STARTING') return 'STARTING';
  if (!fare) return role === 'rider' ? 'WAITING_FARE' : 'PROPOSE_FARE';
  if (!fare.accepted) return role === 'rider' ? 'REVIEW_FARE' : 'WAITING_RIDER';
  return 'PICKUP';
}

export class TripController {
  /**
   * @param {{node:object, storage:object, settings:()=>object, driverProfile?:{creds:object, validUntil:number}, nowMs?:()=>number}} o
   * `settings` is a function so the controller always reads the CURRENT values the user configured.
   */
  constructor({
    node,
    storage,
    settings,
    driverProfile = null,
    nowMs = () => Date.now(),
    flags = null,
    onReport = null,
    pricing = null,
    routing = null,
    position = null,
  }) {
    // `flags`: a FlagStore (src/reports), the warnings the network published about identity keys. `onReport`: where a signed report goes.
    // `pricing`: { fuelAt({lat,lng,vehicle}) -> the local fuel price or null, marketFor({lat,lng,vehicle}) -> {ratio,n} or null } (src/pricing).
    Object.assign(this, {
      node,
      storage,
      settings,
      driverProfile,
      nowMs,
      flags,
      onReport,
      pricing,
      routing,
    });
    // `routing`: a routing service (src/routing/service.js): road routes from a pack on the phone, or nothing when there is no pack for the area.
    this.navigator = null; // the driver's turn by turn, to the pickup and then to the drop-off
    this.navKey = null;
    this.navState = null;
    this.navError = null;
    this.navRerouteAt = 0;
    this.tripRoute = null; // the road route the rider expects, for the deviation check
    this.routeFailedAt = new Map();
    this.routeVersion = 0; // goes up whenever a route arrives, so a screen that showed the price by the straight line asks again
    this.riderNav = null; // the rider's progress along the trip, for the arrival time
    this.riderEta = null;
    this.ride = null; // the rider's current request: vehicle, km, base index price, the offer
    this.priceByTrip = new Map(); // trip id hex -> the price both sides agreed to when the offer was chosen
    this.s = { ...initial };
    this.listeners = new Set();
    this.session = null;
    this.offersRaw = [];
    this.requestsRaw = [];
    this.requestedAt = 0;
    this.online = false;
    this.samples = [];
    this.lastSentAt = 0;
    this.lastCheckIn = nowMs();
    this.checkInDeadline = null;
    this.checkInMissed = false;
    this.position = position; // where the phone is when the app starts; trips keep it current
    this.finished = false;
    this.wasActive = false;
    this.alerts = [];
  }

  // ---- observable state ---------------------------------------------------------------------------------------------
  subscribe(fn) {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }
  getState() {
    return this.s;
  }
  refresh(extra = {}) {
    this.s = { ...this.s, ...this._compute(), ...extra };
    this.listeners.forEach((fn) => fn(this.s));
  }

  _compute() {
    const role = this.role;
    const session = this.session;
    const trip = session ? this._tripView() : null;
    let phase;
    if (session?.state === 'ACTIVE') this.wasActive = true;
    if (session) phase = derivePhase(role, session, this.wasActive);
    else if (role === 'rider')
      phase = this.offersRaw.length ? 'OFFERS' : this.requestedAt ? 'SEARCHING' : 'IDLE';
    else if (role === 'driver')
      phase = !this.online
        ? 'OFFLINE'
        : this.offered
          ? 'OFFERED'
          : this.requestsRaw.length
            ? 'REQUEST'
            : 'ONLINE';
    else phase = 'IDLE';
    return {
      role,
      phase,
      trip,
      offers: this.offersRaw.map((o) => this._offerView(o)),
      requests: this.requestsRaw.map((r) => this._requestView(r)),
      ride: this.ride,
      routeVersion: this.routeVersion,
      routePoints: this._routePoints(),
      eta: this.role === 'rider' && this.session ? this.riderEta : null,
      nav: this.role === 'driver' && this.session ? this._navView() : null,
      alerts: [...this.alerts],
      checkInDue: this.checkInDeadline !== null,
    };
  }

  _offerView(o) {
    return {
      id: o.tripIdHex,
      name: o.creds.fullName,
      plate: o.creds.plate,
      licenseClass: o.creds.licenseClass,
      vehicleType: o.creds.vehicleType,
      make: o.creds.make,
      model: o.creds.model,
      acceptedMethods: o.acceptedMethods,
      pricePesos: o.pricePesos ?? 0, // what this driver asks, signed by its key
      priceVsIndex:
        o.pricePesos && this.ride?.base ? judgeOffer(o.pricePesos, this.ride.base) : null,
      priceVsOffer: o.pricePesos && this.ride?.offerPesos ? o.pricePesos - this.ride.offerPesos : 0,
      // warnings the network published about this driver's identity key (reports of impersonation of the person or the vehicle)
      alerts: this._alertsFor(o.creds.driverId),
    };
  }

  /** Days since 2020-01-01, the unit the network's notices use. */
  _today() {
    return isoToDays(new Date(this.nowMs()).toISOString().slice(0, 10));
  }
  _alertsFor(keyHex) {
    return keyHex && this.flags ? this.flags.alertsFor(keyHex, this._today()) : [];
  }

  /** What a driver sees of a request: the place is only a ~5 km cell, plus the vehicle, the distance and the offer, set against the index. */
  _requestView(r) {
    const { vehicle, km, offerHundreds } = r.req;
    const offerPesos = offerHundreds * 100;
    const est = this._indexForKm(vehicle, km);
    return {
      id: r.tripIdHex,
      cell: r.cell,
      vehicle,
      km,
      offerPesos,
      indexPesos: est?.price ?? null,
      judge: est && offerPesos ? judgeOffer(offerPesos, est.price) : null,
      range: est ? offerRange(est) : null,
    };
  }

  /** The index for a distance, around where this phone is. null when there is no fuel data yet, then no limit can be checked. */
  _indexForKm(vehicle, km) {
    const at = this.position;
    const fuel = at && this.pricing?.fuelAt({ ...at, vehicle });
    if (!fuel) return null;
    try {
      return estimateForKm({
        vehicle,
        km,
        fuel,
        market: this.pricing.marketFor?.({ ...at, vehicle }) ?? null,
      });
    } catch {
      return null;
    }
  }

  /**
   * The index price and the range an offer may take, for the screen that sets the price. Needs the pickup and drop-off and the fuel data around
   * the pickup. @returns {{ok:true, estimate:object, range:object}|{ok:false, error:string}}
   */
  quote({ pickup, dropoff, vehicle = VEHICLE.CAR }) {
    const fuel = this.pricing?.fuelAt({ ...pickup, vehicle });
    if (!fuel) return { ok: false, error: 'NO_FUEL_DATA' };
    try {
      const market = this.pricing.marketFor?.({ ...pickup, vehicle }) ?? null;
      // the real road distance when a road pack covers the trip, the straight line times a winding factor when not
      const road = this._roadRoute(pickup, dropoff, vehicle);
      const base = road
        ? estimateForKm({ vehicle, km: road.distanceM / 1000, fuel, market })
        : estimatePrice({ vehicle, pickup, dropoff, fuel, market });
      const estimate = {
        ...base,
        distanceSource: road ? 'ROAD' : 'LINE',
        durationMin: road ? Math.max(1, Math.round(road.durationS / 60)) : null,
        routePending: !road && !!this.routing?.pending({ from: pickup, to: dropoff }),
      };
      return {
        ok: true,
        estimate,
        range: offerRange(estimate),
        routePoints: road ? thin(road.points) : null, // for the map
      };
    } catch (e) {
      return { ok: false, error: String(e.message ?? e) };
    }
  }

  /**
   * A road route between two places: from the pack on the phone or from what a server already answered. null when there is none YET: then the
   * question is sent in the background (once a minute at most per trip) and the screens are refreshed when the answer arrives.
   */
  _roadRoute(from, to, vehicle) {
    if (!this.routing) return null;
    const hit = this.routing.routeNow({ from, to, vehicle });
    if (hit?.ok) return hit;
    this._askRoute(from, to, vehicle);
    return null;
  }

  _askRoute(from, to, vehicle) {
    if (!this.routing.available(from.lat, from.lng) || this.routing.pending({ from, to })) return;
    const key = `${from.lat.toFixed(5)},${from.lng.toFixed(5)}>${to.lat.toFixed(5)},${to.lng.toFixed(5)}`;
    if (this.nowMs() - (this.routeFailedAt.get(key) ?? -Infinity) < 60_000) return; // it failed a moment ago: do not ask on every redraw
    this.routing.plan({ from, to, vehicle }).then((r) => {
      if (!r.ok) this.routeFailedAt.set(key, this.nowMs());
      this.routeVersion++;
      this.refresh();
    });
  }

  // ---- turn by turn (driver) ----------------------------------------------------------------------------------------
  /** Where the driver must go now: the rider's exact pickup until the trip starts, then the drop-off. */
  _navTarget() {
    const t = this.session?.trip;
    if (!t || this.role !== 'driver') return null;
    const st = this.session.state;
    if (st === 'ACTIVE') return { key: 'DROPOFF', to: t.dropoff };
    if (st === 'ENDED' || st === 'ENDING' || st === 'ABORTED' || st === 'PEER_LOST') return null;
    return this.session.pay.fare?.accepted ? { key: 'PICKUP', to: t.pickup } : null;
  }

  _navigate(lat, lng) {
    const target = this._navTarget();
    if (!target || !this.routing?.available(lat, lng)) {
      this.navigator = null;
      this.navKey = null;
      this.navState = null;
      this.navError = target && this.routing ? 'NO_PACK' : null;
      return;
    }
    const vehicle = this.driverProfile ? vehicleOf(this.driverProfile.creds) : VEHICLE.CAR;
    const start = (r) => {
      this.navigator = r.ok ? new Navigator(r) : null;
      this.navError = r.ok ? null : r.error;
      this.navKey = target.key;
      this.navRerouteAt = this.nowMs();
    };
    const plan = () => {
      const q = { from: { lat, lng }, to: target.to, vehicle };
      const now = this.routing.routeNow(q);
      if (now?.ok) return start(now); // the pack on the phone answers at once
      if (this.navPlanning) return undefined;
      this.navPlanning = true;
      this.navKey = target.key;
      this.routing.plan(q).then((r) => {
        this.navPlanning = false;
        start(r);
        this.routeVersion++;
        this.refresh();
      });
      return undefined;
    };
    if (!this.navigator || this.navKey !== target.key) {
      if (this.navKey !== target.key) this.navigator = null;
      plan();
    }
    if (!this.navigator) return;
    let st = this.navigator.update({ lat, lng });
    if (st.status === 'OFF_ROUTE' && this.nowMs() - this.navRerouteAt > 10_000) {
      plan(); // left the route: ask again from where the vehicle is
      if (this.navigator) st = this.navigator.update({ lat, lng });
    }
    this.navState = st;
  }

  /** The line the map draws now: the driver's route to the next stop, or the rider's trip. */
  _routePoints() {
    if (!this.session) return null;
    const src = this.role === 'driver' ? this.navigator?.route.points : this.tripRoute;
    if (!src) return null;
    // thinning is not free and the state is rebuilt at every GPS fix: do it once per route
    if (this.thinned?.src !== src)
      this.thinned = {
        src,
        out: thin(this.role === 'driver' ? src : src.map((p) => [p.lat, p.lng])),
      };
    return this.thinned.out;
  }

  _navView() {
    if (this.navError && !this.navigator) return { error: this.navError };
    if (this.navPlanning && !this.navigator) return { planning: true, target: this.navKey };
    if (!this.navigator || !this.navState) return null;
    const { status, remainingM, remainingS, step, next, distanceToNextM } = this.navState;
    return { target: this.navKey, status, remainingM, remainingS, step, next, distanceToNextM };
  }

  _tripView() {
    const s = this.session;
    const f = s.pay.fare;
    const rider = this.role === 'rider';
    return {
      state: s.state,
      counterpart: s.peerIdentity
        ? { name: s.peerIdentity.fullName, photo: s.peerIdentity.photo, adult: s.identityAdult }
        : null,
      identityVerified: s.identityVerified,
      // warnings about the person on the other side (their identity key), known once the identities were exchanged
      peerAlerts: this._alertsFor(
        s.peerLongPub
          ? Array.from(s.peerLongPub, (b) => b.toString(16).padStart(2, '0')).join('')
          : null,
      ),
      nameMatches: rider ? s.driverNameMatches : true,
      vehicle: rider
        ? {
            plate: s.creds.plate,
            name: s.creds.fullName,
            licenseClass: s.creds.licenseClass,
            vehicleType: s.creds.vehicleType,
            make: s.creds.make,
            model: s.creds.model,
          }
        : null,
      fare: f
        ? {
            amountPesos: f.amountPesos,
            method: f.method,
            timing: f.timing,
            depositPesos: f.depositPesos ?? 0,
            accepted: f.accepted,
          }
        : null,
      settlement: s.settlement,
      pin: rider ? s.pin : null,
      payTo: s.peerPayTo,
      needsPrepay: rider ? null : s.needsPrepay(),
      incident: s.incident,
      tripId: Array.from(s.tripId, (b) => b.toString(16).padStart(2, '0')).join(''),
      agreedPrice: this.priceByTrip.get(hexOf(s.tripId)) || null, // the price chosen with the offer; the fare must not go above it
    };
  }

  _alert(a) {
    this.alerts = [...this.alerts.slice(-19), { ...a, at: this.nowMs() }];
    this.refresh();
  }

  _attach(session) {
    this.session = session;
    this.finished = false;
    this.wasActive = false;
    this.lastCheckIn = this.nowMs();
    session.onEvent = (e) => this._onEvent(e);
    this.refresh();
  }

  _onEvent(e) {
    const interesting = [
      'ALERT',
      'ERROR',
      'START_REFUSED',
      'GATE_BLOCKED',
      'UNSETTLED',
      'IDENTITY_REJECTED',
      'ESCROW_MISMATCH',
    ];
    if (interesting.includes(e.type))
      this.alerts = [
        ...this.alerts.slice(-19),
        { type: e.type, detail: e.failures ?? e.reason ?? e.alert?.kind, at: this.nowMs() },
      ];
    if (e.type === 'STATE' && END_STATES.includes(e.state)) this._finish();
    this.refresh();
  }

  async _finish() {
    if (this.finished || !this.session) return;
    this.finished = true;
    const v = this._tripView();
    await this.storage.addTrip({
      id: v.tripId,
      at: Math.floor(this.nowMs() / 1000),
      role: this.role,
      counterpart: v.counterpart?.name ?? '',
      amountPesos: v.fare?.amountPesos ?? 0,
      method: v.fare?.method ?? 0,
      settlement: v.settlement,
      state: v.state,
      cancelled: !this.wasActive, // ended before the trip started
      incident: v.incident,
    });
  }

  /** Leave a finished or cancelled trip and go back to the start (or back online, for a driver). */
  reset() {
    this.session = null;
    this.offersRaw = [];
    this.requestsRaw = [];
    this.requestedAt = 0;
    this.offered = false;
    this.samples = [];
    this.alerts = [];
    this.checkInDeadline = null;
    this.checkInMissed = false;
    this.finished = false;
    this.wasActive = false;
    this.ride = null;
    this.navigator = null;
    this.navKey = null;
    this.navState = null;
    this.tripRoute = null;
    this.riderNav = null;
    this.riderEta = null;
    this.refresh({ notice: null });
  }

  // ---- passenger ------------------------------------------------------------------------------------------------------
  /** Call again whenever the settings change. */
  applySettings() {
    if (this.role === 'driver') this._applyPolicy();
  }

  startRider() {
    this.role = 'rider';
    this.applySettings();
    this.node.onOffer = (o) => {
      if (!this.offersRaw.some((x) => x.tripIdHex === o.tripIdHex && toHexKey(x) === toHexKey(o)))
        this.offersRaw.push(o);
      this.refresh();
    };
    this.node.onSession = (s) => this._attach(s);
    this.node.onRejected = ({ reason }) => this._alert({ type: 'REFUSED_BY_US', detail: reason });
    this.node.onBuildWarning = (w) => this._alert({ type: 'BUILD_WARNING', detail: w.kind });
    this.refresh();
  }

  /** @returns {{ok:true}|{ok:false, error:string}} */
  requestRide({ pickup, dropoff, vehicle = VEHICLE.CAR, offerPesos }) {
    try {
      // With fuel data the offer is checked against the limits around the index; without it, the request carries no price and the driver sets the fare.
      const q = this.quote({ pickup, dropoff, vehicle });
      let offer = 0;
      let ride = { vehicle, km: 0, base: 0, offerPesos: 0 };
      if (q.ok) {
        const wanted = offerPesos ?? q.estimate.price;
        const chk = checkOffer(wanted, q.range);
        if (!chk.ok) return { ok: false, error: `OFFER_${chk.reason}`, range: q.range };
        offer = chk.price;
        ride = { vehicle, km: q.estimate.distanceKm, base: q.estimate.price, offerPesos: offer };
      } else if (offerPesos) {
        return { ok: false, error: 'NO_FUEL_DATA' };
      }
      this.pickup = pickup;
      this.dropoff = dropoff;
      this.offersRaw = [];
      this.ride = ride;
      this.node.requestRide({ ...pickup, vehicle, km: ride.km, offerPesos: offer });
      this.requestedAt = this.nowMs();
      this.refresh({ notice: null });
      return { ok: true };
    } catch (e) {
      return { ok: false, error: String(e.message ?? e) }; // KYC_REQUIRED, BUILD_NOT_ADMITTED:...
    }
  }

  cancelRequest() {
    this.requestedAt = 0;
    this.offersRaw = [];
    this.refresh();
  }

  chooseOffer(id, { acknowledge = false } = {}) {
    const o = this.offersRaw.find((x) => x.tripIdHex === id);
    if (!o) return { ok: false, error: 'GONE' };
    const view = this._offerView(o);
    // a flagged account is not forbidden, the person decides, but only after being told and saying so
    if (view.alerts.length && !acknowledge)
      return { ok: false, error: 'ALERT_ACK_REQUIRED', alerts: view.alerts };
    try {
      this.node.accept(o, { pickup: this.pickup, dropoff: this.dropoff }); // onSession attaches the session
      if (o.pricePesos) this.priceByTrip.set(o.tripIdHex, o.pricePesos);
      // the road route the trip is expected to follow: a long way off it makes the monitor ask the rider if they are OK
      const road = this._roadRoute(this.pickup, this.dropoff, this.ride?.vehicle ?? VEHICLE.CAR);
      this.tripRoute = road ? road.points.map(([lat, lng]) => ({ lat, lng })) : null;
      this.riderNav = road ? new Navigator(road) : null;
      this.riderEta = road ? { remainingM: road.distanceM, remainingS: road.durationS } : null;
      this.offersRaw = [];
      this.requestedAt = 0;
      return { ok: true };
    } catch (e) {
      return { ok: false, error: String(e.message ?? e) };
    }
  }

  acceptFare() {
    const f = this.session?.pay.fare;
    if (!f) return { ok: false, error: 'NO_FARE' };
    const riderAddr =
      f.method === METHOD.STABLECOIN
        ? this.settings().wallet.address?.toLowerCase().replace(/^0x/, '')
        : undefined;
    if (f.method === METHOD.STABLECOIN && !riderAddr) return { ok: false, error: 'NEEDS_WALLET' };
    // the fare may not exceed the price that came with the offer the rider chose: it is signed by the driver, so it cannot be denied later
    const agreed = this.priceByTrip.get(hexOf(this.session.tripId));
    if (agreed && f.amountPesos > agreed) return { ok: false, error: 'FARE_ABOVE_AGREED' };
    const ok = this.session.acceptFare({ riderAddr });
    this.refresh();
    return ok ? { ok: true } : { ok: false, error: 'REFUSED' };
  }

  /** The rider confirms: it is the right car (plate typed in), the PIN was read back by the driver, identities verified. */
  confirmBoarding({ plate }) {
    const s = this.session;
    if (!s) return { ok: false, failures: ['INVALID_INPUT'] };
    s.observePlate(plate);
    const gate = s.tryStart({
      observedPlate: plate,
      trustedContacts: this.settings().contacts,
    });
    this.refresh();
    return gate;
  }

  claimPayment() {
    const ok = this.session?.claimPayment({ reference: undefined });
    this.refresh();
    return { ok: !!ok };
  }

  // ---- driver ---------------------------------------------------------------------------------------------------------
  startDriver() {
    this.role = 'driver';
    this.applySettings();
    this.node.onRideRequest = (h) => {
      if (!this.online) return;
      // a motorbike driver does not hear car requests and the other way round: the licence class decides
      if (this.driverProfile && h.req.vehicle !== vehicleOf(this.driverProfile.creds)) return;
      if (!this.requestsRaw.some((r) => r.tripIdHex === h.tripIdHex))
        this.requestsRaw.push({ ...h, receivedAt: this.nowMs() });
      this.refresh();
    };
    this.node.onSession = (s) => this._attach(s);
    this.node.onBuildWarning = (w) => this._alert({ type: 'BUILD_WARNING', detail: w.kind });
    this.refresh();
  }

  /** Apply the driver's own settings as the node's risk policy. */
  _applyPolicy() {
    const st = this.settings();
    this.node.driverPolicy = { acceptedMethods: st.acceptedMethods, prepayPct: st.prepayPct };
  }

  goOnline() {
    if (!this.driverProfile) return { ok: false, error: 'NOT_A_DRIVER' };
    // an expired licence, VTV or insurance (or an expired verification) keeps the driver off duty, before any rider has to refuse the car
    const st = driverStatus(this.driverProfile, new Date(this.nowMs()).toISOString().slice(0, 10));
    if (!st.ready) return { ok: false, error: 'DOCS_EXPIRED', expired: st.expired };
    this._applyPolicy();
    this.online = true;
    this.refresh();
    return { ok: true };
  }
  goOffline() {
    this.online = false;
    this.requestsRaw = [];
    this.refresh();
  }

  /** @param {{pricePesos?:number}} [o] the driver's price; by default the rider's own offer. Inside the same limits the rider was held to. */
  offer(id, { pricePesos } = {}) {
    const h = this.requestsRaw.find((r) => r.tripIdHex === id);
    if (!h) return { ok: false, error: 'GONE' };
    try {
      const asked = h.req.offerHundreds * 100;
      const price = pricePesos ?? asked;
      if (!Number.isInteger(price) || price < 0 || price > 6_500_000)
        return { ok: false, error: 'OFFER_NOT_A_NUMBER' };
      if (price) {
        const est = this._indexForKm(h.req.vehicle, h.req.km);
        if (est) {
          const chk = checkOffer(price, offerRange(est));
          if (!chk.ok) return { ok: false, error: `OFFER_${chk.reason}`, range: offerRange(est) };
        }
      }
      this._applyPolicy();
      this.node.offer(h, this.driverProfile.creds, { pricePesos: price });
      if (price) this.priceByTrip.set(id, price);
      this.offered = true;
      this.requestsRaw = this.requestsRaw.filter((r) => r.tripIdHex !== id);
      this.refresh();
      return { ok: true };
    } catch (e) {
      return { ok: false, error: String(e.message ?? e) };
    }
  }

  /**
   * @param {{amountPesos:number, method:number, depositPesos?:number}} f
   * When THIS driver's own policy asks for part of the fare in advance, refuse to propose a fare that the start would reject anyway.
   */
  proposeFare({ amountPesos, method, depositPesos = 0 }) {
    const s = this.session;
    const st = this.settings();
    const agreed = this.priceByTrip.get(hexOf(s.tripId));
    if (agreed && amountPesos !== agreed) return { ok: false, error: 'FARE_DIFFERS_FROM_AGREED' };
    if (!st.acceptedMethods.includes(method)) return { ok: false, error: 'METHOD_NOT_ACCEPTED' };
    if (method === METHOD.STABLECOIN) return { ok: false, error: 'DEFI_NOT_AVAILABLE' }; // no wallet or deployment yet
    if (method === METHOD.TRANSFER && !st.payTo) return { ok: false, error: 'PAYTO_REQUIRED' };

    let timing = TIMING.ON_ARRIVAL;
    let deposit = depositPesos;
    if (s.needsPrepay()) {
      // The driver's own policy asks for part of the fare first.
      if (method !== METHOD.TRANSFER) return { ok: false, error: 'PREPAY_REQUIRED' }; // cash cannot be checked before the trip
      const needed = Math.ceil((amountPesos * st.prepayPct) / 100);
      if (needed >= amountPesos) {
        timing = TIMING.PREPAID;
        deposit = 0;
      } else {
        deposit = Math.max(deposit, needed);
      }
    }
    const ok = s.proposeFare({ amountPesos, method, timing, depositPesos: deposit });
    if (ok && method === METHOD.TRANSFER) s.sharePayTo(st.payTo);
    this.refresh();
    return ok
      ? { ok: true, applied: { timing, depositPesos: deposit } }
      : { ok: false, error: 'INVALID_FARE' };
  }

  submitPin(pin) {
    const ok = this.session?.submitPin(pin);
    this.refresh();
    return { ok: !!ok };
  }
  confirmPayment(amount) {
    const ok = this.session?.confirmPayment(amount);
    this.refresh();
    return { ok: !!ok };
  }
  reportMissingPayment() {
    const ok = this.session?.reportMissingPayment();
    this.refresh();
    return { ok: !!ok };
  }

  // ---- both -----------------------------------------------------------------------------------------------------------
  end() {
    const ok = this.session?.end();
    this.refresh();
    return { ok: !!ok };
  }

  shareText(riderName = '') {
    const s = this.session;
    if (!s) return '';
    const info = {
      riderName,
      driverName: s.creds.fullName,
      plate: s.creds.plate,
      position: this.position ?? undefined,
    };
    return buildShareMessage(info);
  }

  /**
   * The person who showed up was not the verified one, or the vehicle was not the one named: a signed report for the naming nodes. It names the
   * identity key seen in this trip. Delivery is up to `onReport` (the app queues it until the network can take it).
   */
  reportImpersonation(kind) {
    const s = this.session;
    if (!s || !Object.values(REPORT_KIND).includes(kind)) return { ok: false, error: 'NO_TRIP' };
    const report = buildReport({
      kind,
      targetKey: s.peerLongPub,
      tripId: s.tripId,
      day: this._today(),
      reporter: this.node.identity,
    });
    this.onReport?.(report);
    return { ok: true, report };
  }

  /** SOS inside a trip: tell the other phone and escalate. Calling 911 is the screen's job and never depends on this. */
  sos(riderName = '') {
    const s = this.session;
    if (!s) return { ok: false };
    const p = this.position ?? { lat: 0, lng: 0 };
    const ok = s.sos(p.lat, p.lng);
    this.refresh();
    return {
      ok: !!ok,
      smsText: buildSosMessage({
        riderName,
        driverName: s.creds.fullName,
        plate: s.creds.plate,
        position: this.position ?? undefined,
      }),
    };
  }

  onPosition(lat, lng) {
    this.position = { lat, lng };
    const now = this.nowMs();
    this.samples = [...this.samples.slice(-199), { at: now, position: { lat, lng } }];
    if (this.role === 'driver') {
      this._navigate(lat, lng);
      this.refresh();
    } else if (this.role === 'rider' && this.riderNav && this.session?.state === 'ACTIVE') {
      const st = this.riderNav.update({ lat, lng });
      this.riderEta = {
        remainingM: st.remainingM,
        remainingS: st.remainingS,
        arrived: st.status === 'ARRIVED',
      };
      this.refresh();
    }
    if (this.session?.state === 'ACTIVE' && now - this.lastSentAt >= LOCATION_EVERY_MS) {
      this.session.location(lat, lng);
      this.lastSentAt = now;
    }
  }

  answerCheckIn() {
    this.checkInDeadline = null;
    this.checkInMissed = false;
    this.lastCheckIn = this.nowMs();
    this.refresh();
  }

  /** Call every few seconds. Keeps the link alive, expires old requests, runs the trip monitor and the check-in timer. */
  tick() {
    const now = this.nowMs();
    this.node.tick();
    if (this.requestedAt && !this.session && now - this.requestedAt > REQUEST_TTL_SECONDS * 1000) {
      this.requestedAt = 0;
      this.offersRaw = [];
      this.s = { ...this.s, notice: 'NO_DRIVERS' };
    }
    this.requestsRaw = this.requestsRaw.filter(
      (r) => now - r.receivedAt < REQUEST_TTL_SECONDS * 1000,
    );
    const active = this.session?.state === 'ACTIVE';
    if (active) {
      if (this.checkInDeadline === null && now - this.lastCheckIn >= CHECK_IN_EVERY_MS)
        this.checkInDeadline = now + CHECK_IN_GRACE_MS;
      if (this.checkInDeadline !== null && now > this.checkInDeadline && !this.checkInMissed) {
        this.checkInMissed = true;
        this.session.alert('CHECK_IN_MISSED');
      }
      // a road route is one of several sensible ways, so the tolerance is wider than for a straight line
      const cfg = { ...DEFAULT_MONITOR, maxDeviationMeters: 500 };
      for (const a of evaluateTrip(
        this.tripRoute ?? [],
        this.samples,
        now,
        this.checkInMissed,
        cfg,
      )) {
        if (
          !this.alerts.some(
            (x) => x.type === 'MONITOR' && x.detail === a.kind && now - x.at < 60_000,
          )
        ) {
          this.alerts = [...this.alerts.slice(-19), { type: 'MONITOR', detail: a.kind, at: now }];
        }
      }
    }
    this.refresh();
  }
}

const toHexKey = (o) => Array.from(o.driverPub, (b) => b.toString(16).padStart(2, '0')).join('');

const hexOf = (b) => Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');
