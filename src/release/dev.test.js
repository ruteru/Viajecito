/** @jest-environment node */
import { createHash } from 'crypto';
import { randomBytes } from 'crypto';
import {
  Admission,
  BUILD_INFO,
  DEV_NETWORK_ID,
  NETWORKS,
  NETWORK_ID,
  PLATFORM,
  ReleaseGuard,
  TRUST_ROOTS,
  createDevGuard,
  devSnapshot,
  isDevelopmentBuild,
  networkIdOf,
} from './index';
import { equalBytes, fromHex } from '../p2p/bytes';
import { makeEnv } from '../p2p/testkit';
import {
  assertRealNetworkAllowed,
  forbidRealNetwork,
  realNetworkAllowed,
  wsClientSocket,
} from '../net';

const random = (n) => new Uint8Array(randomBytes(n));
const NOW = Math.floor(Date.now() / 1000);
const build = { versionCode: BUILD_INFO.versionCode, hash: fromHex(BUILD_INFO.sourceHash) };
const devAdmission = (guard = createDevGuard({ build, nowSec: () => NOW })) =>
  new Admission({ guard, random, platform: PLATFORM.ANDROID, requireAttestation: false });

describe('the network has a name, and the development network is another one', () => {
  it('the real network and the development one are told apart, and development has its own name and id', () => {
    expect(NETWORKS.MAIN.label).toBe('Red');
    expect(NETWORKS.DEV.label).toBe('Ambiente de desarrollo');
    expect(equalBytes(NETWORK_ID, DEV_NETWORK_ID)).toBe(false);
    expect(equalBytes(NETWORK_ID, networkIdOf('viajecito-ar-1'))).toBe(true);
    expect(
      createHash('sha256').update('viajecito/network/viajecito-ar-1').digest().subarray(0, 4),
    ).toEqual(Buffer.from(NETWORK_ID));
  });

  it('a build is a development build when the release pipeline did not stamp it', () => {
    expect(isDevelopmentBuild(BUILD_INFO)).toBe(true); // the default stamp of this repository
    expect(isDevelopmentBuild({ versionCode: 0, sourceHash: '0'.repeat(64) })).toBe(true);
    expect(isDevelopmentBuild({ versionCode: 3, sourceHash: 'ab'.repeat(32) })).toBe(false);
    expect(isDevelopmentBuild({ versionCode: 0, sourceHash: 'ab'.repeat(32) })).toBe(false);
    expect(isDevelopmentBuild({ versionCode: 3, sourceHash: '0'.repeat(64) })).toBe(false);
  });
});

describe('a development build passes the same registry filter, with a registry of its own', () => {
  it('is admitted as development: its hash is listed, the quorum signed it, the guard says OK', () => {
    const guard = createDevGuard({ build, nowSec: () => NOW });
    expect(guard.status()).toEqual({ state: 'OK' });
    expect(guard.allowed()).toBe(true);
    expect(guard.classify(build).cls).toBe('OK');
    expect(equalBytes(guard.networkId, DEV_NETWORK_ID)).toBe(true);
    // a different build with the same number is not the development build
    expect(guard.classify({ versionCode: 0, hash: random(32) }).cls).toBe('UNREGISTERED');
  });

  it('the development registry is refused by the real one, whatever it contains', () => {
    const { bytes } = devSnapshot({ build, nowSec: () => NOW });
    // a guard of the main network, with roots that exist (the real ones are empty until the key ceremony, and then nothing is admitted)
    for (const roots of [TRUST_ROOTS, { threshold: 1, signers: ['ab'.repeat(32)] }]) {
      const main = new ReleaseGuard({ roots, networkId: NETWORK_ID, build, nowSec: () => NOW });
      expect(['rejected', 'stale']).toContain(main.ingest(bytes).result);
      expect(main.allowed()).toBe(false);
    }
  });

  it('a development phone and a real phone can never admit each other, in either direction', () => {
    const dev = devAdmission();
    const main = makeEnv({ clock: { t: NOW } }).admission(); // an official build of the main network
    const challenge = random(32);
    expect(dev.check(main.prove(challenge), challenge)).toMatchObject({
      ok: false,
      reason: 'WRONG_NETWORK',
    });
    expect(main.check(dev.prove(challenge), challenge)).toMatchObject({
      ok: false,
      reason: 'WRONG_NETWORK',
    });
    // two development phones do admit each other (they share the development network)
    const other = devAdmission();
    expect(other.check(dev.prove(challenge), challenge)).toMatchObject({ ok: true });
  });
});

describe('a development build has no way to reach another phone', () => {
  it('one switch, one direction: once the real network is forbidden every socket refuses to open', () => {
    expect(realNetworkAllowed()).toBe(true);
    let opened = 0;
    class FakeWebSocket {
      constructor() {
        opened++;
      }
    }
    const open = wsClientSocket(FakeWebSocket);
    expect(() => open('wss://relay.example.org')).not.toThrow(); // before: allowed
    expect(opened).toBe(1);

    forbidRealNetwork();
    expect(realNetworkAllowed()).toBe(false);
    expect(() => assertRealNetworkAllowed()).toThrow(/DEV_BUILD_OFFLINE/);
    expect(() => open('wss://relay.example.org')).toThrow(/DEV_BUILD_OFFLINE/);
    expect(opened).toBe(1); // the connection was never even attempted
    forbidRealNetwork(); // and nothing turns it back on
    expect(realNetworkAllowed()).toBe(false);
  });
});
