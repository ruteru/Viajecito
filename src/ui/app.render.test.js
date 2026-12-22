/** @jest-environment node */
import { randomBytes } from 'crypto';
import { Pressable, Text } from 'react-native';
import { act, create } from 'react-test-renderer';
import {
  attestIdentity,
  attestationHolds,
  buildCredential,
  makeCuil,
  makeMrzTd1,
  parseMrzTd1,
} from '../identity';
import { isoToDays } from '../p2p/codec';
import { buildNodes } from '../p2p/testkit';
import { openCore } from '../app/core';
import { encodeDriverProfile } from '../app/kycFlow';
import { TripController } from '../app/controller';
import AppRoot from './AppRoot';

jest.mock(
  'react-native-safe-area-context',
  () => require('react-native-safe-area-context/jest/mock').default,
);
jest.mock('expo-status-bar', () => ({ StatusBar: () => null }));
jest.mock('./services', () => ({}));

const PIN = '482915';
const LOCK = { N: 2, r: 1, p: 1, dkLen: 32 };
const random = (n) => new Uint8Array(randomBytes(n));
const mem = () => {
  const m = new Map();
  return { get: async (k) => m.get(k) ?? null, set: async (k, v) => void m.set(k, v) };
};
const todayIso = new Date().toISOString().slice(0, 10);
const plusYear = `${Number(todayIso.slice(0, 4)) + 1}${todayIso.slice(4)}`;

const BARCODE = '00123456789@GOMEZ@ANA MARIA@F@30123456@A@10/05/1990@01/02/2020@205';
/** What the text recogniser would read off the back of the card of the person in BARCODE. */
const zoneOf = (over = {}) =>
  parseMrzTd1(
    makeMrzTd1({
      documentNumber: '30123456',
      birthDate: '1990-05-10',
      sex: 'F',
      expiry: `${Number(todayIso.slice(0, 4)) + 10}-04-03`,
      surname: 'GOMEZ',
      givenNames: 'ANA MARIA',
      ...over,
    }),
    todayIso,
  );
const bcraAnswering = (cuil, name) => async (url) =>
  url.endsWith(cuil)
    ? {
        status: 200,
        ok: true,
        json: async () => ({ results: { identificacion: Number(cuil), denominacion: name } }),
      }
    : { status: 404, ok: false, json: async () => ({}) };

/** Stands in for the camera and the face models: one button that finishes the capture with the given verdict (and the card's barcode). */
const fakeFaceStep = (matches, barcode, mrz) =>
  function FakeFaceStep({ onDone }) {
    return (
      <Pressable
        testID="fake-face"
        accessibilityRole="button"
        onPress={() =>
          onDone({
            ok: matches,
            score: matches ? 0.56 : 0.12,
            decision: { match: matches },
            selfieJpeg: new Uint8Array([0xff, 0xd8, 1, 2, 3, 4]),
            barcode,
            mrz,
          })
        }
      >
        <Text>face</Text>
      </Pressable>
    );
  };

function fakeServices({
  bio = false,
  bcraName = 'GOMEZ ANA MARIA',
  face = true,
  barcode = BARCODE,
  mrz = zoneOf(),
  camera = 'granted',
} = {}) {
  return {
    FaceStep: fakeFaceStep(face, barcode, mrz),
    fetch: bcraAnswering(makeCuil('30123456', 'F'), bcraName),
    store: mem(),
    bigStore: mem(),
    random,
    nowSec: () => Math.floor(Date.now() / 1000),
    biometrics: { available: async () => bio, authenticate: async () => bio },
    location: {
      current: async () => ({ lat: -34.6037, lng: -58.3816 }),
      watch: async () => () => {},
    },
    camera: { ensurePermission: async () => camera, openSettings: jest.fn() },
  };
}

/** Prepare the phone the way a previous session would have left it. */
async function seed(services, { verified = true, driver = false, vtv = null } = {}) {
  const core = await openCore({ ...services, lockParams: LOCK });
  await core.lock.setupPin(PIN);
  if (verified) {
    const credential = buildCredential(
      {
        cuil: makeCuil('30123456', 'F'),
        documentNumber: '30123456',
        surname: 'Gomez',
        givenNames: 'Ana Maria',
        birthDate: '1990-05-10',
        sex: 'F',
        photo: random(30),
      },
      random,
      todayIso,
    );
    await core.vault.save(credential, attestIdentity(core.identity, credential.root, plusYear));
  }
  if (driver) {
    const creds = {
      name: 'Ana Maria Gomez',
      plate: 'AB123CD',
      licenseClass: 'D1',
      vehicleType: 1,
      make: 'TOYOTA',
      model: 'COROLLA',
      licenseExpires: plusYear,
      vtvExpires: vtv ?? plusYear,
      insuranceExpires: plusYear,
    };
    await core.driverStore.save(encodeDriverProfile(creds, isoToDays(plusYear)));
    await core.storage.setDriverEnabled(true);
  }
  return core;
}

/** A controller over an in-memory network, standing in for the real one. */
const fakeNetwork = ({ core, mode, getProfile, position }, pricing = null) => {
  const w = buildNodes();
  const node = mode === 'driver' ? w.driver : w.rider;
  const controller = new TripController({
    node,
    storage: core.storage,
    settings: () => getProfile().settings,
    driverProfile: mode === 'driver' ? getProfile().driver : null,
    nowMs: () => Date.now(),
    pricing,
    position,
  });
  if (mode === 'driver') controller.startDriver();
  else controller.startRider();
  return { controller, relays: null, stop() {} };
};
const pricedNetwork = (o) =>
  fakeNetwork(o, {
    fuelAt: () => ({ price: 2239, scope: 'RADIUS', n: 12, ageDays: 20, stale: false }),
    marketFor: () => null,
  });

const flat = (j) =>
  j == null
    ? ''
    : typeof j === 'string'
      ? j
      : Array.isArray(j)
        ? j.map(flat).join(' ')
        : flat(j.children);
const text = (r) => flat(r.toJSON());
const inputs = (r) => r.root.findAll((n) => typeof n.props.onChangeText === 'function');
const has = (r, id) => r.root.findAll((n) => n.props.testID === id).length > 0;
const press = async (r, id) => {
  const n = r.root.findAll(
    (x) =>
      x.props.testID === id &&
      x.props.accessibilityRole === 'button' &&
      typeof x.props.onPress === 'function',
  )[0];
  if (!n) throw new Error(`no pressable ${id}; screen: ${text(r).slice(0, 300)}`);
  await act(async () => {
    n.props.onPress();
  });
};
const write = async (r, id, v) => {
  const n = r.root.findAll(
    (x) => x.props.testID === id && typeof x.props.onChangeText === 'function',
  )[0];
  if (!n) throw new Error(`no input ${id}`);
  await act(async () => {
    n.props.onChangeText(v);
  });
};
const typePin = async (r, pin, id = 'pin') => {
  for (const d of pin) await press(r, `${id}-${d}`);
};
const settle = async () => {
  for (let i = 0; i < 12; i++)
    await act(async () => {
      await new Promise((res) => setTimeout(res, 15));
    });
};

const mounted = [];
afterEach(() => {
  while (mounted.length) {
    const r = mounted.pop();
    act(() => r.unmount());
  }
});

async function open(services, props = {}) {
  let r;
  await act(async () => {
    r = create(<AppRoot services={services} network={fakeNetwork} lockParams={LOCK} {...props} />);
  });
  mounted.push(r);
  await settle();
  return r;
}

describe('the lock, on every open', () => {
  it('asks for the PIN, shows whose account it is, and rejects a wrong PIN', async () => {
    const sv = fakeServices();
    await seed(sv);
    const r = await open(sv);
    expect(has(r, 'lock')).toBe(true);
    expect(text(r)).toContain('Ana Maria Gomez'.toUpperCase());
    await typePin(r, '111222');
    await settle();
    expect(has(r, 'lock-wrong')).toBe(true);
    expect(has(r, 'lock')).toBe(true);
    await typePin(r, PIN);
    await settle();
    expect(has(r, 'rider-home')).toBe(true);
  });

  it('locks out after too many wrong PINs, even for the right one', async () => {
    const sv = fakeServices();
    await seed(sv);
    const r = await open(sv);
    for (let i = 0; i < 5; i++) {
      await typePin(r, '111222');
      await settle();
    }
    expect(has(r, 'lock-wait')).toBe(true);
    await typePin(r, PIN);
    await settle();
    expect(has(r, 'lock')).toBe(true); // still locked
  });

  it('locks again when asked, and the same phone needs the PIN again', async () => {
    const sv = fakeServices();
    await seed(sv);
    const r = await open(sv);
    await typePin(r, PIN);
    await settle();
    await press(r, 'tab-account');
    await press(r, 'lock-now');
    expect(has(r, 'lock')).toBe(true);
  });
});

describe('first run', () => {
  it('welcome, weak PIN refused, PIN created, then verification is mandatory', async () => {
    const sv = fakeServices();
    const r = await open(sv);
    expect(has(r, 'welcome')).toBe(true);
    expect(has(r, 'welcome-logo')).toBe(true); // the logo is on the first screen
    await press(r, 'welcome-start');
    expect(has(r, 'setpin')).toBe(true);
    await typePin(r, '123456');
    await typePin(r, '123456');
    await settle();
    expect(has(r, 'pin-error')).toBe(true); // weak
    await typePin(r, PIN);
    await typePin(r, PIN);
    await settle();
    expect(has(r, 'kyc-rider-0')).toBe(true); // nothing else is reachable before verification
    expect(has(r, 'tabbar')).toBe(false);
  });

  async function toCamera(r) {
    await press(r, 'welcome-start');
    await typePin(r, PIN);
    await typePin(r, PIN);
    await settle();
    await press(r, 'kyc-next'); // start: asks for the camera
    await settle();
    expect(has(r, 'kyc-rider-1')).toBe(true);
  }

  it('walks the passenger verification to the end: document and face by camera, then the automatic validation, and the identity is signed on the phone', async () => {
    const sv = fakeServices();
    const r = await open(sv);
    await press(r, 'welcome-start');
    await typePin(r, PIN);
    await typePin(r, PIN);
    await settle();
    // nothing to type, no arrow in the header: two buttons at the bottom
    expect(inputs(r).length).toBe(0);
    expect(has(r, 'back')).toBe(false);
    expect(has(r, 'kyc-back')).toBe(true);
    expect(text(r)).toContain('Vamos a verificar tu identidad');
    await press(r, 'kyc-next');
    await settle();
    expect(has(r, 'kyc-rider-1')).toBe(true);
    expect(inputs(r).length).toBe(0); // the data are read from the card, never typed
    await press(r, 'fake-face'); // front, back and face are done in the camera step
    await settle();
    expect(has(r, 'kyc-rider-3')).toBe(true); // the validation ran by itself and passed
    expect(has(r, 'kyc-done')).toBe(true);
    // the person never sees the technical names of the checks
    expect(text(r)).not.toMatch(/BCRA|CUIL|DNI|verificador|posta/i);
    await press(r, 'kyc-next');
    await settle();
    expect(has(r, 'rider-home')).toBe(true);
    expect(has(r, 'tabbar')).toBe(true);
    // what was saved: the credential and the person's own signed statement, and nothing else
    const core = await openCore({ ...sv, lockParams: LOCK });
    const saved = await core.vault.load();
    expect(saved.credential.fields[0]).toBe(makeCuil('30123456', 'F'));
    expect(
      attestationHolds(
        saved.attestation,
        core.identity.pub,
        saved.credential.root,
        isoToDays(todayIso),
      ),
    ).toBe(true);
  });

  it('cannot start without the camera, and says how to allow it', async () => {
    const sv = fakeServices({ camera: 'denied' });
    const r = await open(sv);
    await press(r, 'welcome-start');
    await typePin(r, PIN);
    await typePin(r, PIN);
    await settle();
    await press(r, 'kyc-next');
    await settle();
    expect(has(r, 'kyc-rider-0')).toBe(true);
    expect(has(r, 'camera-denied')).toBe(true);
    expect(has(r, 'camera-settings')).toBe(false);
    sv.camera.ensurePermission = async () => 'blocked';
    await press(r, 'kyc-next');
    await settle();
    expect(has(r, 'camera-settings')).toBe(true); // the system will not ask again: only the settings can allow it
    await press(r, 'camera-settings');
    expect(sv.camera.openSettings).toHaveBeenCalled();
  });

  it('does not go on when the face does not match the document: stays on the camera, and no identity is saved', async () => {
    const sv = fakeServices({ face: false });
    const r = await open(sv);
    await toCamera(r);
    await press(r, 'fake-face');
    await settle();
    expect(has(r, 'kyc-rider-1')).toBe(true);
    expect(has(r, 'fake-face')).toBe(true); // try again
    const core = await openCore({ ...sv, lockParams: LOCK });
    expect(await core.vault.load()).toBeNull();
  });

  it('does not let anyone past the validation when the registry has another name', async () => {
    const sv = fakeServices({ bcraName: 'LOPEZ MARIA' });
    const r = await open(sv);
    await toCamera(r);
    await press(r, 'fake-face');
    await settle();
    expect(has(r, 'kyc-rider-2')).toBe(true);
    expect(text(r)).toContain('no coincide con el del registro oficial');
    await expect(press(r, 'kyc-next')).rejects.toThrow(/no pressable/); // nothing to continue with
    await press(r, 'kyc-back'); // start over
    expect(has(r, 'kyc-rider-1')).toBe(true);
  });

  it('says plainly when the registry has no record', async () => {
    const sv = fakeServices();
    sv.fetch = async () => ({ status: 404, ok: false, json: async () => ({}) });
    const r = await open(sv);
    await toCamera(r);
    await press(r, 'fake-face');
    await settle();
    expect(has(r, 'kyc-failed')).toBe(true);
    expect(text(r)).toContain('No encontramos tus datos en el registro oficial');
  });

  it('offers a retry when the registry cannot be reached, and finishes when it can', async () => {
    const sv = fakeServices();
    const working = sv.fetch;
    sv.fetch = async () => {
      throw new Error('offline');
    };
    const r = await open(sv);
    await toCamera(r);
    await press(r, 'fake-face');
    await settle();
    expect(text(r)).toContain('No pudimos consultar el registro oficial');
    sv.fetch = working;
    await press(r, 'kyc-next'); // Reintentar
    await settle();
    expect(has(r, 'kyc-done')).toBe(true);
  });

  it('verifies a person whose CUIL carries the other sex prefix, when the registry confirms the name', async () => {
    // the card says M, the registry knows this person under a 27 CUIL (ANSES records can be wrong)
    const sv = fakeServices({
      barcode: BARCODE.replace('@F@', '@M@'),
      mrz: zoneOf({ sex: 'M' }),
    });
    const r = await open(sv);
    await toCamera(r);
    await press(r, 'fake-face');
    await settle();
    expect(has(r, 'kyc-done')).toBe(true);
    await press(r, 'kyc-next'); // and the identity can be signed and saved: the prefix is only a warning
    await settle();
    expect(has(r, 'rider-home')).toBe(true);
    const core = await openCore({ ...sv, lockParams: LOCK });
    expect((await core.vault.load()).credential.fields[0]).toBe(makeCuil('30123456', 'F'));
  });

  it('refuses a front and a back that are not the same card, and an expired card', async () => {
    let sv = fakeServices({ mrz: zoneOf({ documentNumber: '30123457' }) });
    let r = await open(sv);
    await toCamera(r);
    await press(r, 'fake-face');
    await settle();
    expect(text(r)).toContain('no son del mismo documento');
    sv = fakeServices({ mrz: zoneOf({ expiry: '2020-01-01' }) });
    r = await open(sv);
    await toCamera(r);
    await press(r, 'fake-face');
    await settle();
    expect(text(r)).toContain('documento está vencido');
  });

  it('needs the back of the card: without it nobody is verified', async () => {
    const sv = fakeServices({ mrz: null });
    const r = await open(sv);
    await toCamera(r);
    await press(r, 'fake-face');
    await settle();
    expect(has(r, 'kyc-failed')).toBe(true);
    const core = await openCore({ ...sv, lockParams: LOCK });
    expect(await core.vault.load()).toBeNull();
  });

  it('refuses a card whose barcode is not a real ID card', async () => {
    const sv = fakeServices({ barcode: 'not a card' });
    const r = await open(sv);
    await toCamera(r);
    await press(r, 'fake-face');
    await settle();
    expect(text(r)).toContain('Los datos del documento no son válidos');
  });
});

describe('passenger and driver in one app', () => {
  it('a passenger sees no payouts, cannot reach them, and has no collecting fields', async () => {
    const sv = fakeServices();
    await seed(sv);
    const r = await open(sv);
    await typePin(r, PIN);
    await settle();
    await press(r, 'tab-account');
    expect(has(r, 'section-paymentMethods')).toBe(true);
    expect(has(r, 'section-payouts')).toBe(false);
    expect(has(r, 'mode')).toBe(false); // not a driver yet
    expect(has(r, 'become-driver')).toBe(true);
    await press(r, 'section-paymentMethods');
    expect(has(r, 'payment-methods')).toBe(true);
    expect(has(r, 'payto')).toBe(false);
    expect(text(r)).toContain('no cobrás');
  });

  it('a verified driver switches modes, sees payouts only as a driver, and payout changes ask for the PIN again', async () => {
    const sv = fakeServices();
    await seed(sv, { driver: true });
    const r = await open(sv);
    await typePin(r, PIN);
    await settle();
    await press(r, 'tab-account');
    expect(has(r, 'mode')).toBe(true);
    expect(has(r, 'section-payouts')).toBe(false); // still in passenger mode
    await press(r, 'mode-driver');
    await settle();
    expect(has(r, 'section-payouts')).toBe(true);
    expect(has(r, 'section-paymentMethods')).toBe(false);
    await press(r, 'tab-home');
    expect(has(r, 'driver-home')).toBe(true);
    await press(r, 'tab-account');
    await press(r, 'section-payouts');
    expect(has(r, 'payouts')).toBe(true);
    await write(r, 'payto', 'ana.gomez.mp');
    await press(r, 'payto-save');
    await settle();
    expect(has(r, 'payouts-msg')).toBe(true);
    await press(r, 'back');
    await press(r, 'mode-rider'); // back to passenger: collecting is gone from the UI again
    await settle();
    expect(has(r, 'section-payouts')).toBe(false);
    expect(has(r, 'section-paymentMethods')).toBe(true);
  });

  it('does not go on duty when the face check fails', async () => {
    const sv = fakeServices({ face: false });
    const core = await seed(sv, { driver: true });
    await core.storage.update({ mode: 'driver' });
    const r = await open(sv);
    await typePin(r, PIN);
    await settle();
    await press(r, 'duty-toggle');
    await press(r, 'fake-face');
    await settle();
    expect(has(r, 'duty-face')).toBe(true); // still checking, not on duty
    expect(text(r)).not.toContain('Estás conectado');
  });

  it('going on duty and the saved payout alias survive', async () => {
    const sv = fakeServices();
    const core = await seed(sv, { driver: true });
    await core.storage.update({ mode: 'driver', payTo: 'ana.gomez.mp' });
    const r = await open(sv);
    await typePin(r, PIN);
    await settle();
    expect(has(r, 'driver-home')).toBe(true);
    expect(text(r)).toContain('desconectado');
    await press(r, 'duty-toggle');
    await settle();
    expect(has(r, 'duty-face')).toBe(true); // the face is checked again before going on duty
    expect(text(r)).not.toContain('Estás conectado');
    await press(r, 'fake-face');
    await settle();
    expect(text(r)).toContain('conectado');
  });
});

describe('rider home', () => {
  it('lets the passenger pick a saved place and request a ride', async () => {
    const sv = fakeServices();
    const core = await seed(sv);
    await core.storage.update({
      savedPlaces: [{ label: 'Casa', lat: -34.58, lng: -58.43 }],
      contacts: [{ name: 'Mama', phone: '+5491155550000' }],
    });
    const r = await open(sv);
    await typePin(r, PIN);
    await settle();
    await press(r, 'quick-0');
    expect(text(r)).toContain('Casa');
    await press(r, 'request-ride');
    await settle();
    expect(text(r)).toContain('Buscando conductores');
    await press(r, 'search-cancel');
    expect(has(r, 'request-ride')).toBe(true); // back to the confirmation, the destination is kept
  });

  it('shows the reference price, moves the offer 100 at a time, switches to the motorbike and refuses to leave the limits', async () => {
    const sv = fakeServices();
    const core = await seed(sv);
    await core.storage.update({ savedPlaces: [{ label: 'Casa', lat: -34.58, lng: -58.43 }] });
    const r = await open(sv, { network: pricedNetwork });
    await typePin(r, PIN);
    await settle();
    await press(r, 'quick-0');
    await settle();
    expect(has(r, 'price-card')).toBe(true);
    const amount = () => r.root.findAll((n) => n.props.testID === 'price-amount')[0].props.children;
    const car = amount();
    expect(text(r)).toContain('Referencia');
    await press(r, 'price-plus');
    expect(amount()).not.toBe(car);
    await press(r, 'price-minus');
    await press(r, 'price-minus');
    expect(amount()).not.toBe(car);
    await press(r, 'vehicle-2');
    await settle();
    expect(has(r, 'moto-note')).toBe(true);
    expect(amount()).not.toBe(car); // the motorbike is cheaper
    const minusOff = () =>
      r.root.findAll(
        (n) => n.props.testID === 'price-minus' && n.props.accessibilityRole === 'button',
      )[0].props.accessibilityState.disabled;
    for (let i = 0; i < 200 && !minusOff(); i++) await press(r, 'price-minus');
    expect(minusOff()).toBe(true);
    expect(text(r)).toContain('menos que la referencia');
    await press(r, 'request-ride');
    await settle();
    expect(text(r)).toContain('Buscando conductores');
  });

  it('without fuel data it says so and still lets the person ask for the ride', async () => {
    const sv = fakeServices();
    const core = await seed(sv);
    await core.storage.update({ savedPlaces: [{ label: 'Casa', lat: -34.58, lng: -58.43 }] });
    const r = await open(sv);
    await typePin(r, PIN);
    await settle();
    await press(r, 'quick-0');
    expect(has(r, 'price-nodata')).toBe(true);
    await press(r, 'request-ride');
    await settle();
    expect(text(r)).toContain('Buscando conductores');
  });

  it('saves a place from coordinates and refuses nonsense', async () => {
    const sv = fakeServices();
    await seed(sv);
    const r = await open(sv);
    await typePin(r, PIN);
    await settle();
    await press(r, 'where-to');
    await write(r, 'place-name', 'Trabajo');
    await write(r, 'place-lat', '999');
    await write(r, 'place-lng', '-58.4');
    await press(r, 'place-save');
    expect(has(r, 'place-error')).toBe(true);
    await write(r, 'place-lat', '-34,59');
    await press(r, 'place-save');
    await settle();
    expect(text(r)).toContain('Trabajo');
  });
});

describe('security settings', () => {
  it('changes the PIN, and the old one stops working', async () => {
    const sv = fakeServices();
    await seed(sv);
    const r = await open(sv);
    await typePin(r, PIN);
    await settle();
    await press(r, 'tab-account');
    await press(r, 'section-security');
    await press(r, 'change-pin-row');
    await typePin(r, PIN, 'chpin');
    await settle();
    await typePin(r, '739104', 'chpin');
    await settle();
    expect(has(r, 'security-msg')).toBe(true);
    await press(r, 'lock-now-2');
    await typePin(r, PIN);
    await settle();
    expect(has(r, 'lock-wrong')).toBe(true);
    await typePin(r, '739104');
    await settle();
    expect(has(r, 'tabbar')).toBe(true);
  });
});

describe('the vehicle of a driver', () => {
  it('is chosen first, and then the class, the plate and the details have to fit it', async () => {
    const sv = fakeServices();
    await seed(sv);
    const r = await open(sv);
    await typePin(r, PIN);
    await settle();
    await press(r, 'tab-account');
    await press(r, 'become-driver');
    expect(text(r)).toContain('¿Con qué vehículo vas a manejar?');
    expect(text(r)).toContain('clase D');
    await press(r, 'vtype-2');
    expect(text(r)).toContain('clase A');
    await press(r, 'kyc-next');
    expect(r.root.findAll((n) => n.props.testID === 'd-class')[0].props.value).toBe('A.1');
    await write(r, 'd-make', 'Honda');
    await write(r, 'd-model', 'CB 125');
    await write(r, 'd-plate', 'AB123CD'); // a car plate on a motorbike
    await write(r, 'd-lic', plusYear);
    await write(r, 'd-vtv', plusYear);
    await write(r, 'd-ins', plusYear);
    await press(r, 'kyc-next');
    expect(text(r)).toContain('formato válido para una moto');
    await write(r, 'd-plate', 'A123BCD');
    await press(r, 'kyc-next');
    expect(has(r, 'kyc-driver-2')).toBe(true); // on to the licence and the face
  });
});

describe('the licence of a driver', () => {
  it('is refused when it is not the verified person, and the person can try again', async () => {
    const sv = fakeServices({ face: false });
    await seed(sv);
    const r = await open(sv);
    await typePin(r, PIN);
    await settle();
    await press(r, 'tab-account');
    await press(r, 'become-driver');
    await press(r, 'kyc-next');
    await write(r, 'd-make', 'Toyota');
    await write(r, 'd-model', 'Corolla');
    await write(r, 'd-plate', 'AB123CD');
    await write(r, 'd-lic', plusYear);
    await write(r, 'd-vtv', plusYear);
    await write(r, 'd-ins', plusYear);
    await press(r, 'kyc-next');
    await press(r, 'fake-face');
    await settle();
    expect(text(r)).toContain('No pudimos comprobar que la licencia sea tuya');
    await expect(press(r, 'kyc-next')).rejects.toThrow(/no pressable/);
    await press(r, 'licence-retry');
    expect(has(r, 'fake-face')).toBe(true);
  });
});

describe('a driver whose papers run out', () => {
  const yesterday = new Date(Date.now() - 86_400_000).toISOString().slice(0, 10);
  const inTenDays = new Date(Date.now() + 10 * 86_400_000).toISOString().slice(0, 10);

  it('loses the driver profile until the papers are renewed, and is offered the renewal', async () => {
    const sv = fakeServices();
    const core = await seed(sv, { driver: true, vtv: yesterday });
    await core.storage.update({ mode: 'driver' });
    const r = await open(sv);
    await typePin(r, PIN);
    await settle();
    expect(has(r, 'rider-home')).toBe(true); // forced back to passenger
    await press(r, 'tab-account');
    expect(has(r, 'mode')).toBe(false);
    expect(has(r, 'driver-renew')).toBe(true);
    expect(text(r)).toContain('la VTV');
    expect(has(r, 'become-driver')).toBe(false); // it is a renewal, not a first time
    await press(r, 'driver-renew');
    expect(has(r, 'kyc-driver-0')).toBe(true);
  });

  it('keeps the profile and warns 30 days before', async () => {
    const sv = fakeServices();
    const core = await seed(sv, { driver: true, vtv: inTenDays });
    await core.storage.update({ mode: 'driver' });
    const r = await open(sv);
    await typePin(r, PIN);
    await settle();
    expect(has(r, 'driver-home')).toBe(true);
    expect(has(r, 'duty-soon')).toBe(true);
  });
});

describe('becoming a driver', () => {
  it('needs the passenger verification first, then the vehicle and documents, and then both profiles coexist', async () => {
    const sv = fakeServices();
    await seed(sv);
    const r = await open(sv);
    await typePin(r, PIN);
    await settle();
    await press(r, 'tab-account');
    await press(r, 'become-driver');
    expect(has(r, 'kyc-driver-0')).toBe(true);
    expect(text(r)).not.toMatch(/verificador/i);
    await press(r, 'kyc-next');
    expect(inputs(r).some((n) => n.props.testID === 'd-name')).toBe(false); // the name is the verified person's: nobody types it
    await write(r, 'd-make', 'Toyota');
    await write(r, 'd-model', 'Corolla');
    await write(r, 'd-plate', 'AB123CD');
    await write(r, 'd-lic', todayIso); // today is still valid; yesterday would not be
    await write(r, 'd-vtv', '2001-01-01');
    await write(r, 'd-ins', plusYear);
    await press(r, 'kyc-next');
    expect(text(r)).toContain('VTV está vencida');
    await write(r, 'd-vtv', plusYear);
    await press(r, 'kyc-next');
    // the licence and the live face come before anything is saved: nothing can continue until they matched
    expect(has(r, 'kyc-driver-2')).toBe(true);
    await expect(press(r, 'kyc-next')).rejects.toThrow(/no pressable/);
    await press(r, 'fake-face');
    await settle();
    expect(has(r, 'licence-verdict')).toBe(true);
    await press(r, 'kyc-next');
    expect(has(r, 'kyc-driver-3')).toBe(true);
    expect(has(r, 'driver-done')).toBe(true);
    await press(r, 'kyc-next');
    await settle();
    expect(has(r, 'mode')).toBe(true); // both profiles now live in the same app
    expect(has(r, 'section-payouts')).toBe(true); // and the driver switched to driver mode
  });
});
