/** @jest-environment node */
import { randomBytes } from 'crypto';
import { openCore } from '../app/core';
import { loadProfile } from '../app/profile';
import { decodeJpeg } from '../face/image';
import {
  SAMPLE_PERSON,
  fakePosition,
  sampleIdentityEnabled,
  seedSampleIdentity,
  silhouetteJpeg,
} from './sample';

const random = (n) => new Uint8Array(randomBytes(n));
const mem = () => {
  const m = new Map();
  return { get: async (k) => m.get(k) ?? null, set: async (k, v) => void m.set(k, v) };
};
const todayIso = new Date().toISOString().slice(0, 10);

describe('sample identity and fixed position (development only)', () => {
  it('are off unless asked for, and never in a release build', () => {
    expect(sampleIdentityEnabled()).toBe(false);
    expect(fakePosition()).toBeNull();
  });

  it('seeds a verified passenger called Cosme Fulanito, with a drawn portrait', async () => {
    const core = await openCore({
      store: mem(),
      bigStore: mem(),
      random,
      nowSec: () => Math.floor(Date.now() / 1000),
      lockParams: { N: 2, r: 1, p: 1, dkLen: 32 },
    });
    await seedSampleIdentity(core, todayIso);
    const p = await loadProfile(core, core.nowSec());
    expect(p.riderVerified).toBe(true);
    expect(p.identity?.fullName ?? '').toMatch(/Cosme/i);
    expect(p.identity?.fullName ?? '').toMatch(/Fulanito/i);
    expect(SAMPLE_PERSON.documentNumber).toBe('12345678'); // the usual made up number, nobody's
  });

  it('the portrait is a real JPEG of the size of a verification portrait', () => {
    const img = decodeJpeg(silhouetteJpeg());
    expect([img.width, img.height]).toEqual([160, 200]);
  });
});
