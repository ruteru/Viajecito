/** Everything that touches the phone itself. Screens never import an Expo module directly, so they can be rendered in tests with fakes. */
import * as SecureStore from 'expo-secure-store';
import * as LocalAuthentication from 'expo-local-authentication';
import * as Location from 'expo-location';
import { requireOptionalNativeModule } from 'expo';
import * as Brightness from 'expo-brightness';
import { manipulateAsync, SaveFormat } from 'expo-image-manipulator';
import { Camera } from 'expo-camera';
import { Linking } from 'react-native';
import { getRandomBytes } from 'expo-crypto';
import { chunkedStore } from '../release';
import { setLogSink } from '../app/log';
import { fakePosition } from './sample';
import * as FileSystem from 'expo-file-system/legacy';
import { fromBase64, toBase64 } from './base64';
import { createRoutingService, ROAD_PACKS } from '../routing';
import FaceStep from './FaceStep';
import MapView from './map/MapView';

export const random = (n) => getRandomBytes(n);
export const nowSec = () => Math.floor(Date.now() / 1000);

export const store = {
  get: (k) => SecureStore.getItemAsync(k),
  set: (k, v) => SecureStore.setItemAsync(k, v),
};
export const bigStore = chunkedStore(store);

/** Device unlock (fingerprint / face / device PIN). A convenience on top of the app PIN, never a replacement for it. */
export const biometrics = {
  async available() {
    try {
      return (
        (await LocalAuthentication.hasHardwareAsync()) &&
        (await LocalAuthentication.isEnrolledAsync())
      );
    } catch {
      return false;
    }
  },
  async authenticate(reason) {
    try {
      const r = await LocalAuthentication.authenticateAsync({
        promptMessage: reason,
        cancelLabel: 'Usar PIN',
        disableDeviceFallback: false,
      });
      return r.success === true;
    } catch {
      return false;
    }
  },
};

export const location = {
  /** @returns {Promise<{lat:number,lng:number}|null>} null when permission is refused or there is no fix */
  async current() {
    const fixed = fakePosition();
    if (fixed) return fixed;
    try {
      const p = await Location.requestForegroundPermissionsAsync();
      if (p.status !== 'granted') return null;
      const pos = await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced });
      return { lat: pos.coords.latitude, lng: pos.coords.longitude };
    } catch {
      return null;
    }
  },
  /** Calls `onFix` for every new position while a trip is active. Returns a function that stops it. */
  async watch(onFix) {
    const fixed = fakePosition();
    if (fixed) {
      onFix(fixed.lat, fixed.lng);
      return () => {};
    }
    try {
      const p = await Location.requestForegroundPermissionsAsync();
      if (p.status !== 'granted') return () => {};
      const sub = await Location.watchPositionAsync(
        { accuracy: Location.Accuracy.High, timeInterval: 5000, distanceInterval: 10 },
        (pos) => onFix(pos.coords.latitude, pos.coords.longitude),
      );
      return () => sub.remove();
    } catch {
      return () => {};
    }
  },
};

/**
 * The camera permission, asked before the verification starts. The app has NO gallery access at all (no image picker): every picture that
 * counts as evidence is taken live by the camera screens (src/ui/FaceStep.jsx), so an old photo or an edited file cannot be offered.
 */
export const camera = {
  /** @returns {Promise<'granted'|'denied'|'blocked'>} `blocked`: the system will not ask again, only the phone's settings can allow it */
  async ensurePermission() {
    try {
      let p = await Camera.getCameraPermissionsAsync();
      if (p.granted) return 'granted';
      if (p.canAskAgain) p = await Camera.requestCameraPermissionsAsync();
      if (p.granted) return 'granted';
      return p.canAskAgain ? 'denied' : 'blocked';
    } catch {
      return 'denied';
    }
  },
  openSettings: () => Linking.openSettings(),
};

/** Reads text off a picture of the document (the machine readable zone on its back). On the phone, by a text recogniser of the system. */
export const text = {
  /** @returns {Promise<string[]|null>} the recognised lines, or null when this build has no text recogniser */
  async read(uri) {
    try {
      // a build without the native module (Expo Go) says so instead of failing
      if (!requireOptionalNativeModule('ExpoTextExtractor')) return null;
      const t = require('expo-text-extractor');
      if (!t.isSupported) return null;
      return await t.extractTextFromImage(uri);
    } catch (e) {
      if (String(e?.message ?? e).includes('native module')) return null;
      console.warn('text recognition', e?.message ?? e);
      return [];
    }
  },
  /**
   * The text of a picture turned by `degrees` (clockwise) and shrunk, both done by the phone's own image tools: fast, and nothing is encoded
   * in JavaScript. A card held at an angle is read upright this way.
   */
  async readTurned(uri, degrees = 0) {
    const actions = [];
    if (Math.abs(degrees) > 2) actions.push({ rotate: degrees });
    actions.push({ resize: { width: 1600 } });
    const out = await manipulateAsync(uri, actions, { compress: 0.85, format: SaveFormat.JPEG });
    return text.read(out.uri);
  },
};

/** Development builds only: the log of the app, written to a file of the app's own folder a moment after the last line. */
if (__DEV__) {
  let timer = null;
  setLogSink((lines) => {
    if (timer) return;
    timer = setTimeout(() => {
      timer = null;
      FileSystem.writeAsStringAsync(
        `${FileSystem.documentDirectory}viajecito.log`,
        lines.join('\n'),
      ).catch(() => {});
    }, 1500);
  });
}

/** The screen as a light on the face: full brightness for the face check, then back to what the person had. */
export const screen = {
  async max() {
    try {
      await Brightness.setBrightnessAsync(1);
    } catch {
      /* the check still runs: it only asks for a good light */
    }
  },
  async restore() {
    try {
      await Brightness.restoreSystemBrightnessAsync();
    } catch {
      /* nothing to restore */
    }
  },
};

/** Plain network access, used only for the official registry lookup of the verification; behind the services so tests can answer it. */
export const fetchJson = (url, opts) => fetch(url, opts);

/** Road packs: files in the app's own storage, downloaded once. The service checks every pack against the hash pinned in the app. */
const ROADS_DIR = () => `${FileSystem.documentDirectory}roads/`;
export const roadFiles = {
  async read(name) {
    try {
      const uri = ROADS_DIR() + name;
      if (!(await FileSystem.getInfoAsync(uri)).exists) return null;
      return fromBase64(
        await FileSystem.readAsStringAsync(uri, { encoding: FileSystem.EncodingType.Base64 }),
      );
    } catch {
      return null;
    }
  },
  async write(name, bytes) {
    await FileSystem.makeDirectoryAsync(ROADS_DIR(), { intermediates: true }).catch(() => {});
    await FileSystem.writeAsStringAsync(ROADS_DIR() + name, toBase64(bytes), {
      encoding: FileSystem.EncodingType.Base64,
    });
  },
};
/** Downloads straight to a temporary file (a pack is tens of megabytes), then reads it. */
export const fetchBytes = async (url) => {
  const tmp = `${FileSystem.cacheDirectory}download.roads`;
  const r = await FileSystem.downloadAsync(url, tmp);
  if (r.status !== 200) throw new Error(`HTTP_${r.status}`);
  const b64 = await FileSystem.readAsStringAsync(tmp, { encoding: FileSystem.EncodingType.Base64 });
  await FileSystem.deleteAsync(tmp, { idempotent: true });
  return fromBase64(b64);
};
export const routing = createRoutingService({
  manifest: ROAD_PACKS,
  files: roadFiles,
  fetchBytes,
  fetchFn: (url, init) => fetch(url, init), // route servers of the OpenStreetMap community, over the phone's internet
});

export const services = {
  routing,
  store,
  bigStore,
  random,
  nowSec,
  biometrics,
  location,
  camera,
  text,
  screen,
  fetch: fetchJson,
  FaceStep,
  MapView,
};
