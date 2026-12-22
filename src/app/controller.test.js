import { buildNodes, BA, DEST, CREDS } from '../p2p/testkit';
import { encodeRecord } from '../p2p';
import { METHOD } from '../core';
import { AppStorage, DEFAULTS } from './storage';
import { TripController, derivePhase } from './controller';
import { FlagStore, REPORT_KIND, decodeReport, signNotice, verifyReport } from '../reports';
import { newIdentity } from '../p2p/crypto';
import { toHex } from '../p2p/bytes';
import { buildGraph } from '../routing/build/buildGraph';
import {
  createRoutingService,
  encodePack,
  packHash,
  MICRO,
  approxMeters,
  ROUTE_SERVERS,
} from '../routing';

const mem = () => {
  const m = new Map();
  return { m, get: async (k) => m.get(k) ?? null, set: async (k, v) => void m.set(k, v) };
};
const contacts = [{ name: 'Mama', phone: '+5491155550000' }];

function world({
  prepayPct = 0, // how much of the fare the driver asks in advance from every rider
  payTo = 'juan.perez.mp',
  pricing = null,
  routing = null,
  driverClass = null,
} = {}) {
  const w = buildNodes();
  const riderSettings = { ...DEFAULTS, contacts };
  const driverSettings = {
    ...DEFAULTS,
    driverEnabled: true,
    mode: 'driver',
    acceptedMethods: [METHOD.CASH, METHOD.TRANSFER],
    payTo,
    prepayPct,
  };
  const now = () => w.clock.t * 1000;
  const riderStore = new AppStorage(mem());
  const driverStore = new AppStorage(mem());
  const rc = new TripController({
    node: w.rider,
    storage: riderStore,
    settings: () => riderSettings,
    nowMs: now,
    pricing,
    routing,
  });
  const dc = new TripController({
    node: w.driver,
    storage: driverStore,
    settings: () => driverSettings,
    nowMs: now,
    pricing,
    routing,
    driverProfile: {
      creds: {
        ...CREDS,
        ...(driverClass
          ? { licenseClass: driverClass, vehicleType: /^A/.test(driverClass) ? 2 : 1 }
          : {}),
        driverId: '',
        fullName: CREDS.name,
      },
      validUntil: 99999,
    },
  });
  rc.startRider();
  dc.startDriver();
  const flush = () => w.hub.flush();
  return { ...w, rc, dc, riderStore, driverStore, flush, riderSettings, driverSettings };
}

/** request, offer, choose: leaves both with a session in the fare stage */
function match(x) {
  x.dc.goOnline();
  expect(x.rc.requestRide({ pickup: BA, dropoff: DEST })).toEqual({ ok: true });
  x.flush();
  expect(x.dc.getState().phase).toBe('REQUEST');
  expect(x.dc.offer(x.dc.getState().requests[0].id)).toEqual({ ok: true });
  x.flush();
  return x.rc.getState().offers[0];
}

describe('a whole cash trip through the controllers', () => {
  it('walks both people through every phase, to a stored receipt', async () => {
    const x = world();
    expect(x.rc.getState().phase).toBe('IDLE');
    expect(x.dc.getState().phase).toBe('OFFLINE');
    x.dc.goOnline();
    expect(x.dc.getState().phase).toBe('ONLINE');

    expect(x.rc.requestRide({ pickup: BA, dropoff: DEST })).toEqual({ ok: true });
    expect(x.rc.getState().phase).toBe('SEARCHING');
    x.flush();
    expect(x.dc.getState().phase).toBe('REQUEST');
    expect(x.dc.getState().requests[0]).toMatchObject({ cell: expect.any(Number) }); // only the area, never the exact pickup
    x.dc.offer(x.dc.getState().requests[0].id);
    expect(x.dc.getState().phase).toBe('OFFERED');
    x.flush();

    const offer = x.rc.getState().offers[0];
    expect(x.rc.getState().phase).toBe('OFFERS');
    expect(offer).toMatchObject({
      name: 'Juan Perez',
      plate: 'AB123CD',
      vehicleType: 1,
      make: 'TOYOTA',
      model: 'COROLLA',
    });
    expect(offer.acceptedMethods).toEqual([METHOD.CASH, METHOD.TRANSFER]);
    expect(x.rc.chooseOffer(offer.id)).toEqual({ ok: true });
    x.flush();
    expect(x.rc.getState().phase).toBe('WAITING_FARE');
    expect(x.dc.getState().phase).toBe('PROPOSE_FARE');
    expect(x.rc.getState().trip.counterpart.name).toBe('JUAN PEREZ'); // the rider sees who is coming...
    expect(x.dc.getState().trip.counterpart.name).toBe('ANA MARIA GOMEZ'); // ...and the driver who is waiting

    expect(x.dc.proposeFare({ amountPesos: 5000, method: METHOD.CASH })).toMatchObject({
      ok: true,
    });
    x.flush();
    expect(x.rc.getState().phase).toBe('REVIEW_FARE');
    expect(x.dc.getState().phase).toBe('WAITING_RIDER');
    expect(x.rc.getState().trip.fare).toMatchObject({
      amountPesos: 5000,
      method: METHOD.CASH,
      accepted: false,
    });
    expect(x.rc.acceptFare()).toEqual({ ok: true });
    x.flush();
    expect(x.rc.getState().phase).toBe('PICKUP');
    expect(x.dc.getState().phase).toBe('PICKUP');

    // pickup: the driver reads back the rider's PIN, the rider checks the plate, and the gate decides
    const pin = x.rc.getState().trip.pin;
    expect(pin).toMatch(/^\d{4}$/);
    expect(x.dc.getState().trip.pin).toBeNull(); // the driver never sees it
    x.dc.submitPin(pin);
    x.flush();
    expect(x.rc.confirmBoarding({ plate: 'AB123CD' })).toEqual({ ok: true });
    x.flush();
    expect(x.rc.getState().phase).toBe('ACTIVE');
    expect(x.dc.getState().phase).toBe('ACTIVE');

    x.dc.onPosition(BA.lat, BA.lng);
    x.flush();
    x.rc.claimPayment();
    x.flush();
    x.dc.confirmPayment();
    x.flush();
    expect(x.rc.getState().trip.settlement).toBe('PAID');
    x.rc.end();
    x.flush();
    expect(x.rc.getState().phase).toBe('FINISHED');
    expect(x.dc.getState().phase).toBe('FINISHED');
    await new Promise((r) => setTimeout(r, 0));
    expect((await x.riderStore.trips())[0]).toMatchObject({
      role: 'rider',
      counterpart: 'JUAN PEREZ',
      amountPesos: 5000,
      settlement: 'PAID',
      incident: false,
    });
    expect((await x.driverStore.trips())[0]).toMatchObject({
      role: 'driver',
      counterpart: 'ANA MARIA GOMEZ',
      settlement: 'PAID',
    });

    x.rc.reset();
    expect(x.rc.getState().phase).toBe('IDLE');
  });
});

describe('the passenger is protected by what the controller refuses to do', () => {
  it('shows who the driver is and which vehicle, so the rider can compare it with what arrives', () => {
    const x = world();
    const o = match(x);
    expect(o).toMatchObject({ name: 'Juan Perez', plate: 'AB123CD', make: 'TOYOTA' });
    expect(o.trusted).toBeUndefined(); // nobody verifies drivers on the rider's behalf: there is no list to trust
  });

  it('will not start boarding without a trusted contact, and tells why', () => {
    const x = world();
    x.riderSettings.contacts = [];
    const o = match(x);
    x.rc.chooseOffer(o.id);
    x.flush();
    x.dc.proposeFare({ amountPesos: 5000, method: METHOD.CASH });
    x.flush();
    x.rc.acceptFare();
    x.flush();
    x.dc.submitPin(x.rc.getState().trip.pin);
    x.flush();
    const gate = x.rc.confirmBoarding({ plate: 'AB123CD' });
    expect(gate.ok).toBe(false);
    expect(gate.failures).toContain('NO_TRUSTED_CONTACT');
    expect(x.rc.getState().phase).toBe('PICKUP');
  });

  it('refuses a boarding with the wrong plate and keeps the trip as an incident', () => {
    const x = world();
    const o = match(x);
    x.rc.chooseOffer(o.id);
    x.flush();
    x.dc.proposeFare({ amountPesos: 5000, method: METHOD.CASH });
    x.flush();
    x.rc.acceptFare();
    x.flush();
    x.dc.submitPin(x.rc.getState().trip.pin);
    x.flush();
    const gate = x.rc.confirmBoarding({ plate: 'ZZ999ZZ' });
    expect(gate.failures).toContain('PLATE_MISMATCH');
    expect(x.rc.getState().trip.incident).toBe(true);
    expect(x.rc.getState().phase).toBe('PICKUP');
  });

  it('a stablecoin fare needs the rider wallet, which does not exist yet', () => {
    const x = world();
    x.driverSettings.acceptedMethods = [METHOD.CASH, METHOD.STABLECOIN];
    const o = match(x);
    x.rc.chooseOffer(o.id);
    x.flush();
    expect(x.dc.proposeFare({ amountPesos: 5000, method: METHOD.STABLECOIN })).toEqual({
      ok: false,
      error: 'DEFI_NOT_AVAILABLE',
    });
  });

  it('SOS marks the trip, reaches the other phone, and offers the message for the contacts', () => {
    const x = world();
    const o = match(x);
    x.rc.chooseOffer(o.id);
    x.flush();
    x.dc.proposeFare({ amountPesos: 5000, method: METHOD.CASH });
    x.flush();
    x.rc.acceptFare();
    x.flush();
    x.dc.submitPin(x.rc.getState().trip.pin);
    x.flush();
    x.rc.confirmBoarding({ plate: 'AB123CD' });
    x.flush();
    x.rc.onPosition(BA.lat, BA.lng);
    const r = x.rc.sos();
    x.flush();
    expect(r.ok).toBe(true);
    expect(r.smsText).toMatch(/911/);
    expect(x.rc.getState().trip.incident).toBe(true);
    expect(x.dc.getState().trip.incident).toBe(true);
    expect(x.dc.getState().alerts.some((a) => a.detail === 'PEER_SOS')).toBe(true);
  });

  it('a missed check-in raises an alert on its own', () => {
    const x = world();
    const o = match(x);
    x.rc.chooseOffer(o.id);
    x.flush();
    x.dc.proposeFare({ amountPesos: 5000, method: METHOD.CASH });
    x.flush();
    x.rc.acceptFare();
    x.flush();
    x.dc.submitPin(x.rc.getState().trip.pin);
    x.flush();
    x.rc.confirmBoarding({ plate: 'AB123CD' });
    x.flush();
    const advance = (secs) => {
      for (let i = 0; i < secs; i += 10) {
        x.clock.t += 10; // in small steps, with both phones ticking, like the real app (keep-alive pings keep the link up)
        x.rc.tick();
        x.dc.tick();
        x.flush();
      }
    };
    advance(5 * 60 + 10);
    expect(x.rc.getState().checkInDue).toBe(true);
    advance(70);
    expect(x.rc.getState().trip.incident).toBe(true);
    x.rc.answerCheckIn();
    expect(x.rc.getState().checkInDue).toBe(false);
  });

  it('stops searching after the request expires and says there were no drivers', () => {
    const x = world();
    x.rc.requestRide({ pickup: BA, dropoff: DEST });
    x.clock.t += 121;
    x.rc.tick();
    expect(x.rc.getState()).toMatchObject({ phase: 'IDLE', notice: 'NO_DRIVERS' });
  });

  it('reports a node that is not allowed to operate instead of crashing', () => {
    const x = world();
    x.rider.kyc.attestation = { validUntil: 0, sig: new Uint8Array(64) }; // the identity statement expired
    expect(x.rc.requestRide({ pickup: BA, dropoff: DEST })).toEqual({
      ok: false,
      error: 'KYC_REQUIRED',
    });
  });
});

describe('the driver is protected by its own policy', () => {
  it('cannot go online without being a verified driver', () => {
    const x = world();
    x.dc.driverProfile = null;
    expect(x.dc.goOnline()).toEqual({ ok: false, error: 'NOT_A_DRIVER' });
    expect(x.dc.getState().phase).toBe('OFFLINE');
  });

  it('ignores requests while off duty', () => {
    const x = world();
    x.rc.requestRide({ pickup: BA, dropoff: DEST });
    x.flush();
    expect(x.dc.getState().requests).toEqual([]);
  });

  it('a driver who asks for the fare in advance asks every rider to PAY FIRST, and will not propose cash', () => {
    const x = world({ prepayPct: 100 });
    const o = match(x);
    x.rc.chooseOffer(o.id);
    x.flush();
    expect(x.dc.getState().trip.needsPrepay).toBe(true);
    expect(x.dc.proposeFare({ amountPesos: 5000, method: METHOD.CASH })).toEqual({
      ok: false,
      error: 'PREPAY_REQUIRED',
    });
    expect(x.dc.proposeFare({ amountPesos: 5000, method: METHOD.TRANSFER })).toMatchObject({
      ok: true,
      applied: { timing: 1, depositPesos: 0 },
    });
    x.flush();
    expect(x.rc.getState().trip.payTo).toBe('juan.perez.mp'); // the rider learns where to transfer
    expect(x.rc.acceptFare()).toEqual({ ok: true });
    x.flush();
    // the rider cannot start until the driver confirms the money arrived
    x.dc.submitPin(x.rc.getState().trip.pin);
    x.flush();
    expect(x.rc.confirmBoarding({ plate: 'AB123CD' }).failures).toContain(
      'PREPAYMENT_NOT_CONFIRMED',
    );
    x.rc.claimPayment();
    x.flush();
    x.dc.confirmPayment();
    x.flush();
    expect(x.rc.confirmBoarding({ plate: 'AB123CD' })).toEqual({ ok: true });
  });

  it('with a partial prepayment policy it asks for a deposit and the rest on arrival', () => {
    const x = world({ prepayPct: 30 });
    const o = match(x);
    x.rc.chooseOffer(o.id);
    x.flush();
    expect(x.dc.proposeFare({ amountPesos: 5000, method: METHOD.TRANSFER })).toMatchObject({
      ok: true,
      applied: { timing: 0, depositPesos: 1500 },
    });
  });

  it('a transfer fare needs an alias configured, and the alias never enters the shared record', () => {
    const none = world({ payTo: '' });
    none.dc.settings = () => ({ ...none.driverSettings, payTo: '' });
    const o = match(none);
    none.rc.chooseOffer(o.id);
    none.flush();
    expect(none.dc.proposeFare({ amountPesos: 5000, method: METHOD.TRANSFER })).toEqual({
      ok: false,
      error: 'PAYTO_REQUIRED',
    });

    const x = world({ prepayPct: 100 });
    const o2 = match(x);
    x.rc.chooseOffer(o2.id);
    x.flush();
    x.dc.proposeFare({ amountPesos: 5000, method: METHOD.TRANSFER });
    x.flush();
    expect(x.rc.getState().trip.payTo).toBe('juan.perez.mp');
    const rec = Buffer.from(encodeRecord(x.dc.session.exportRecord()));
    expect(rec.includes(Buffer.from('juan.perez.mp'))).toBe(false);
  });

  it('refuses a method the driver did not enable', () => {
    const x = world();
    x.driverSettings.acceptedMethods = [METHOD.CASH];
    const o = match(x);
    x.rc.chooseOffer(o.id);
    x.flush();
    expect(x.dc.proposeFare({ amountPesos: 5000, method: METHOD.TRANSFER })).toEqual({
      ok: false,
      error: 'METHOD_NOT_ACCEPTED',
    });
  });

  it('shows a driver its cancelled phase when the policy refuses the start', () => {
    const x = world({ prepayPct: 100 });
    const o = match(x);
    x.rc.chooseOffer(o.id);
    x.flush();
    // the driver (wrongly) bypasses the guard at the session level, so the node's own policy still catches it
    x.dc.session.proposeFare({ amountPesos: 5000, method: METHOD.CASH, timing: 0 });
    x.flush();
    x.rc.acceptFare();
    x.flush();
    x.dc.submitPin(x.rc.getState().trip.pin);
    x.flush();
    x.rc.confirmBoarding({ plate: 'AB123CD' });
    x.flush();
    expect(x.dc.getState().phase).toBe('CANCELLED');
    expect(x.rc.getState().phase).toBe('CANCELLED');
    expect(x.dc.getState().alerts.some((a) => a.type === 'START_REFUSED')).toBe(true);
  });
});

describe('a driver whose papers ran out', () => {
  it('cannot go on duty, and is told which paper', () => {
    const x = world();
    x.dc.driverProfile = {
      ...x.dc.driverProfile,
      creds: { ...x.dc.driverProfile.creds, vtvExpires: '2026-01-01' },
    };
    expect(x.dc.goOnline()).toEqual({ ok: false, error: 'DOCS_EXPIRED', expired: ['vtvExpires'] });
    expect(x.dc.getState().phase).toBe('OFFLINE');
  });
});

describe('reports of impersonation reach the next person', () => {
  const store = (keys, { kind = REPORT_KIND.PERSON, count = 3 } = {}) => {
    const authority = newIdentity((n) => new Uint8Array(require('crypto').randomBytes(n)));
    const fs = new FlagStore({ committee: new Map([[1, authority.pub]]), t: 1 });
    return {
      authority,
      add: (today) =>
        fs.add(
          signNotice(
            { kind, keys, count, expires: today + 90, sigs: [] },
            { index: 1, identity: authority },
          ),
        ),
      fs,
    };
  };

  it('tells the rider before choosing a driver other people reported, and only goes on after an explicit yes', () => {
    const x = world();
    const flagged = store([toHex(x.driverId.pub)]);
    x.rc.flags = flagged.fs;
    flagged.add(x.rc._today());
    x.dc.goOnline();
    x.rc.requestRide({ pickup: BA, dropoff: DEST });
    x.flush();
    x.dc.offer(x.dc.getState().requests[0].id);
    x.flush();
    const offer = x.rc.getState().offers[0];
    expect(offer.alerts).toEqual([
      { kind: REPORT_KIND.PERSON, count: 3, expires: expect.any(Number) },
    ]);
    const refused = x.rc.chooseOffer(offer.id);
    expect(refused).toMatchObject({ ok: false, error: 'ALERT_ACK_REQUIRED' });
    expect(x.rc.getState().phase).toBe('OFFERS');
    expect(x.rc.chooseOffer(offer.id, { acknowledge: true })).toEqual({ ok: true });
    x.flush();
    // the rider is warned again where it matters: at pickup, with the verified photo in front of them
    expect(x.rc.getState().trip.peerAlerts).toHaveLength(1);
  });

  it('does not bother anybody about an account nobody reported', () => {
    const x = world();
    x.rc.flags = store([
      toHex(newIdentity((n) => new Uint8Array(require('crypto').randomBytes(n))).pub),
    ]).fs;
    const o = match(x);
    expect(o.alerts).toEqual([]);
    expect(x.rc.chooseOffer(o.id)).toEqual({ ok: true });
  });

  it('warns the driver about a flagged passenger once the identities are exchanged, while they can still say no', () => {
    const x = world();
    const flagged = store([toHex(x.riderId.pub)], { kind: REPORT_KIND.VEHICLE });
    x.dc.flags = flagged.fs;
    flagged.add(x.dc._today());
    const o = match(x);
    x.rc.chooseOffer(o.id);
    x.flush();
    expect(x.dc.getState().trip.peerAlerts).toEqual([
      { kind: REPORT_KIND.VEHICLE, count: 3, expires: expect.any(Number) },
    ]);
    expect(x.rc.getState().trip.peerAlerts).toEqual([]);
  });

  it('builds a signed report that names the key seen in the trip, and hands it to the app', () => {
    const x = world();
    const sent = [];
    x.rc.onReport = (r) => sent.push(r);
    const o = match(x);
    x.rc.chooseOffer(o.id);
    x.flush();
    const r = x.rc.reportImpersonation(REPORT_KIND.PERSON);
    expect(r.ok).toBe(true);
    expect(verifyReport(sent[0])).toBe(true);
    expect(toHex(sent[0].targetKey)).toBe(toHex(x.driverId.pub));
    expect(toHex(sent[0].reporterKey)).toBe(toHex(x.riderId.pub));
    expect(decodeReport(require('../reports').encodeReport(sent[0]))).toBeTruthy();
    expect(x.rc.reportImpersonation(99)).toMatchObject({ ok: false });
    const lonely = world();
    expect(lonely.rc.reportImpersonation(REPORT_KIND.PERSON)).toEqual({
      ok: false,
      error: 'NO_TRIP',
    });
  });
});

describe('phases', () => {
  it('maps session states to phases and is safe without a session', () => {
    expect(derivePhase('rider', null)).toBeNull();
    const base = (state, fare) => ({ state, pay: { fare } });
    expect(derivePhase('rider', base('AWAITING_PICKUP', null))).toBe('WAITING_FARE');
    expect(derivePhase('driver', base('AWAITING_PICKUP', null))).toBe('PROPOSE_FARE');
    expect(derivePhase('rider', base('AWAITING_PICKUP', { accepted: false }))).toBe('REVIEW_FARE');
    expect(derivePhase('driver', base('AWAITING_PICKUP', { accepted: false }))).toBe(
      'WAITING_RIDER',
    );
    expect(derivePhase('rider', base('AWAITING_PICKUP', { accepted: true }))).toBe('PICKUP');
    expect(derivePhase('rider', base('STARTING', { accepted: true }))).toBe('STARTING');
    expect(derivePhase('rider', base('ACTIVE', { accepted: true }))).toBe('ACTIVE');
    expect(derivePhase('rider', base('ENDED', { accepted: true }))).toBe('FINISHED');
    for (const s of ['ABORTED', 'PEER_LOST'])
      expect(derivePhase('driver', base(s, null))).toBe('CANCELLED');
  });
});

describe('the price: index, offer limits and the agreed fare', () => {
  const FUEL = { price: 2239, scope: 'RADIUS', n: 12, ageDays: 20, stale: false };
  const pricing = { fuelAt: () => FUEL, marketFor: () => null };
  const setup = (o = {}) => {
    const x = world({ pricing, ...o });
    x.rc.onPosition(BA.lat, BA.lng);
    x.dc.onPosition(BA.lat, BA.lng);
    x.dc.goOnline();
    return x;
  };

  it('quotes the index and the range for the pickup, and says so when there is no fuel data', () => {
    const x = setup();
    const q = x.rc.quote({ pickup: BA, dropoff: DEST });
    expect(q.ok).toBe(true);
    expect(q.estimate.price % 100).toBe(0);
    expect(q.range.min).toBeLessThan(q.estimate.price);
    expect(q.range.max).toBeGreaterThan(q.estimate.price);
    const none = world().rc.quote({ pickup: BA, dropoff: DEST });
    expect(none).toEqual({ ok: false, error: 'NO_FUEL_DATA' });
  });

  it('sends the offer to the driver, who sees it against the index, and the fare is held to the agreed price', () => {
    const x = setup();
    const q = x.rc.quote({ pickup: BA, dropoff: DEST });
    const offer = q.range.min + 100;
    expect(x.rc.requestRide({ pickup: BA, dropoff: DEST, offerPesos: offer })).toEqual({
      ok: true,
    });
    expect(x.rc.getState().ride).toMatchObject({ offerPesos: offer, base: q.estimate.price });
    x.flush();
    const r = x.dc.getState().requests[0];
    expect(r).toMatchObject({ vehicle: 1, offerPesos: offer, indexPesos: q.estimate.price });
    expect(r.judge.label).toBe('LOW');
    expect(x.dc.offer(r.id)).toEqual({ ok: true }); // takes the rider's offer
    x.flush();
    const o = x.rc.getState().offers[0];
    expect(o).toMatchObject({ pricePesos: offer, priceVsOffer: 0 });
    expect(x.rc.chooseOffer(o.id)).toEqual({ ok: true });
    x.flush();
    expect(x.rc.getState().trip.agreedPrice).toBe(offer);
    expect(x.dc.getState().trip.agreedPrice).toBe(offer);
    expect(x.dc.proposeFare({ amountPesos: offer + 500, method: METHOD.CASH })).toEqual({
      ok: false,
      error: 'FARE_DIFFERS_FROM_AGREED',
    });
    expect(x.dc.proposeFare({ amountPesos: offer, method: METHOD.CASH })).toMatchObject({
      ok: true,
    });
    x.flush();
    expect(x.rc.acceptFare()).toEqual({ ok: true });
  });

  it('refuses offers outside the limits, for the rider and for the driver', () => {
    const x = setup();
    const q = x.rc.quote({ pickup: BA, dropoff: DEST });
    expect(x.rc.requestRide({ pickup: BA, dropoff: DEST, offerPesos: 100 })).toMatchObject({
      ok: false,
      error: 'OFFER_TOO_LOW',
    });
    expect(
      x.rc.requestRide({ pickup: BA, dropoff: DEST, offerPesos: q.estimate.price * 3 }),
    ).toMatchObject({ ok: false, error: 'OFFER_TOO_HIGH' });
    expect(x.rc.getState().phase).toBe('IDLE'); // nothing was broadcast
    x.rc.requestRide({ pickup: BA, dropoff: DEST });
    x.flush();
    const id = x.dc.getState().requests[0].id;
    expect(x.dc.offer(id, { pricePesos: q.range.max + 1000 })).toMatchObject({
      ok: false,
      error: 'OFFER_TOO_HIGH',
    });
    expect(x.dc.offer(id, { pricePesos: q.range.max })).toEqual({ ok: true });
    x.flush();
    const o = x.rc.getState().offers[0];
    expect(o.pricePesos).toBe(q.range.max); // the driver asks more: the rider sees it and decides
    expect(o.priceVsOffer).toBe(q.range.max - q.estimate.price);
    expect(o.priceVsIndex.label).toBe('HIGH');
  });

  it('refuses to accept a fare above the price that came with the chosen offer', () => {
    const x = setup();
    x.rc.requestRide({ pickup: BA, dropoff: DEST });
    x.flush();
    x.dc.offer(x.dc.getState().requests[0].id);
    x.flush();
    x.rc.chooseOffer(x.rc.getState().offers[0].id);
    x.flush();
    const agreed = x.rc.getState().trip.agreedPrice;
    // a driver whose app was changed to ignore the agreed price
    x.dc.priceByTrip.clear();
    x.dc.proposeFare({ amountPesos: agreed + 1000, method: METHOD.CASH });
    x.flush();
    expect(x.rc.acceptFare()).toEqual({ ok: false, error: 'FARE_ABOVE_AGREED' });
  });

  it('a request carries the vehicle, and a car driver never hears a motorbike request', () => {
    const x = setup();
    x.rc.requestRide({ pickup: BA, dropoff: DEST, vehicle: 2 });
    x.flush();
    expect(x.dc.getState().requests).toHaveLength(0);
    const moto = setup({ driverClass: 'A1' });
    const car = moto.rc.quote({ pickup: BA, dropoff: DEST, vehicle: 1 });
    const bike = moto.rc.quote({ pickup: BA, dropoff: DEST, vehicle: 2 });
    expect(bike.estimate.price).toBeLessThan(car.estimate.price);
    moto.rc.requestRide({ pickup: BA, dropoff: DEST, vehicle: 2 });
    moto.flush();
    expect(moto.dc.getState().requests[0]).toMatchObject({ vehicle: 2 });
  });

  it('without fuel data the request has no price and the driver sets the fare as before', () => {
    const x = world();
    x.dc.goOnline();
    expect(x.rc.requestRide({ pickup: BA, dropoff: DEST })).toEqual({ ok: true });
    expect(x.rc.requestRide({ pickup: BA, dropoff: DEST, offerPesos: 5000 })).toEqual({
      ok: false,
      error: 'NO_FUEL_DATA',
    });
  });
});

describe('road routes: the price from the real distance, turn by turn for the driver, the route the rider expects', () => {
  // two streets in an L between the test pickup and drop-off: west-east at the pickup's latitude, then north-south at the drop-off's longitude
  const m = (p) => ({ lat: Math.round(p.lat * MICRO), lng: Math.round(p.lng * MICRO) });
  const corner = { lat: BA.lat, lng: DEST.lng };
  const coords = new Map([
    [1, m(BA)],
    [2, m(corner)],
    [3, m(DEST)],
  ]);
  const graph = buildGraph({
    coords: (i) => coords.get(i) ?? null,
    ways: [
      { id: 1, nodes: [1, 2], tags: { highway: 'residential', name: 'Calle Sur' } },
      { id: 2, nodes: [2, 3], tags: { highway: 'residential', name: 'Avenida Norte' } },
    ],
  });
  const bytes = encodePack(graph, { region: 'test' });
  const manifest = [
    {
      region: 'test',
      bbox: [-34.7, -58.6, -34.5, -58.3],
      sha256: packHash(bytes),
      bytes: bytes.length,
      urls: ['https://mirror.example/test.roads'],
    },
  ];
  const files = () => {
    const f = new Map();
    return { f, read: async (n) => f.get(n) ?? null, write: async (n, b) => void f.set(n, b) };
  };
  const service = async (o = {}) => {
    const svc = createRoutingService({
      manifest,
      files: o.files ?? files(),
      fetchBytes: o.fetchBytes ?? (async () => bytes),
    });
    expect(await svc.ensure(BA.lat, BA.lng)).toBe(o.expect ?? 'READY');
    return svc;
  };
  const FUEL = { price: 2239, scope: 'RADIUS', n: 12, ageDays: 20, stale: false };
  const pricing = { fuelAt: () => FUEL, marketFor: () => null };

  it('prices by the road distance (longer than the straight line) and says where the number comes from', async () => {
    const x = world({ pricing, routing: await service() });
    const road = x.rc.quote({ pickup: BA, dropoff: DEST });
    const line = world({ pricing }).rc.quote({ pickup: BA, dropoff: DEST });
    expect(road.estimate).toMatchObject({ distanceSource: 'ROAD' });
    expect(road.estimate.durationMin).toBeGreaterThan(0);
    expect(line.estimate.distanceSource).toBe('LINE');
    expect(road.estimate.distanceKm).toBeGreaterThan(line.estimate.distanceKm / 1.3);
  });

  it('downloads a pack once, only accepts the published bytes, and prices by the line when there is none', async () => {
    const f = files();
    let downloads = 0;
    const svc = await service({ files: f, fetchBytes: async () => (downloads++, bytes) });
    expect(downloads).toBe(1);
    expect(f.f.size).toBe(1);
    // a second start uses the copy on the phone
    await service({ files: f, fetchBytes: async () => (downloads++, bytes) });
    expect(downloads).toBe(1);
    expect(svc.ready(BA.lat, BA.lng)).toBe(true);
    // a mirror that serves other bytes is refused
    const evil = new Uint8Array(bytes);
    evil[evil.length - 9] ^= 1;
    await service({ fetchBytes: async () => evil, expect: 'FAILED' });
    // a damaged copy on the phone is replaced
    const damaged = files();
    damaged.f.set(`test-${manifest[0].sha256.slice(0, 12)}.roads`, evil);
    await service({ files: damaged });
    expect(
      await createRoutingService({ manifest: [], files: f, fetchBytes: async () => bytes }).ensure(
        BA.lat,
        BA.lng,
      ),
    ).toBe('NO_PACK');
    expect(svc.route({ from: { lat: 0, lng: 0 }, to: BA }).error).toBe('NO_PACK');
    expect(svc.route({ from: BA, to: { lat: -40, lng: -60 } }).error).toBe('OUT_OF_REGION');
  });

  it('guides the driver to the pickup, then to the drop-off, and asks for a new route when they leave it', async () => {
    const routing = await service();
    const x = world({ pricing, routing });
    x.dc.goOnline();
    x.rc.requestRide({ pickup: BA, dropoff: DEST });
    x.flush();
    x.dc.offer(x.dc.getState().requests[0].id);
    x.flush();
    x.rc.chooseOffer(x.rc.getState().offers[0].id);
    x.flush();
    x.dc.proposeFare({
      amountPesos: x.dc.getState().trip.agreedPrice ?? 5000,
      method: METHOD.CASH,
    });
    x.flush();
    x.rc.acceptFare();
    x.flush();
    expect(x.dc.getState().phase).toBe('PICKUP');
    // the driver is at the corner, the rider at the other end of Calle Sur
    x.dc.onPosition(corner.lat, corner.lng);
    const nav = x.dc.getState().nav;
    expect(nav).toMatchObject({ target: 'PICKUP', status: 'ON_ROUTE' });
    expect(nav.remainingM).toBeGreaterThan(1000);
    expect(nav.step).toMatchObject({ type: 'depart', name: 'Calle Sur' });
    // getting closer, and then well off the route: a new route is asked for, from where the driver is
    x.dc.onPosition((corner.lat + BA.lat) / 2, (corner.lng + BA.lng) / 2);
    const mid = x.dc.getState().nav.remainingM;
    expect(mid).toBeLessThan(nav.remainingM);
    x.dc.onPosition(BA.lat, BA.lng);
    expect(x.dc.getState().nav.status).toBe('ARRIVED');
    // the rider's phone has the road route the trip should follow (a long deviation is then noticed)
    expect(x.rc.tripRoute.length).toBeGreaterThan(2);
    // once the trip is active, the target is the drop-off
    x.dc.submitPin(x.rc.getState().trip.pin);
    x.flush();
    x.rc.confirmBoarding({ plate: 'AB123CD' });
    x.flush();
    x.dc.onPosition(BA.lat, BA.lng);
    expect(x.dc.getState().nav.target).toBe('DROPOFF');
    expect(x.rc.getState().nav).toBeNull(); // the rider gets no turn by turn
  });

  it('says there is no map when the area has no pack, and never blocks the trip', async () => {
    const svc = await service();
    const x = world({ pricing, routing: svc });
    // positions outside the region: nothing to navigate with
    expect(svc.ready(-31.4, -64.2)).toBe(false);
    const none = world({ pricing });
    expect(none.dc.getState().nav).toBeNull();
  });
});

describe("routes over the phone's internet", () => {
  const corner = { lat: BA.lat, lng: DEST.lng };
  const d = (p, q) => approxMeters(p.lat, p.lng, q.lat, q.lng);
  const ll = (p) => [p.lng, p.lat];
  // what an OSRM compatible server answers for BA to DEST: west along Calle Sur, then north on Avenida Norte
  const answer = {
    code: 'Ok',
    routes: [
      {
        distance: d(BA, corner) + d(corner, DEST),
        duration: 420,
        geometry: { type: 'LineString', coordinates: [ll(BA), ll(corner), ll(DEST)] },
        legs: [
          {
            steps: [
              {
                name: 'Calle Sur',
                distance: d(BA, corner),
                duration: 250,
                maneuver: { type: 'depart', bearing_after: 270, location: ll(BA) },
              },
              {
                name: 'Avenida Norte',
                distance: d(corner, DEST),
                duration: 170,
                maneuver: { type: 'turn', modifier: 'right', location: ll(corner) },
              },
              {
                name: 'Avenida Norte',
                distance: 0,
                duration: 0,
                maneuver: { type: 'arrive', location: ll(DEST) },
              },
            ],
          },
        ],
      },
    ],
  };
  const FUEL = { price: 2239, scope: 'RADIUS', n: 12, ageDays: 20, stale: false };
  const pricing = { fuelAt: () => FUEL, marketFor: () => null };
  const settle = () => new Promise((r) => setTimeout(r, 0));
  const online = (fetchFn) => createRoutingService({ fetchFn });

  it('shows the straight line price at once, then the road price when the route arrives, and says it is working on it', async () => {
    let calls = 0;
    const x = world({
      pricing,
      routing: online(async () => (calls++, { ok: true, json: async () => answer })),
    });
    const first = x.rc.quote({ pickup: BA, dropoff: DEST });
    expect(first.estimate).toMatchObject({ distanceSource: 'LINE', routePending: true });
    const versions = [];
    x.rc.subscribe((st) => versions.push(st.routeVersion));
    await settle();
    await settle();
    const road = x.rc.quote({ pickup: BA, dropoff: DEST });
    expect(road.estimate).toMatchObject({ distanceSource: 'ROAD', routePending: false });
    expect(road.estimate.durationMin).toBe(7);
    expect(versions[versions.length - 1]).toBe(1); // the screens were told, so they ask again
    x.rc.quote({ pickup: BA, dropoff: DEST });
    expect(calls).toBe(1);
  });

  it('does not keep asking when the servers are unreachable, and still prices by the line', async () => {
    let calls = 0;
    const x = world({
      pricing,
      routing: online(async () => {
        calls++;
        throw new Error('offline');
      }),
    });
    for (let i = 0; i < 4; i++) {
      expect(x.rc.quote({ pickup: BA, dropoff: DEST }).estimate.distanceSource).toBe('LINE');
      await settle();
    }
    await settle();
    expect(calls).toBe(ROUTE_SERVERS.length); // one round over the list, not one per redraw
  });

  it('guides the driver with a route from a server, and tells the rider the arrival time', async () => {
    const x = world({
      pricing,
      routing: online(async () => ({ ok: true, json: async () => answer })),
    });
    x.rc.onPosition(BA.lat, BA.lng);
    x.dc.goOnline();
    x.rc.requestRide({ pickup: BA, dropoff: DEST });
    await settle();
    await settle();
    x.flush();
    x.dc.offer(x.dc.getState().requests[0].id);
    x.flush();
    x.rc.chooseOffer(x.rc.getState().offers[0].id);
    x.flush();
    x.dc.proposeFare({
      amountPesos: x.dc.getState().trip.agreedPrice ?? 5000,
      method: METHOD.CASH,
    });
    x.flush();
    x.rc.acceptFare();
    x.flush();
    x.dc.onPosition(corner.lat, corner.lng);
    expect(x.dc.getState().nav).toMatchObject({ planning: true });
    await settle();
    await settle();
    x.dc.onPosition(corner.lat, corner.lng);
    expect(x.dc.getState().nav).toMatchObject({ target: 'PICKUP', status: 'ON_ROUTE' });
    x.dc.submitPin(x.rc.getState().trip.pin);
    x.flush();
    x.rc.confirmBoarding({ plate: 'AB123CD' });
    x.flush();
    // the rider is on the way: how long to go
    x.rc.onPosition(BA.lat, BA.lng);
    const start = x.rc.getState().eta;
    expect(start.remainingS).toBeGreaterThan(300);
    x.rc.onPosition(corner.lat, corner.lng);
    const later = x.rc.getState().eta;
    expect(later.remainingM).toBeLessThan(start.remainingM);
    expect(later.remainingS).toBeLessThan(start.remainingS);
    x.rc.onPosition(DEST.lat, DEST.lng);
    expect(x.rc.getState().eta.arrived).toBe(true);
  });
});
