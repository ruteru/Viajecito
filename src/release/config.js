/**
 * Release-trust configuration. Everything here is part of the app's source hash, so changing it makes a
 * different (unregistered) build: a fork cannot point the app at its own registry and still join THIS network.
 */
import { sha256 } from '@noble/hashes/sha2.js';
import { utf8 } from '../p2p/bytes';

/**
 * The network is just called "the network" ("la red"): there is no brand name. `name` is the technical identifier (it is hashed into the network id).
 *
 * There are two networks and they can never meet:
 *  - MAIN: the real one. Only builds listed in the quorum-signed registry (and, in production, attested by the phone's hardware) join it.
 *  - DEV: for development builds only. It has its own registry signed by throwaway development keys (src/release/dev.js) and no carrier at all
 *    (src/net/policy.js): a development build is simulated inside the phone and cannot reach, or be reached by, any other phone.
 */
export const NETWORKS = {
  MAIN: { name: 'viajecito-ar-1', label: 'Red' },
  DEV: { name: 'viajecito-dev-1', label: 'Ambiente de desarrollo' },
};
export const NETWORK_NAME = NETWORKS.MAIN.name;
export const NETWORK_LABEL = NETWORKS.MAIN.label;

/** 4-byte network id mixed into every proof and snapshot: forks that change the name live on another network. */
export const networkIdOf = (name) => sha256(utf8(`viajecito/network/${name}`)).slice(0, 4);
export const NETWORK_ID = networkIdOf(NETWORKS.MAIN.name);
export const DEV_NETWORK_ID = networkIdOf(NETWORKS.DEV.name);

/**
 * Genesis release-signing keys (hex Ed25519 public keys) and the quorum needed to authorise anything.
 * EMPTY until the first key ceremony, and while it is empty EVERY build is refused (fail closed).
 * Rotation happens inside signed registry snapshots (see docs/RELEASES.md).
 */
export const TRUST_ROOTS = { threshold: 0, signers: [] };

/**
 * Pinned distribution points for the signed registry (the same bytes everywhere; authority comes from the
 * quorum signatures, not from the host). Fill in when the official repository location is final.
 */
export const REGISTRY_SOURCES = [
  // 'https://github.com/<owner>/Viajecito/releases/latest/download/registry.bin',
  // 'https://<owner>.github.io/Viajecito/registry.bin',
];
export const ALLOWED_REGISTRY_HOSTS = ['github.com', 'objects.githubusercontent.com'];
export const ALLOWED_REGISTRY_HOST_SUFFIXES = ['.github.io'];

/**
 * When true, a peer must prove its build with platform attestation (Android Key Attestation / iOS App
 * Attest). A self-declared hash is trivially spoofable by a malicious fork, so production keeps this true.
 * Until the native attestation providers exist (SAF-082) nothing can pass, by design: see docs/RELEASES.md.
 */
export const REQUIRE_ATTESTATION = true;

/** Store listings the "update required" screen may link to (null = not published yet). */
export const UPDATE_LINKS = { android: null, ios: null, github: null };

/**
 * A build that was not stamped by the release pipeline (versionCode 0, hash of zeros, see build-info.js) is a DEVELOPMENT build: whoever
 * compiled it, from any source, belongs to the development network and never to the main one.
 */
export const isDevelopmentBuild = (info) =>
  info.versionCode === 0 && /^0{64}$/.test(info.sourceHash);
