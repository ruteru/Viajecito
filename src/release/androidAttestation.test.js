/** @jest-environment node */
import fs from 'fs';
import path from 'path';
import { sha256 } from '@noble/hashes/sha2.js';
import { toHex } from '../p2p/bytes';
import { GOOGLE_ROOT_HASHES } from './googleRoots';
import {
  androidAttestationVerifier,
  decodeChain,
  encodeChain,
  parseCertificate,
  parseKeyDescription,
  signedBy,
} from './androidAttestation';
import { buildChain, rootSpkiSha256 } from './testdata/attestationChain';

const NOW = 1_800_000_000;
const challenge = sha256(new TextEncoder().encode('session key and build hash'));
const verifier = (over = {}) =>
  androidAttestationVerifier({
    packageName: 'org.viajecito.app',
    rootSpkiSha256: [rootSpkiSha256()],
    nowSec: () => NOW,
    ...over,
  });
const run = (chainOver = {}, vOver = {}, ch = challenge) =>
  verifier(vOver).verify({
    platform: 1,
    evidence: encodeChain(buildChain({ challenge, now: NOW, ...chainOver })),
    challenge: ch,
  });

describe('real chains produced by devices (Google test data)', () => {
  const dir = path.join(__dirname, 'testdata', 'attestation');
  const ders = (file) =>
    [
      ...fs
        .readFileSync(path.join(dir, file), 'utf8')
        .matchAll(/-----BEGIN CERTIFICATE-----([^-]+)-----END CERTIFICATE-----/g),
    ].map((m) => new Uint8Array(Buffer.from(m[1].replace(/\s+/g, ''), 'base64')));

  it.each(['algorithm_EC_SecurityLevel_TEE.pem', 'algorithm_RSA_SecurityLevel_StrongBox.pem'])(
    '%s: every signature in the chain verifies, ECDSA and RSA',
    (file) => {
      const certs = ders(file).map(parseCertificate);
      expect(certs).toHaveLength(4);
      for (let i = 0; i < 3; i++) expect(signedBy(certs[i], certs[i + 1].spki)).toBe(true);
      expect(signedBy(certs[3], certs[3].spki)).toBe(true);
      // and a different key does not
      expect(signedBy(certs[0], certs[2].spki)).toBe(false);
    },
  );

  it('reads the attestation record: challenge, security level, origin, boot state, app', () => {
    const kd = parseKeyDescription(
      parseCertificate(ders('algorithm_EC_SecurityLevel_TEE.pem')[0]).extensions[
        '1.3.6.1.4.1.11129.2.1.17'
      ],
    );
    expect(new TextDecoder().decode(kd.challenge)).toBe('abc');
    expect(kd).toMatchObject({ attestationVersion: 3, attestationSecurityLevel: 1, origin: 0 });
    expect(kd.rootOfTrust.verifiedBootState).toBe(2); // these test devices had an unlocked bootloader
    const sb = parseKeyDescription(
      parseCertificate(ders('algorithm_RSA_SecurityLevel_StrongBox.pem')[0]).extensions[
        '1.3.6.1.4.1.11129.2.1.17'
      ],
    );
    expect(sb.attestationSecurityLevel).toBe(2);
  });

  it('refuses them, even with the right challenge and a trusted root, because the bootloader was unlocked', () => {
    const v = androidAttestationVerifier({
      packageName: 'android',
      rootSpkiSha256: GOOGLE_ROOT_HASHES,
      nowSec: () => 1_700_000_000,
    });
    const r = v.verify({
      platform: 1,
      evidence: encodeChain(ders('algorithm_EC_SecurityLevel_TEE.pem')),
      challenge: new TextEncoder().encode('abc'),
    });
    expect(r).toEqual({ ok: false, reason: 'BOOT_NOT_VERIFIED' }); // everything before that check passed: signatures, the pinned Google root, the challenge, hardware
  });

  it('pins the real Google root by key', () => {
    const root = parseCertificate(ders('algorithm_EC_SecurityLevel_TEE.pem')[3]);
    expect(GOOGLE_ROOT_HASHES).toContain(toHex(sha256(root.spki)));
  });
});

describe('the policy, on chains built with a root of our own', () => {
  it('accepts a hardware attested key for this challenge, from a locked, verified device and this app', () => {
    const r = run();
    expect(r.ok).toBe(true);
    expect(toHex(r.signingCertSha256)).toBe(
      toHex(sha256(new TextEncoder().encode('official signing certificate'))),
    );
    expect(r.versionCode).toBe(7);
  });

  it.each([
    [
      'another challenge (a replayed chain)',
      {},
      {},
      sha256(new TextEncoder().encode('other')),
      'WRONG_CHALLENGE',
    ],
    ['a key made in software', { securityLevel: 0 }, {}, challenge, 'NOT_IN_HARDWARE'],
    [
      'a key that was imported, not generated in the device',
      { origin: 2 },
      {},
      challenge,
      'KEY_NOT_GENERATED_HERE',
    ],
    ['an unlocked bootloader', { locked: false }, {}, challenge, 'BOOT_NOT_VERIFIED'],
    ['a system that did not boot verified', { bootState: 2 }, {}, challenge, 'BOOT_NOT_VERIFIED'],
    ['another app', { packageName: 'com.evil.fork' }, {}, challenge, 'WRONG_PACKAGE'],
    [
      'an app signed by several certificates',
      { extraDigests: [sha256(new Uint8Array(1))] },
      {},
      challenge,
      'APP_SIGNATURE',
    ],
    [
      'a chain that does not end in a trusted root',
      {},
      { rootSpkiSha256: ['00'.repeat(32)] },
      challenge,
      'UNKNOWN_ROOT',
    ],
    [
      'a certificate that expired',
      { now: NOW - 20 * 365 * 24 * 3600 },
      {},
      challenge,
      'CERT_EXPIRED',
    ],
    ['a chain whose signature was altered', { tamper: true }, {}, challenge, 'BAD_SIGNATURE'],
    [
      'a leaf without the attestation extension',
      { noExtension: true },
      {},
      challenge,
      'NO_ATTESTATION',
    ],
  ])('refuses %s', (_, chainOver, vOver, ch, reason) => {
    expect(run(chainOver, vOver, ch)).toEqual({ ok: false, reason });
  });

  it('refuses garbage and a chain that is too short, without throwing', () => {
    const v = verifier();
    expect(v.verify({ platform: 1, evidence: Uint8Array.of(9, 9, 9), challenge }).ok).toBe(false);
    expect(v.verify({ platform: 1, evidence: new Uint8Array(0), challenge }).ok).toBe(false);
    const one = encodeChain(buildChain({ challenge, now: NOW }).slice(0, 1));
    expect(v.verify({ platform: 1, evidence: one, challenge })).toEqual({
      ok: false,
      reason: 'CHAIN_LENGTH',
    });
  });

  it('encodes and decodes the evidence', () => {
    const chain = buildChain({ challenge, now: NOW });
    expect(decodeChain(encodeChain(chain)).map((c) => toHex(c))).toEqual(
      chain.map((c) => toHex(c)),
    );
    expect(() => decodeChain(Uint8Array.of(2, 0, 5, 1))).toThrow();
  });
});
