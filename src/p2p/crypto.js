/**
 * Cryptography for Viajecito. Only audited, pure-JS primitives (@noble/*):
 *   Ed25519 signatures · X25519 key agreement · HKDF-SHA256 · ChaCha20-Poly1305 · SHA-256
 *
 * All randomness is injected (`random(n) => Uint8Array`), never pulled from a global, so
 * the protocol is deterministic under test and the app decides the entropy source
 * (expo-crypto `getRandomBytes` on device).
 */
import { ed25519, x25519 } from '@noble/curves/ed25519.js';
import { sha256 } from '@noble/hashes/sha2.js';
import { hkdf } from '@noble/hashes/hkdf.js';
import { chacha20poly1305 } from '@noble/ciphers/chacha.js';
import { concat, utf8 } from './bytes';

const ZERO_NONCE = new Uint8Array(12);

export const hash = (...parts) => sha256(concat(...parts));

/** @returns {{seed: Uint8Array, pub: Uint8Array}} */
export function identityFromSeed(seed) {
  return { seed, pub: ed25519.getPublicKey(seed) };
}
export const newIdentity = (random) => identityFromSeed(random(32));

export const sign = (identity, msg) => ed25519.sign(msg, identity.seed);

/** Never throws: any malformed key/signature is simply "not valid". */
export function verify(pub, msg, sig) {
  try {
    return ed25519.verify(sig, msg, pub);
  } catch {
    return false;
  }
}

function dh(seed, theirPub) {
  const shared = x25519.getSharedSecret(
    ed25519.utils.toMontgomerySecret(seed),
    ed25519.utils.toMontgomery(theirPub),
  );
  if (shared.every((b) => b === 0)) throw new Error('degenerate shared secret');
  return shared;
}

/**
 * Sealed box: only the holder of `recipientPub`'s private key can read it, and the sender
 * stays anonymous (fresh ephemeral key). Output = ephPub(32) || ciphertext+tag(16).
 * Returns the ephemeral seed too, because the driver reuses it as its session key.
 */
export function seal(recipientPub, plaintext, aad, random, ephSeed = random(32)) {
  const ephPub = ed25519.getPublicKey(ephSeed);
  const key = hkdf(
    sha256,
    dh(ephSeed, recipientPub),
    concat(ephPub, recipientPub),
    utf8('viajecito/seal/v1'),
    32,
  );
  const ct = chacha20poly1305(key, ZERO_NONCE, aad).encrypt(plaintext);
  return { ephSeed, ephPub, blob: concat(ephPub, ct) };
}

/** @param {{seed: Uint8Array, pub: Uint8Array}} me */
export function openSealed(me, blob, aad) {
  if (blob.length < 32 + 16) throw new RangeError('sealed blob too short');
  const ephPub = blob.slice(0, 32);
  const key = hkdf(
    sha256,
    dh(me.seed, ephPub),
    concat(ephPub, me.pub),
    utf8('viajecito/seal/v1'),
    32,
  );
  return { ephPub, plaintext: chacha20poly1305(key, ZERO_NONCE, aad).decrypt(blob.slice(32)) };
}

/**
 * Per-direction session keys from the two ephemeral keys. Separate keys per direction means a
 * (key, seq) nonce pair can never repeat, so no nonce needs to travel on the wire (saves 12 bytes/frame).
 */
export function deriveSessionKeys(mySeed, theirPub, tripId, role) {
  const okm = hkdf(sha256, dh(mySeed, theirPub), tripId, utf8('viajecito/session/v1'), 64);
  const riderToDriver = okm.slice(0, 32);
  const driverToRider = okm.slice(32);
  return role === 'rider'
    ? { send: riderToDriver, recv: driverToRider }
    : { send: driverToRider, recv: riderToDriver };
}

function nonceFor(seq) {
  const n = new Uint8Array(12);
  const v = new DataView(n.buffer);
  v.setUint32(4, Math.floor(seq / 2 ** 32));
  v.setUint32(8, seq % 2 ** 32);
  return n;
}

export const encryptFrame = (key, seq, aad, plaintext) =>
  chacha20poly1305(key, nonceFor(seq), aad).encrypt(plaintext);

/** Throws if the frame was tampered with, replayed under another seq, or has the wrong key. */
export const decryptFrame = (key, seq, aad, ciphertext) =>
  chacha20poly1305(key, nonceFor(seq), aad).decrypt(ciphertext);
