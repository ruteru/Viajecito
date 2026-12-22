/**
 * The whole thing, with nothing skipped: two people verify themselves with the same functions the screens call (the card's barcode read by
 * the camera, the CUIL derived from it, the registry, the live face, signed on the phone), one of them becomes a driver, and the two of them take a trip through the controllers and the real
 * protocol. The identities that cross the session are the ones that were just built, not test fixtures.
 */
import { MemoryHub, ViajecitoNode, toHex, verifyRecord } from '../p2p';
import { makeEnv, random } from '../p2p/testkit';
import { openCore } from '../app/core';
import { loadProfile, todayIso } from '../app/profile';
import {
  checkRiderIdentity,
  completeDriverKyc,
  completeRiderKyc,
  encodeDriverProfile,
} from '../app/kycFlow';
import { TripController } from '../app/controller';
import { METHOD } from '../core';
import { makeCuil, makeMrzTd1, parseMrzTd1 } from '../identity';

const fast = { N: 16, r: 1, p: 1, dkLen: 32 };
const mem = () => {
  const m = new Map();
  return { get: async (k) => m.get(k) ?? null, set: async (k, v) => void m.set(k, v) };
};
const NOW = Math.floor(Date.now() / 1000);
const TODAY = todayIso(NOW);
const plusYear = `${Number(TODAY.slice(0, 4)) + 1}${TODAY.slice(4)}`;
const BA = { lat: -34.6037, lng: -58.3816 };
const DEST = { lat: -34.5875, lng: -58.4305 };

// what each person's DNI says, and what the BCRA registry knows about them
const PEOPLE = {
  ana: {
    barcode: '00123456789@GOMEZ@ANA MARIA@F@30123456@A@10/05/1990@01/02/2020@205',
    cuil: makeCuil('30123456', 'F'),
    bcraName: 'GOMEZ ANA MARIA',
    zone: {
      documentNumber: '30123456',
      birthDate: '1990-05-10',
      sex: 'F',
      surname: 'GOMEZ',
      givenNames: 'ANA MARIA',
    },
  },
  juan: {
    barcode: '00234567890@PEREZ@JUAN@M@20111222@A@15/01/1980@01/02/2020@205',
    cuil: makeCuil('20111222', 'M'),
    bcraName: 'PEREZ JUAN',
    zone: {
      documentNumber: '20111222',
      birthDate: '1980-01-15',
      sex: 'M',
      surname: 'PEREZ',
      givenNames: 'JUAN',
    },
  },
};
const registry = async (url) => {
  const hit = Object.values(PEOPLE).find((p) => url.endsWith(p.cuil));
  return hit
    ? {
        status: 200,
        ok: true,
        json: async () => ({
          results: { identificacion: Number(hit.cuil), denominacion: hit.bcraName },
        }),
      }
    : { status: 404, ok: false, json: async () => ({}) };
};
const FACE_OK = { ok: true, score: 0.62, decision: { sameFace: true, real: true } };

/** One phone: its own stores and key, the way the app opens them. */
const newPhone = async () =>
  openCore({ store: mem(), bigStore: mem(), random, nowSec: () => NOW, lockParams: fast });

/**
 * The passenger verification, with the same function the screen calls: the card's barcode (read by the camera) and the live face go in,
 * the CUIL is derived and checked against the registry, and only then is the identity signed and saved. Nothing is typed.
 */
async function verifyPassenger(core, person, { face = FACE_OK, fetchFn = registry } = {}) {
  // the back of the card, as the text recogniser reads it
  const mrz = parseMrzTd1(
    makeMrzTd1({ ...person.zone, expiry: `${Number(TODAY.slice(0, 4)) + 10}-04-03` }),
    TODAY,
  );
  const r = await checkRiderIdentity({
    barcode: person.barcode,
    mrz,
    face,
    fetchFn,
    todayIso: TODAY,
  });
  if (!r.ok) throw new Error(`CHECK_${r.reason}`);
  expect(r.input.cuil).toBe(person.cuil); // derived from the card, not supplied
  const { credential, attestation } = completeRiderKyc({
    input: r.input,
    photo: random(40),
    report: r.report,
    face,
    userKey: core.identity,
    random: core.random,
    todayIso: TODAY,
  });
  await core.vault.save(credential, attestation);
  return loadProfile(core, NOW);
}

async function becomeDriver(core, creds) {
  const r = completeDriverKyc({ creds, todayIso: TODAY, face: FACE_OK });
  expect(r.ok).toBe(true);
  await core.driverStore.save(encodeDriverProfile(r.creds, r.validUntil));
  await core.storage.setDriverEnabled(true);
  await core.storage.update({ payTo: 'juan.perez.mp', mode: 'driver' });
  return loadProfile(core, NOW);
}

const nodeOf = (core, profile, hub, name, env) =>
  new ViajecitoNode({
    identity: core.identity,
    carrier: hub.join(name),
    random,
    kyc: profile.kyc,
    nowSec: () => env.clock.t,
    admission: env.admission(),
  });

describe('verification is part of the trip: nobody travels without having done it', () => {
  it('two people verify themselves on their own phones and then take a whole trip, to a signed receipt', async () => {
    // ---- the two people verify themselves, each on their own phone
    const anaPhone = await newPhone();
    const juanPhone = await newPhone();
    const ana = await verifyPassenger(anaPhone, PEOPLE.ana);
    const juan0 = await verifyPassenger(juanPhone, PEOPLE.juan);
    expect(ana).toMatchObject({ riderVerified: true });
    expect(ana.identity.fullName).toBe('ANA MARIA GOMEZ');
    expect(ana.identity.validUntilIso).toBe(plusYear);
    expect(juan0.riderVerified).toBe(true);
    // Juan is a driver too: a car, with the documents of the person who is verified
    const juan = await becomeDriver(juanPhone, {
      name: 'Juan Pérez',
      vehicleType: 1,
      make: 'Toyota',
      model: 'Corolla',
      plate: 'ab-123-cd',
      licenseClass: 'D1',
      licenseExpires: plusYear,
      vtvExpires: plusYear,
      insuranceExpires: plusYear,
    });
    expect(juan.driverVerified).toBe(true);
    await anaPhone.storage.update({ contacts: [{ name: 'Mama', phone: '+5491155550000' }] });

    // ---- their phones join the network with exactly those identities
    const hub = new MemoryHub();
    const env = makeEnv({ clock: { t: NOW } });
    const riderNode = nodeOf(anaPhone, ana, hub, 'ana', env);
    const driverNode = nodeOf(juanPhone, juan, hub, 'juan', env);
    const now = () => env.clock.t * 1000;
    const rider = new TripController({
      node: riderNode,
      storage: anaPhone.storage,
      settings: () => ({ ...ana.settings, contacts: [{ name: 'Mama', phone: '+5491155550000' }] }),
      nowMs: now,
    });
    const juanSettings = await juanPhone.storage.settings();
    const driver = new TripController({
      node: driverNode,
      storage: juanPhone.storage,
      settings: () => juanSettings,
      nowMs: now,
      driverProfile: juan.driver,
    });
    rider.startRider();
    driver.startDriver();
    const flush = () => hub.flush();

    // ---- the trip
    expect(driver.goOnline()).toEqual({ ok: true });
    expect(rider.requestRide({ pickup: BA, dropoff: DEST })).toEqual({ ok: true });
    flush();
    expect(driver.getState().phase).toBe('REQUEST');
    expect(driver.offer(driver.getState().requests[0].id)).toEqual({ ok: true });
    flush();
    const offer = rider.getState().offers[0];
    // the rider sees the person and the vehicle that were verified and declared
    expect(offer).toMatchObject({
      name: 'JUAN PEREZ',
      plate: 'AB123CD',
      make: 'TOYOTA',
      model: 'COROLLA',
      vehicleType: 1,
    });
    expect(rider.chooseOffer(offer.id)).toEqual({ ok: true });
    flush();
    // each side holds what the OTHER side's phone built when they verified
    expect(rider.getState().trip.counterpart.name).toBe('JUAN PEREZ');
    expect(driver.getState().trip.counterpart.name).toBe('ANA MARIA GOMEZ');
    expect(rider.getState().trip.identityVerified).toBe(true);
    expect(driver.getState().trip.identityVerified).toBe(true);
    expect(driver.proposeFare({ amountPesos: 5000, method: METHOD.CASH })).toMatchObject({
      ok: true,
    });
    flush();
    expect(rider.acceptFare()).toEqual({ ok: true });
    flush();
    driver.submitPin(rider.getState().trip.pin);
    flush();
    expect(rider.confirmBoarding({ plate: 'AB123CD' })).toEqual({ ok: true });
    flush();
    expect(rider.getState().phase).toBe('ACTIVE');
    expect(driver.getState().phase).toBe('ACTIVE');
    rider.claimPayment();
    flush();
    driver.confirmPayment();
    flush();
    rider.end();
    flush();
    expect(rider.getState().phase).toBe('FINISHED');

    // ---- the signed record names the very identities that were verified, as commitments, and nothing else
    const v = verifyRecord(rider.session.exportRecord());
    expect(v.ok).toBe(true);
    expect(v.identity.driverVerifiedByRider.root).toBe(toHex(juan.kyc.credential.root));
    expect(v.identity.riderVerifiedByDriver.root).toBe(toHex(ana.kyc.credential.root));
    expect(v.settlement.status).toBe('PAID');
    await new Promise((r) => setTimeout(r, 0));
    expect((await anaPhone.storage.trips())[0]).toMatchObject({
      role: 'rider',
      settlement: 'PAID',
    });
    expect((await juanPhone.storage.trips())[0]).toMatchObject({
      role: 'driver',
      settlement: 'PAID',
    });
  });

  it('whoever fails a check ends up with no identity at all, so they cannot even join: nothing to skip', async () => {
    const phone = await newPhone();
    // the registry says this CUIL belongs to somebody else
    await expect(
      verifyPassenger(phone, PEOPLE.ana, {
        fetchFn: async (url) =>
          registry(url.replace(PEOPLE.ana.cuil, PEOPLE.ana.cuil)).then((r) =>
            r.ok
              ? {
                  ...r,
                  json: async () => ({
                    results: {
                      identificacion: Number(PEOPLE.ana.cuil),
                      denominacion: 'LOPEZ MARIA',
                    },
                  }),
                }
              : r,
          ),
      }),
    ).rejects.toThrow('CHECK_NAME');
    // the live face did not match the photo on the card
    await expect(
      verifyPassenger(phone, PEOPLE.ana, {
        face: { ok: false, decision: { sameFace: false, real: true } },
      }),
    ).rejects.toThrow('CHECK_FACE_NOT_VERIFIED');
    // the registry has no record of the person
    await expect(
      verifyPassenger(phone, PEOPLE.ana, {
        fetchFn: async () => ({ status: 404, ok: false, json: async () => ({}) }),
      }),
    ).rejects.toThrow('CHECK_NOT_FOUND');
    expect(await phone.vault.load()).toBeNull();
    const profile = await loadProfile(phone, NOW);
    expect(profile.riderVerified).toBe(false);
    expect(profile.caps.canRide).toBe(false);
    // and a node cannot be built without one
    const hub = new MemoryHub();
    const env = makeEnv({ clock: { t: NOW } });
    expect(
      () =>
        new ViajecitoNode({
          identity: phone.identity,
          carrier: hub.join('x'),
          random,
          nowSec: () => NOW,
          admission: env.admission(),
        }),
    ).toThrow(/verified identity/);
  });

  it('a verification expires after a year: then the phone cannot request, offer or accept until it is repeated', async () => {
    const phone = await newPhone();
    const profile = await verifyPassenger(phone, PEOPLE.ana);
    const hub = new MemoryHub();
    // the release registry stays valid for three years here, so that ONLY the identity is what ages
    const env = makeEnv({ clock: { t: NOW }, snapshot: { validForSec: 3 * 365 * 86_400 } });
    const node = nodeOf(phone, profile, hub, 'a', env);
    expect(() => node._requireAllowed()).not.toThrow();
    env.clock.t = NOW + 366 * 86_400;
    expect(() => node.requestRide({ lat: 0, lng: 0 })).toThrow(/KYC_REQUIRED/);
    expect(() => node.offer({}, {})).toThrow(/KYC_REQUIRED/);
    expect(() => node.accept({}, {})).toThrow(/KYC_REQUIRED/);
    expect((await loadProfile(phone, env.clock.t)).riderVerified).toBe(false);
  });

  it('a motorbike driver takes a motorbike trip, and a car driver never hears it', async () => {
    const anaPhone = await newPhone();
    const juanPhone = await newPhone();
    const carPhone = await newPhone();
    const ana = await verifyPassenger(anaPhone, PEOPLE.ana);
    await verifyPassenger(juanPhone, PEOPLE.juan);
    const moto = await becomeDriver(juanPhone, {
      name: 'Juan Pérez',
      vehicleType: 2,
      make: 'Honda',
      model: 'CB 125',
      plate: 'A123BCD',
      licenseClass: 'A.1',
      licenseExpires: plusYear,
      vtvExpires: plusYear,
      insuranceExpires: plusYear,
    });
    expect(moto.driver.creds).toMatchObject({ vehicleType: 2, make: 'HONDA', plate: 'A123BCD' });
    await verifyPassenger(carPhone, { ...PEOPLE.juan });
    const car = await becomeDriver(carPhone, {
      name: 'Juan Pérez',
      vehicleType: 1,
      make: 'Ford',
      model: 'Ka',
      plate: 'AA111BB',
      licenseClass: 'D1',
      licenseExpires: plusYear,
      vtvExpires: plusYear,
      insuranceExpires: plusYear,
    });
    const hub = new MemoryHub();
    const env = makeEnv({ clock: { t: NOW } });
    const now = () => env.clock.t * 1000;
    const mk = async (phone, prof, name, driverProfile) => {
      const settings = await phone.storage.settings();
      const c = new TripController({
        node: nodeOf(phone, prof, hub, name, env),
        storage: phone.storage,
        settings: () => settings,
        nowMs: now,
        driverProfile,
      });
      return c;
    };
    const rider = await mk(anaPhone, ana, 'ana', null);
    const motoDriver = await mk(juanPhone, moto, 'moto', moto.driver);
    const carDriver = await mk(carPhone, car, 'car', car.driver);
    rider.startRider();
    motoDriver.startDriver();
    carDriver.startDriver();
    motoDriver.goOnline();
    carDriver.goOnline();
    expect(rider.requestRide({ pickup: BA, dropoff: DEST, vehicle: 2 })).toEqual({ ok: true });
    hub.flush();
    expect(motoDriver.getState().requests).toHaveLength(1);
    expect(motoDriver.getState().requests[0]).toMatchObject({ vehicle: 2 });
    expect(carDriver.getState().requests).toHaveLength(0);
  });
});
