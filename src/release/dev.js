/**
 * The registry of the DEVELOPMENT network (Ambiente de desarrollo).
 *
 * A development build is not in the real registry, and must not be: the real registry is signed by the community's quorum and names only
 * official builds. So a development build has a registry of its own that follows exactly the same rules (a quorum-signed snapshot, a network
 * id, an expiry, a list of releases with their source hash) and goes through exactly the same checks (`ReleaseGuard`, `Admission`), but:
 *
 *   - it is signed by throwaway keys derived from a public string, so anybody can produce it (nobody gains anything by doing so);
 *   - it carries a different network id, which is mixed into every snapshot and every build proof, so nothing signed here verifies on the
 *     main network and nothing from the main network verifies here;
 *   - it is only ever used together with `forbidRealNetwork()` (src/net/policy.js): there is no carrier to another phone at all.
 *
 * What it proves is that the development build is the build the guard thinks it is. Nothing else.
 */
import { sha256 } from '@noble/hashes/sha2.js';
import { utf8 } from '../p2p/bytes';
import { identityFromSeed } from '../p2p/crypto';
import { toHex } from '../p2p/bytes';
import { DEV_NETWORK_ID } from './config';
import { ReleaseGuard } from './guard';
import { PLATFORM, REASON, STATUS, assemble, encodeBody, signBody } from './snapshot';

const DAY = 86_400;
export const DEV_CERT = sha256(utf8('viajecito/dev-registry/app-cert'));

export const devSigners = () =>
  [0, 1, 2].map((i) => identityFromSeed(sha256(utf8(`viajecito/dev-registry/signer/${i}`))));

/** A snapshot that lists exactly this build as an active release of the development network. */
export function devSnapshot({ build, nowSec }) {
  const signers = devSigners();
  const roots = { threshold: 2, signers: signers.map((s) => toHex(s.pub)) };
  const now = nowSec();
  const body = encodeBody({
    networkId: DEV_NETWORK_ID,
    seq: now, // always newer than the last one
    issuedAt: now,
    validUntil: now + 7 * DAY,
    minSafeVersionCode: 0,
    roots,
    platformCerts: { [PLATFORM.ANDROID]: [DEV_CERT], [PLATFORM.IOS]: [DEV_CERT] },
    releases: [
      {
        versionCode: build.versionCode,
        version: '0.0.0-dev',
        status: STATUS.ACTIVE,
        reason: REASON.NONE,
        sourceHash: build.hash,
        artifacts: [],
      },
    ],
  });
  return {
    roots,
    bytes: assemble(
      body,
      signers.slice(0, 2).map((s) => signBody(body, s)),
    ),
  };
}

/** A guard of the development network that already holds its registry: `status()` is OK, as for an official build on the main network. */
export function createDevGuard({ build, nowSec }) {
  const { roots, bytes } = devSnapshot({ build, nowSec });
  const guard = new ReleaseGuard({ roots, networkId: DEV_NETWORK_ID, build, nowSec });
  guard.ingest(bytes);
  return guard;
}
