import { random, T0 } from '../p2p/testkit';
import { newIdentity } from '../p2p/crypto';
import { toHex, utf8 } from '../p2p/bytes';
import {
  Vault,
  attestationHolds,
  namesCompatible,
  makeCuil,
  checkIdentityClaims,
  credentialRoot,
  attestIdentity,
} from '../identity';
import { openCore } from './core';
import { loadProfile } from './profile';
import { AppLock, FREE_ATTEMPTS, lockoutSeconds, pinIsValid, pinIsWeak } from './auth';
import { AppStorage, DEFAULTS } from './storage';
import { capabilities, canOpenSection } from './capabilities';
import { SealedStore } from './sealedStore';
import {
  completeDriverKyc,
  completeRiderKyc,
  decodeDriverProfile,
  encodeDriverProfile,
  validateDriverInput,
} from './kycFlow';

const mem = () => {
  const m = new Map();
  return { m, get: async (k) => m.get(k) ?? null, set: async (k, v) => void m.set(k, v) };
};
const TODAY = '2026-12-21';
const TODAY_DAYS = Math.floor(T0 / 86_400) - 18_262;
const FAST = { N: 16, r: 1, p: 1, dkLen: 32 }; // tiny scrypt cost so tests are fast; the real cost is DEFAULT_PARAMS

describe('unlocking the app on every access', () => {
  const make = () => {
    const clock = { t: T0 };
    return {
      clock,
      lock: new AppLock({ store: mem(), random, nowSec: () => clock.t, params: FAST }),
    };
  };

  it('accepts only a strong 6 digit PIN', async () => {
    expect(pinIsValid('482913')).toBe(true);
    for (const bad of ['12345', '1234567', 'abcdef', '', null, '12 345'])
      expect(pinIsValid(bad)).toBe(false);
    for (const weak of ['000000', '111111', '123456', '654321', '123123'])
      expect(pinIsWeak(weak)).toBe(true);
    const { lock } = make();
    expect(await lock.setupPin('123456')).toEqual({ ok: false, reason: 'WEAK' });
    expect(await lock.setupPin('12ab56')).toEqual({ ok: false, reason: 'FORMAT' });
    expect(await lock.isSetup()).toBe(false);
    expect(await lock.setupPin('482913')).toEqual({ ok: true });
    expect(await lock.isSetup()).toBe(true);
  });

  it('stores only a salted hash, never the PIN', async () => {
    const store = mem();
    const lock = new AppLock({ store, random, nowSec: () => T0, params: FAST });
    await lock.setupPin('482913');
    expect([...store.m.values()].join('')).not.toContain('482913');
  });

  it('verifies the PIN and slows down guessing: free attempts, then waits that double', async () => {
    const { clock, lock } = make();
    await lock.setupPin('482913');
    lock.lock();
    expect(lock.needsUnlock()).toBe(true);
    for (let i = 1; i < FREE_ATTEMPTS; i++)
      expect(await lock.verifyPin('000001')).toMatchObject({ ok: false, reason: 'WRONG' });
    const fifth = await lock.verifyPin('000001');
    expect(fifth).toMatchObject({ ok: false, reason: 'LOCKED_OUT', waitSeconds: 30 });
    // even the RIGHT pin is refused during the wait
    expect(await lock.verifyPin('482913')).toMatchObject({ reason: 'LOCKED_OUT' });
    clock.t += 31;
    expect(await lock.verifyPin('000001')).toMatchObject({ waitSeconds: 60 }); // doubled
    clock.t += 61;
    expect(await lock.verifyPin('482913')).toEqual({ ok: true }); // success resets the counter
    expect(lock.needsUnlock()).toBe(false);
    expect(lockoutSeconds(4)).toBe(0);
    expect(lockoutSeconds(5)).toBe(30);
    expect(lockoutSeconds(60)).toBe(3600);
  });

  it('locks again after the auto-lock time, and sensitive actions can require a very recent unlock', async () => {
    const { clock, lock } = make();
    await lock.setupPin('482913');
    expect(lock.needsUnlock()).toBe(false);
    clock.t += 61;
    expect(lock.needsUnlock()).toBe(true);
    await lock.verifyPin('482913');
    expect(lock.recentlyUnlocked(120)).toBe(true);
    clock.t += 200;
    expect(lock.recentlyUnlocked(120)).toBe(false);
  });

  it('changes the PIN only with the old one, and fails closed when nothing is set up', async () => {
    const { lock } = make();
    expect(await lock.verifyPin('482913')).toEqual({ ok: false, reason: 'NOT_SET' });
    await lock.setupPin('482913');
    expect((await lock.changePin('000001', '739104')).ok).toBe(false);
    expect(await lock.changePin('482913', '739104')).toEqual({ ok: true });
    expect(await lock.verifyPin('482913')).toMatchObject({ ok: false });
    expect(await lock.verifyPin('739104')).toEqual({ ok: true });
  });

  it('treats corrupted storage as "not set up" instead of crashing', async () => {
    const store = mem();
    store.m.set('viajecito.lock.v1', '{not json');
    const lock = new AppLock({ store, random, nowSec: () => T0, params: FAST });
    expect(await lock.isSetup()).toBe(false);
  });
});

describe('settings: a passenger cannot set up collecting money', () => {
  const fresh = () => new AppStorage(mem());

  it('starts as a passenger with sensible defaults', async () => {
    const s = await fresh().settings();
    expect(s).toMatchObject({
      mode: 'rider',
      driverEnabled: false,
      acceptedMethods: [1, 2],
      payTo: '',
      prepayPct: 0, // nothing asked in advance unless the driver decides to
    });
  });

  it('refuses every payout field until the driver verification is complete', async () => {
    const st = fresh();
    for (const patch of [{ payTo: 'juan.perez.mp' }, { acceptedMethods: [1] }, { prepayPct: 30 }]) {
      const r = await st.update(patch);
      expect(r.ok).toBe(false);
      expect(r.errors[0]).toMatch(/^NOT_A_DRIVER:/);
    }
    expect((await st.settings()).payTo).toBe('');
    expect((await st.update({ mode: 'driver' })).errors).toEqual(['DRIVER_NOT_ENABLED']);
    expect((await st.update({ driverEnabled: true })).errors).toEqual([
      'FORBIDDEN_FIELD:driverEnabled',
    ]); // cannot be switched on by a settings patch
  });

  it('allows them to a verified driver, validated, and clears them if driving is turned off', async () => {
    const st = fresh();
    await st.setDriverEnabled(true);
    expect(
      (
        await st.update({
          payTo: 'juan.perez.mp',
          acceptedMethods: [1, 2, 3],
          prepayPct: 30,
          mode: 'driver',
        })
      ).ok,
    ).toBe(true);
    expect((await st.update({ payTo: 'x' })).errors).toEqual(['INVALID:payTo']);
    expect((await st.update({ payTo: '1234567890123456789012' })).ok).toBe(true); // a CBU/CVU
    expect((await st.update({ prepayPct: 0 })).ok).toBe(true);
    expect((await st.update({ prepayPct: -1 })).ok).toBe(false);
    expect((await st.update({ prepayPct: 101 })).ok).toBe(false);
    expect((await st.update({ acceptedMethods: [] })).ok).toBe(false);
    expect((await st.update({ acceptedMethods: [1, 1] })).ok).toBe(false);
    const off = await st.setDriverEnabled(false);
    expect(off).toMatchObject({ mode: 'rider', payTo: '', prepayPct: 0, driverEnabled: false });
  });

  it('is atomic: one bad field saves nothing', async () => {
    const st = fresh();
    const r = await st.update({ displayName: 'Ana', autoLockSeconds: 7 });
    expect(r.ok).toBe(false);
    expect((await st.settings()).displayName).toBe('');
  });

  it('validates places, relays and contacts', async () => {
    const st = fresh();
    const good = {
      savedPlaces: [{ label: 'Casa', lat: -34.6, lng: -58.4 }],
      pinnedRelays: [{ endpoint: 'wss://relay.example.org', operator: 'cd'.repeat(32) }],
      contacts: [{ name: 'Mama', phone: '+5491155550000' }],
    };
    expect((await st.update(good)).ok).toBe(true);
    expect((await st.update({ savedPlaces: [{ label: 'x', lat: 200, lng: 0 }] })).ok).toBe(false);
    expect((await st.update({ trustedVerifiers: ['ab'.repeat(32)] })).errors).toEqual([
      'UNKNOWN_FIELD:trustedVerifiers', // there are no verifiers to trust
    ]);
    expect((await st.update({ pinnedRelays: [{ endpoint: 'ws://plain.example.org' }] })).ok).toBe(
      false,
    );
    expect((await st.update({ contacts: [{ name: 'Mama', phone: '1155' }] })).ok).toBe(false);
    expect((await st.update({ wallet: { address: '0x123' } })).ok).toBe(false);
    expect((await st.update({ nonsense: 1 })).errors).toEqual(['UNKNOWN_FIELD:nonsense']);
  });

  it('survives corrupted storage and keeps a bounded trip history', async () => {
    const store = mem();
    store.m.set('viajecito.settings.v1', '[[[');
    store.m.set('viajecito.trips.v1', 'oops');
    const st = new AppStorage(store);
    expect(await st.settings()).toEqual(DEFAULTS);
    expect(await st.trips()).toEqual([]);
    for (let i = 0; i < 120; i++) await st.addTrip({ n: i });
    expect(await st.trips()).toHaveLength(100);
  });
});

describe('capabilities: one app, two profiles', () => {
  const caps = (o) =>
    capabilities({
      settings: { ...DEFAULTS, ...o.settings },
      riderVerified: o.rider,
      driverVerified: o.driver,
    });

  it('an unverified person can do nothing yet', () => {
    expect(caps({ rider: false, driver: false })).toMatchObject({
      canRide: false,
      canDrive: false,
      canCollect: false,
      canBecomeDriver: false,
    });
  });

  it('a verified passenger can ride, can become a driver, and cannot collect', () => {
    const c = caps({ rider: true, driver: false });
    expect(c).toMatchObject({
      canRide: true,
      canDrive: false,
      canBecomeDriver: true,
      canCollect: false,
      modes: ['rider'],
      mode: 'rider',
    });
    expect(canOpenSection(c, 'paymentMethods')).toBe(true);
    expect(canOpenSection(c, 'payouts')).toBe(false); // a passenger has no payouts section
    expect(canOpenSection(c, 'vehicle')).toBe(false);
  });

  it('a driver switches between profiles, and only the driver profile collects and has payouts', () => {
    const asRider = caps({
      rider: true,
      driver: true,
      settings: { driverEnabled: true, mode: 'rider' },
    });
    expect(asRider).toMatchObject({
      canDrive: true,
      modes: ['rider', 'driver'],
      mode: 'rider',
      canCollect: false,
    });
    expect(canOpenSection(asRider, 'payouts')).toBe(false);
    const asDriver = caps({
      rider: true,
      driver: true,
      settings: { driverEnabled: true, mode: 'driver' },
    });
    expect(asDriver).toMatchObject({ mode: 'driver', canCollect: true });
    expect(canOpenSection(asDriver, 'payouts')).toBe(true);
    expect(canOpenSection(asDriver, 'paymentMethods')).toBe(false); // the driver profile manages payouts, not how it pays
  });

  it('driving requires the passenger verification FIRST, and a stored "driver" mode without it is ignored', () => {
    expect(
      caps({ rider: false, driver: true, settings: { driverEnabled: true, mode: 'driver' } }),
    ).toMatchObject({ canDrive: false, mode: 'rider' });
    expect(
      caps({ rider: true, driver: false, settings: { driverEnabled: true, mode: 'driver' } }),
    ).toMatchObject({ canDrive: false, mode: 'rider' });
  });
});

describe('passenger verification: the phone checks, the person signs their own statement', () => {
  const userKey = newIdentity(random);
  const INPUT = {
    cuil: makeCuil('30123456', 'F'),
    documentNumber: '30123456',
    surname: 'Gomez',
    givenNames: 'Ana Maria',
    birthDate: '1990-05-10',
    sex: 'F',
  };
  const PHOTO = utf8('face photo bytes');
  const reportFor = (input) =>
    checkIdentityClaims(input, {
      bcra: { status: 'FOUND', denominacion: `${input.surname} ${input.givenNames}`.toUpperCase() },
      dni: {
        documentNumber: input.documentNumber,
        sex: input.sex,
        surname: input.surname,
        givenNames: input.givenNames,
        birthDate: input.birthDate,
      },
    });
  const args = (over = {}) => ({
    input: INPUT,
    photo: PHOTO,
    report: reportFor(INPUT),
    face: { ok: true },
    userKey,
    random,
    todayIso: TODAY,
    ...over,
  });

  it('builds the credential on the phone, signed by the person, saved encrypted and valid for a year', async () => {
    const { credential, attestation } = completeRiderKyc(args());
    expect(attestationHolds(attestation, userKey.pub, credential.root, TODAY_DAYS)).toBe(true);
    // a year, and not a day more
    expect(attestationHolds(attestation, userKey.pub, credential.root, TODAY_DAYS + 365)).toBe(
      true,
    );
    expect(attestationHolds(attestation, userKey.pub, credential.root, TODAY_DAYS + 366)).toBe(
      false,
    );
    // nobody else's key can claim it
    expect(
      attestationHolds(attestation, newIdentity(random).pub, credential.root, TODAY_DAYS),
    ).toBe(false);
    const vault = new Vault({ keyStore: mem(), dataStore: mem(), random });
    await vault.save(credential, attestation);
    const back = await vault.load();
    expect(back.attestation.validUntil).toBe(attestation.validUntil);
    expect(toHex(back.credential.root)).toBe(toHex(credential.root));
  });

  it('refuses to build anything unless ALL the checks passed for exactly these data, face included', () => {
    expect(() => completeRiderKyc(args({ report: undefined }))).toThrow('CLAIMS_NOT_VERIFIED');
    const failed = checkIdentityClaims(INPUT, { bcra: { status: 'NOT_FOUND' }, dni: null });
    expect(() => completeRiderKyc(args({ report: failed }))).toThrow('CLAIMS_NOT_VERIFIED');
    // the data were changed after the checks ran
    expect(() => completeRiderKyc(args({ input: { ...INPUT, surname: 'Otra' } }))).toThrow(
      'CLAIMS_CHANGED',
    );
    // the face did not match, was not checked, or the check says nothing
    for (const face of [undefined, null, { ok: false }, {}])
      expect(() => completeRiderKyc(args({ face }))).toThrow('FACE_NOT_VERIFIED');
    expect(() =>
      completeRiderKyc(args({ input: { ...INPUT, birthDate: '2999-01-01' } })),
    ).toThrow();
  });

  it('a different person cannot reuse the credential: the statement is bound to the key that signed it', () => {
    const a = completeRiderKyc(args());
    expect(
      attestationHolds(a.attestation, newIdentity(random).pub, a.credential.root, TODAY_DAYS),
    ).toBe(false);
  });
});

describe('driver verification on top of the passenger identity', () => {
  const CREDS = {
    name: 'Juan Pérez',
    vehicleType: 1,
    make: ' toyota ',
    model: 'corolla  xei',
    plate: 'ab-123-cd',
    licenseClass: 'd1',
    licenseExpires: '2027-12-31',
    vtvExpires: '2027-06-30',
    insuranceExpires: '2027-03-31',
  };

  it('declared documents are accepted and normalised, and the profile is saved sealed', async () => {
    const r = completeDriverKyc({ creds: CREDS, todayIso: TODAY, face: { ok: true } });
    expect(r.ok).toBe(true);
    expect(r.creds).toMatchObject({
      name: 'JUAN PEREZ',
      plate: 'AB123CD',
      licenseClass: 'D1',
      vehicleType: 1,
      make: 'TOYOTA',
      model: 'COROLLA XEI',
    });
    expect(r.validUntil).toBe(TODAY_DAYS + 365);
    const sealed = new SealedStore({ keyStore: mem(), dataStore: mem(), random, name: 'driver' });
    await sealed.save(encodeDriverProfile(r.creds, r.validUntil));
    const back = decodeDriverProfile(await sealed.load());
    expect(back.creds).toEqual(r.creds);
    expect(back.validUntil).toBe(r.validUntil);
  });

  it('rejects documents that are not valid for professional driving, before anything is sent', () => {
    const bad = (o) => validateDriverInput({ ...CREDS, ...o }, TODAY);
    expect(bad({})).toEqual([]);
    expect(bad({ licenseClass: 'B1' })).toContain('LICENSE_CLASS');
    // a motorbike driver: class A and a motorbike plate
    const moto = { vehicleType: 2, make: 'Honda', model: 'CB 125' };
    expect(bad({ ...moto, licenseClass: 'A.1.2', plate: '123ABC' })).toEqual([]);
    expect(bad({ ...moto, licenseClass: 'A1', plate: 'A123BCD' })).toEqual([]);
    expect(bad({ ...moto, licenseClass: 'D1', plate: '123ABC' })).toContain('LICENSE_CLASS'); // a car licence is not a motorbike licence
    expect(bad({ ...moto, licenseClass: 'A1' })).toContain('PLATE'); // a car plate on a motorbike
    expect(bad({ licenseClass: 'A1', plate: 'A123BCD' })).toEqual(
      expect.arrayContaining(['LICENSE_CLASS', 'PLATE']),
    ); // a car with motorbike papers
    expect(bad({ licenseClass: 'C' })).toContain('LICENSE_CLASS');
    expect(bad({ vehicleType: 3 })).toContain('VEHICLE_TYPE');
    expect(bad({ vehicleType: undefined })).toContain('VEHICLE_TYPE');
    expect(bad({ make: '' })).toContain('MAKE');
    expect(bad({ model: 'x'.repeat(30) })).toContain('MODEL');
    expect(bad({ plate: '12' })).toContain('PLATE');
    expect(bad({ vtvExpires: '2026-12-20' })).toContain('VTV_EXPIRED');
    expect(bad({ insuranceExpires: '2026-01-01' })).toContain('INSURANCE_EXPIRED');
    expect(bad({ licenseExpires: 'ayer' })).toContain('LICENSE_EXPIRED');
    expect(
      completeDriverKyc({ creds: { ...CREDS, licenseClass: 'B1' }, todayIso: TODAY }).problems,
    ).toEqual(['LICENSE_CLASS']);
  });

  it('refuses unless the licence photo and the live face matched the verified person', () => {
    const args = { creds: CREDS, todayIso: TODAY };
    expect(completeDriverKyc(args)).toEqual({ ok: false, problems: ['FACE_NOT_VERIFIED'] });
    expect(completeDriverKyc({ ...args, face: { ok: false } })).toEqual({
      ok: false,
      problems: ['FACE_NOT_VERIFIED'],
    });
    expect(completeDriverKyc({ ...args, face: { ok: true } }).ok).toBe(true);
  });

  it('an old or damaged driver profile is not read (it is verified again), never half read', () => {
    expect(() => decodeDriverProfile(Uint8Array.of(1, 2, 3))).toThrow();
    expect(() => decodeDriverProfile(Uint8Array.of(2))).toThrow(/version/);
  });

  it('the name on the documents must be the verified person (early feedback; riders re-check at pickup)', () => {
    expect(namesCompatible('JUAN PEREZ', 'Juan Pérez')).toBe(true);
    expect(namesCompatible('JUAN PEREZ', 'Carlos Lopez')).toBe(false);
  });

  it('the sealed store returns nothing if the data was altered', async () => {
    const dataStore = mem();
    const s = new SealedStore({ keyStore: mem(), dataStore, random, name: 'x' });
    await s.save(utf8('hello'));
    expect(new TextDecoder().decode(await s.load())).toBe('hello');
    const k = 'viajecito.sealed.x';
    const v = dataStore.m.get(k);
    dataStore.m.set(k, v.slice(0, 30) + (v[30] === 'a' ? 'b' : 'a') + v.slice(31));
    expect(await s.load()).toBeNull();
  });
});

describe('credentials from before the CUIL checks', () => {
  it('are not treated as verified and are not reused for renewal', async () => {
    const mem = () => {
      const m = new Map();
      return { get: async (k) => m.get(k) ?? null, set: async (k, v) => void m.set(k, v) };
    };
    const core = await openCore({
      store: mem(),
      bigStore: mem(),
      random,
      nowSec: () => Math.floor(Date.now() / 1000),
    });
    const fields = [
      'DNI',
      '30123456',
      'GOMEZ',
      'ANA',
      '1990-05-10',
      'F',
      '2008-05-10',
      'ab'.repeat(32),
    ];
    const masterSalt = random(32);
    const credential = {
      fields,
      masterSalt,
      photo: utf8('x'),
      root: credentialRoot(fields, masterSalt),
    };
    const att = attestIdentity(core.identity, credential.root, '2099-01-01');
    await core.vault.save(credential, att);
    const p = await loadProfile(core, core.nowSec());
    expect(p.riderVerified).toBe(false);
    expect(p.kyc).toBeNull();
  });
});

describe('driver documents that run out', () => {
  const { driverStatus } = require('./driverStatus');
  const D = (iso) => require('../p2p/codec').isoToDays(iso);
  const creds = (over = {}) => ({
    licenseExpires: '2027-06-01',
    vtvExpires: '2027-06-01',
    insuranceExpires: '2027-06-01',
    ...over,
  });
  const profile = (over = {}, validUntil = D('2027-03-01')) => ({ creds: creds(over), validUntil });

  it('is ready while everything is in date, and warns 30 days before', () => {
    const ok = driverStatus(profile(), '2026-12-22');
    expect(ok).toMatchObject({ ready: true, expired: [], soon: [] });
    const soon = driverStatus(profile({ vtvExpires: '2027-01-10' }), '2026-12-22');
    expect(soon.ready).toBe(true);
    expect(soon.soon).toEqual(['vtvExpires']);
    expect(soon.docs.find((d) => d.key === 'vtvExpires')).toMatchObject({
      daysLeft: 19,
      state: 'SOON',
    });
  });

  it('is not ready when a document expired or the checks themselves did, and a document is valid through its last day', () => {
    expect(driverStatus(profile({ insuranceExpires: '2026-12-21' }), '2026-12-22')).toMatchObject({
      ready: false,
      expired: ['insuranceExpires'],
    });
    expect(driverStatus(profile({ licenseExpires: '2026-12-22' }), '2026-12-22').ready).toBe(true);
    expect(driverStatus(profile({}, D('2026-12-01')), '2026-12-22')).toMatchObject({
      ready: false,
      checksValid: false,
      expired: [],
    });
    expect(driverStatus(profile({ vtvExpires: 'nonsense' }), '2026-12-22').expired).toEqual([
      'vtvExpires',
    ]);
    expect(driverStatus(null, '2026-12-22')).toBeNull();
  });
});
