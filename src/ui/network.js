/**
 * Joins the network for the current mode (rider or driver) and returns the controller the screens talk to.
 * There is no server to log in to: the phone connects to several independent relays at once (docs/NETWORK.md).
 *
 * TODO(SAF-082): the native Android Key Attestation / iOS App Attest providers. With REQUIRE_ATTESTATION = true and no attestation verifier no peer is
 * admitted, by design, so a production build cannot yet complete a trip.
 */
import { MeshRouter, ViajecitoNode } from '../p2p';
import { Admission, PLATFORM, REQUIRE_ATTESTATION } from '../release';
import {
  BOOTSTRAP_RELAYS,
  RELAYS_WANTED,
  RelaySet,
  ROLE,
  callerCells,
  listenerCells,
  wsClientSocket,
} from '../net';
import { TripController } from '../app/controller';
import { createPricingService } from '../pricing';
import { encodeReport } from '../reports';
import { toHex } from '../p2p/bytes';
import { showBuildWarning } from './buildWarning';
import { developmentBuild, guard, platformId } from './release';
import { androidAttestationVerifier } from '../release/androidAttestation';
import { GOOGLE_ROOT_HASHES } from '../release/googleRoots';
import { nativeAttestation } from '../release/nativeAttestation';

/** The id of the app in the stores: the attestation of a peer must name this package, signed by a certificate the registry lists. */
export const ANDROID_PACKAGE = 'org.viajecito.app';

/**
 * @param {{core:object, profile:object, mode:'rider'|'driver', position:{lat:number,lng:number}, getProfile:()=>object}} o
 * `getProfile` returns the CURRENT profile (settings change while the app runs); `profile` is what the node is built from.
 */
export function startNetwork({ core, profile, mode, position, getProfile, routing = null }) {
  // A development build belongs to the development network and has no way to join the network (see src/net/policy.js).
  if (developmentBuild) throw new Error('DEV_BUILD_OFFLINE');
  const { random } = core;
  const admission = new Admission({
    guard,
    random,
    platform: platformId,
    requireAttestation: REQUIRE_ATTESTATION,
    // what OTHER phones must prove: a hardware key attestation chaining to a Google root, naming this package, a locked verified device
    attestationVerifier:
      platformId === PLATFORM.ANDROID
        ? androidAttestationVerifier({
            packageName: ANDROID_PACKAGE,
            rootSpkiSha256: GOOGLE_ROOT_HASHES,
            nowSec: core.nowSec,
          })
        : null,
  });
  // what THIS phone proves: asked of the secure hardware for this session's challenge (null in Expo Go: peers will then refuse us)
  nativeAttestation(admission.challengeForPlatform).then((e) => e && admission.setEvidence(e));

  let router;
  const relays = new RelaySet({
    id: random(16), // fresh per launch: not linkable to the identity key
    role: mode === 'driver' ? ROLE.LISTENER : ROLE.CALLER,
    cells:
      mode === 'driver'
        ? listenerCells(position.lat, position.lng)
        : callerCells(position.lat, position.lng),
    openSocket: wsClientSocket(WebSocket),
    candidates: () => [
      ...getProfile().settings.pinnedRelays.map((r) => ({
        operator: r.operator ?? null,
        endpoint: r.endpoint,
        source: 'pinned',
      })),
      ...BOOTSTRAP_RELAYS.map((r) => ({ ...r, source: 'bootstrap' })),
      ...(router?.store.relays() ?? []).map((r) => ({
        operator: r.operator,
        endpoint: r.endpoint,
        source: 'gossip',
      })),
    ],
    nowSec: core.nowSec,
    rand: () => random(1)[0] / 256,
    count: RELAYS_WANTED,
  });
  router = new MeshRouter({ carrier: relays.multi, admission });
  const node = new ViajecitoNode({
    identity: core.identity,
    carrier: router,
    random,
    kyc: profile.kyc,
    nowSec: core.nowSec,
  });
  node.onBuildWarning = showBuildWarning; // another phone refused OUR build: tell our user
  relays.fill();

  // the fuel prices come from the state's open data portal, at most once a week; until they are on the phone no price is suggested
  const pricing = createPricingService({
    fetchFn: (u) => fetch(u),
    bigStore: core.bigStore,
    nowSec: core.nowSec,
  });
  const controller = new TripController({
    node,
    pricing,
    routing,
    position,
    storage: core.storage,
    settings: () => getProfile().settings,
    driverProfile: mode === 'driver' ? profile.driver : null,
    nowMs: () => core.nowSec() * 1000,
    flags: core.flags ?? null, // the notices the network published (stage 2: filled from gossip)
    onReport: (r) => core.storage.queueReport(toHex(encodeReport(r))),
  });
  if (mode === 'driver') controller.startDriver();
  else controller.startRider();
  pricing.refresh().then(() => controller.refresh());
  // the road pack of the area (downloaded once, checked against the hash pinned in the app); without one the app prices by the straight line
  routing?.setOnline(() => getProfile().settings.onlineRoutes !== false);
  routing?.ensure(position.lat, position.lng).then(() => controller.refresh());

  const timer = setInterval(() => {
    controller.tick();
    relays.fill();
  }, 3000);
  return {
    controller,
    relays,
    stop() {
      clearInterval(timer);
      relays.leave();
    },
  };
}
