import { random } from '../p2p/testkit';
import { openCore } from '../app/core';
import { loadProfile } from '../app/profile';
import { attestIdentity, buildCredential, makeCuil } from '../identity';
import { DEV_NETWORK_ID } from '../release';
import { equalBytes } from '../p2p/bytes';
import { developmentBuild, guard, network, syncRegistry } from './release';
import { startNetwork } from './network';
import { startDemo } from './demo';
import { realNetworkAllowed } from '../net';

const mem = () => {
  const m = new Map();
  return { get: async (k) => m.get(k) ?? null, set: async (k, v) => void m.set(k, v) };
};
const NOW = Math.floor(Date.now() / 1000);
const TODAY = new Date(NOW * 1000).toISOString().slice(0, 10);
const plusYear = `${Number(TODAY.slice(0, 4)) + 1}${TODAY.slice(4)}`;
const BA = { lat: -34.6037, lng: -58.3816 };
const DEST = { lat: -34.5875, lng: -58.4305 };

describe('the app in a development build', () => {
  it('belongs to the development network, is admitted by its registry, and cannot join the real network', async () => {
    expect(developmentBuild).toBe(true); // this repository is never stamped as an official build
    expect(network.label).toBe('Ambiente de desarrollo');
    expect(guard.status()).toEqual({ state: 'OK' }); // it passes the filter, as development
    expect(equalBytes(guard.networkId, DEV_NETWORK_ID)).toBe(true);
    expect(realNetworkAllowed()).toBe(false); // cut off before anything else ran
    expect(await syncRegistry()).toBeUndefined(); // it does not even ask the internet for a registry
    expect(() =>
      startNetwork({ core: {}, profile: {}, position: BA, getProfile: () => ({}) }),
    ).toThrow(/DEV_BUILD_OFFLINE/);
  });

  it('runs on a simulated network inside the phone: a bot driver answers, through the real admission', async () => {
    jest.useFakeTimers();
    try {
      const core = await openCore({
        store: mem(),
        bigStore: mem(),
        random,
        nowSec: () => NOW,
        lockParams: { N: 16, r: 1, p: 1, dkLen: 32 },
      });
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
        TODAY,
      );
      await core.vault.save(credential, attestIdentity(core.identity, credential.root, plusYear));
      await core.storage.update({ contacts: [{ name: 'Mama', phone: '+5491155550000' }] });
      const profile = await loadProfile(core, NOW);
      const sim = await startDemo({
        core,
        profile,
        mode: 'rider',
        position: BA,
        getProfile: () => profile,
      });
      const c = sim.controller;
      expect(equalBytes(c.node.guard.networkId, DEV_NETWORK_ID)).toBe(true);
      expect(c.node.guard.status()).toEqual({ state: 'OK' });
      expect(c.requestRide({ pickup: BA, dropoff: DEST })).toEqual({ ok: true });
      for (let i = 0; i < 6 && !c.getState().offers.length; i++) jest.advanceTimersByTime(800);
      const o = c.getState().offers[0];
      expect(o).toMatchObject({ name: 'Carlos Demo', make: 'TOYOTA', plate: 'DE123MO' });
      expect(o.trusted).toBeUndefined();
      sim.stop();
    } finally {
      jest.useRealTimers();
    }
  });
});
