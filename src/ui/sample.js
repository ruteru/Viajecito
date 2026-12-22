/**
 * DEVELOPMENT ONLY. Two things that let the app be tried, and photographed for the README, without a real person in it:
 *  - a sample identity (Cosme Fulanito, a made up document number, a drawn silhouette instead of a face), offered on the verification
 *    screen when the bundle is started with EXPO_PUBLIC_SAMPLE_IDENTITY=1;
 *  - a fixed position (the Obelisco, in Buenos Aires) instead of the GPS, when the bundle is started with EXPO_PUBLIC_FAKE_POSITION=1, so
 *    the real position of whoever is testing is never on a screen.
 * Both need `__DEV__`: a release build has neither, whatever the variables say.
 */
import { attestIdentity, buildCredential, makeCuil } from '../identity';
import { encodeJpeg } from '../face/image';
import { daysToIso, isoToDays } from '../p2p/codec';

export const SAMPLE_PERSON = {
  surname: 'Fulanito',
  givenNames: 'Cosme',
  documentNumber: '12345678',
  birthDate: '1990-01-01',
  sex: 'M',
};

// the names are written out in full: Metro only replaces EXPO_PUBLIC_ variables it can read literally
const dev = () => typeof __DEV__ !== 'undefined' && __DEV__;
export const sampleIdentityEnabled = () => dev() && process.env.EXPO_PUBLIC_SAMPLE_IDENTITY === '1';

/** The fixed position, or null when the real one is to be used. */
export const fakePosition = () =>
  dev() && process.env.EXPO_PUBLIC_FAKE_POSITION === '1' ? { lat: -34.6037, lng: -58.3816 } : null;

/** A neutral head and shoulders on a flat colour, 160 by 200 like the portrait of a real verification. Not a picture of anybody. */
export function silhouetteJpeg() {
  const w = 160;
  const h = 200;
  const data = new Uint8Array(w * h * 4);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const head = ((x - 80) / 38) ** 2 + ((y - 82) / 48) ** 2 <= 1;
      const body = ((x - 80) / 78) ** 2 + ((y - 214) / 84) ** 2 <= 1;
      const c = head || body ? [112, 128, 150] : [214, 224, 238];
      const i = (y * w + x) * 4;
      data.set([c[0], c[1], c[2], 255], i);
    }
  return encodeJpeg({ data, width: w, height: h }, 80);
}

/** Saves the sample identity as if the person had been verified today. */
export async function seedSampleIdentity(core, todayIso) {
  const p = SAMPLE_PERSON;
  const credential = buildCredential(
    { ...p, cuil: makeCuil(p.documentNumber, p.sex), photo: silhouetteJpeg() },
    core.random,
    todayIso,
  );
  const validUntil = daysToIso(isoToDays(todayIso) + 365);
  await core.vault.save(credential, attestIdentity(core.identity, credential.root, validUntil));
}
