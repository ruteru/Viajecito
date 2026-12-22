/**
 * DEVELOPMENT ONLY (reached only from `__DEV__` code). A simulated neighbourhood inside the phone, so the trip screens can be exercised
 * without a second phone or any relay: a bot driver when you are a passenger, a bot passenger when you are a driver. Both run the real
 * protocol, real encryption and the real controllers over an in-memory network. Every node goes through the real build admission, against
 * the registry of the DEVELOPMENT network (src/release/dev.js). Nothing here exists in a release build and none of it can reach the network.
 */
import * as Crypto from 'expo-crypto';
import { ViajecitoNode } from '../p2p';
import { newIdentity } from '../p2p/crypto';
import { daysToIso, isoToDays } from '../p2p/codec';
import { attestIdentity, buildCredential, makeCuil } from '../identity';
import { Admission, BUILD_INFO, PLATFORM, createDevGuard } from '../release';
import { fromHex } from '../p2p/bytes';
import { guard as appGuard } from './release';
import { METHOD } from '../core';
import { DEFAULTS, AppStorage } from '../app/storage';
import { TripController } from '../app/controller';
import { todayIso } from '../app/profile';

const mem = () => {
  const m = new Map();
  return { get: async (k) => m.get(k) ?? null, set: async (k, v) => void m.set(k, v) };
};

export async function startDemo({ core, profile, mode, position, getProfile, routing = null }) {
  if (!globalThis.crypto?.getRandomValues) {
    globalThis.crypto = { getRandomValues: (a) => Crypto.getRandomValues(a) };
  }
  const { MemoryHub } = require('../p2p/network'); // eslint-disable-line global-require
  const { random } = core;
  const hub = new MemoryHub();
  const clock = { t: core.nowSec() };
  const today = todayIso(clock.t);
  const until = daysToIso(isoToDays(today) + 300);
  // every simulated phone is admitted by the registry of the development network, like an official build would be on the main one
  const build = { versionCode: BUILD_INFO.versionCode, hash: fromHex(BUILD_INFO.sourceHash) };
  const admissionFor = (guard) =>
    new Admission({ guard, random, platform: PLATFORM.ANDROID, requireAttestation: false });
  const botAdmission = () => admissionFor(createDevGuard({ build, nowSec: () => clock.t }));

  const nodeFor = (id, name, kyc, admission = botAdmission()) =>
    new ViajecitoNode({
      identity: id,
      carrier: hub.join(name),
      random,
      kyc,
      nowSec: () => clock.t,
      admission,
    });
  const botKyc = (id, fields) => {
    const credential = buildCredential(
      {
        cuil: makeCuil('30111222', fields.sex ?? 'M'),
        documentNumber: '30111222',
        birthDate: '1985-03-02',
        sex: 'M',
        photo: random(40),
        ...fields,
      },
      random,
      today,
    );
    return { credential, attestation: attestIdentity(id, credential.root, until) };
  };

  // a fixed fuel price: the demo never goes to the network
  const pricing = {
    fuelAt: () => ({ price: 2239, scope: 'RADIUS', n: 12, ageDays: 20, stale: false }),
    marketFor: () => null,
  };
  const me = nodeFor(core.identity, 'me', profile.kyc, admissionFor(appGuard));
  const mine = new TripController({
    node: me,
    storage: core.storage,
    settings: () => getProfile().settings,
    driverProfile: mode === 'driver' ? profile.driver : null,
    nowMs: () => clock.t * 1000,
    pricing,
    routing,
    position,
  });
  routing?.setOnline(() => getProfile().settings.onlineRoutes !== false);
  if (mode === 'driver') mine.startDriver();
  else mine.startRider();

  const botSettings = {
    ...DEFAULTS,
    contacts: [{ name: 'Contacto demo', phone: '+5491155550000' }],
    acceptedMethods: [METHOD.CASH, METHOD.TRANSFER],
    payTo: 'conductor.demo',
    driverEnabled: true,
    mode: 'driver',
  };
  const botId = newIdentity(random);
  let bot;
  let step;
  const demo = { riderPin: () => null };

  if (mode === 'rider') {
    const creds = {
      name: 'Carlos Demo',
      plate: 'DE123MO',
      licenseClass: 'D1',
      vehicleType: 1,
      make: 'TOYOTA',
      model: 'COROLLA',
      licenseExpires: until,
      vtvExpires: until,
      insuranceExpires: until,
    };
    bot = new TripController({
      node: nodeFor(botId, 'bot-driver', botKyc(botId, { surname: 'Demo', givenNames: 'Carlos' })),
      storage: new AppStorage(mem()),
      settings: () => botSettings,
      driverProfile: { creds, validUntil: isoToDays(until) },
      nowMs: () => clock.t * 1000,
    });
    bot.startDriver();
    bot.goOnline();
    let pinSent = null;
    step = () => {
      const s = bot.getState();
      if (s.phase === 'REQUEST') bot.offer(s.requests[0].id);
      else if (s.phase === 'PROPOSE_FARE') {
        const amountPesos = s.trip.agreedPrice ?? 4500;
        const r = bot.proposeFare({ amountPesos, method: METHOD.CASH });
        if (!r.ok) bot.proposeFare({ amountPesos, method: METHOD.TRANSFER });
      } else if (s.phase === 'PICKUP' && mine.session?.pin && pinSent !== mine.session.pin) {
        pinSent = mine.session.pin; // development shortcut: a real driver is told the PIN by the passenger
        bot.submitPin(pinSent);
      } else if (s.phase === 'ACTIVE') {
        bot.onPosition(position.lat + 0.001, position.lng + 0.001);
        if (s.trip?.settlement === 'CLAIMED_UNCONFIRMED') bot.confirmPayment();
      } else if (s.phase === 'FINISHED' || s.phase === 'CANCELLED') {
        bot.reset();
        bot.goOnline();
        pinSent = null;
      }
    };
  } else {
    bot = new TripController({
      node: nodeFor(
        botId,
        'bot-rider',
        botKyc(botId, { surname: 'Demo', givenNames: 'Lucia', sex: 'F' }),
      ),
      storage: new AppStorage(mem()),
      settings: () => ({ ...botSettings, driverEnabled: false, mode: 'rider' }),
      nowMs: () => clock.t * 1000,
    });
    bot.startRider();
    demo.riderPin = () => bot.session?.pin ?? null;
    let lastRequest = 0;
    let boarded = false;
    step = () => {
      const s = bot.getState();
      const myPlate = getProfile().driver?.creds.plate ?? '';
      if (s.phase === 'IDLE' && mine.getState().phase !== 'OFFLINE' && clock.t - lastRequest > 6) {
        lastRequest = clock.t;
        bot.requestRide({
          pickup: position,
          dropoff: { lat: position.lat + 0.02, lng: position.lng + 0.02 },
        });
      } else if (s.phase === 'OFFERS') bot.chooseOffer(s.offers[0].id);
      else if (s.phase === 'REVIEW_FARE') bot.acceptFare();
      else if (s.phase === 'PICKUP' && !boarded && mine.getState().trip?.fare?.accepted) {
        // waits until the driver typed the PIN shown on the demo banner
        const r = bot.confirmBoarding({ plate: myPlate });
        boarded = !!r.ok;
      } else if (s.phase === 'ACTIVE' && s.trip?.settlement !== 'PAID') {
        if (s.trip.settlement === 'UNPAID') bot.claimPayment();
      } else if (s.phase === 'FINISHED' || s.phase === 'CANCELLED') {
        bot.reset();
        boarded = false;
      }
    };
  }

  const timer = setInterval(() => {
    clock.t = core.nowSec();
    hub.flush();
    step();
    hub.flush();
  }, 800);
  const ticker = setInterval(() => {
    mine.tick();
    bot.tick();
  }, 3000);
  return {
    controller: mine,
    relays: null,
    demo,
    stop() {
      clearInterval(timer);
      clearInterval(ticker);
    },
  };
}
