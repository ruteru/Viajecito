/**
 * The phone side of Android Key Attestation: asks the native module (modules/viajecito-attestation) for the hardware attested chain. Returns null
 * when there is no native module (Expo Go, iOS, the tests): the app then has no evidence to give, and peers that require attestation refuse it.
 */
import { requireOptionalNativeModule } from 'expo-modules-core';
import { b64ToBytes, bytesToB64 } from '../face/b64';
import { encodeChain } from './androidAttestation';

/** @param {Uint8Array} challenge  Admission.challengeForPlatform @returns {Promise<Uint8Array|null>} evidence for Admission.setEvidence */
export async function nativeAttestation(challenge) {
  const native = requireOptionalNativeModule('ViajecitoAttestation');
  if (!native) return null;
  try {
    const chain = await native.attest(bytesToB64(challenge));
    return encodeChain(chain.map((c) => b64ToBytes(c)));
  } catch {
    return null; // no hardware backed keystore, or the phone refused: no evidence
  }
}
