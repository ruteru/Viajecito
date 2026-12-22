# Releases and the build registry

**Rule:** a build of Viajecito can use the network only if its version and source hash appear in a registry authorised by a
quorum of the community's release-signing keys. Anything else (unregistered, revoked, below the safe floor, newer than
the registry we hold, or running on an expired registry) is blocked **by the code at the lowest layer**, and the user
sees why and how to update. There is no "continue anyway".

Code: [`src/release/`](../src/release) · tooling: [`scripts/release.js`](../scripts/release.js) · registry: [`registry/`](../registry) · CI: [`.github/workflows/`](../.github/workflows)

## Read this first: what a hash can and cannot prove

A hash the app _states about itself_ proves nothing: a malicious fork just states the official hash. So there are two
assurance levels and we keep them separate:

| Level        | What it is                                                                                                                                                                                                                                                                                                                | What it stops                                                                                          |
| ------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------ |
| **DECLARED** | The peer states `(versionCode, source hash)` and signs a fresh challenge.                                                                                                                                                                                                                                                 | Honest forks, corrupted installs, version drift, accidental incompatibility. **Not a malicious fork.** |
| **ATTESTED** | The platform vouches for the running app: Android **Key Attestation** / iOS **App Attest** produce a certificate chain rooted in Google/Apple that any phone can verify _offline_. It names the app's **signing certificate** (and, on Android, the version). The certificate must be one the registry lists as official. | A modified app, because it must be re-signed with a key that is not ours.                              |

Production sets `REQUIRE_ATTESTATION = true`. The registry, admission logic and fake-platform tests are done; the
**native providers and certificate-chain verification are not implemented yet (SAF-082)**. Until they are, production builds
are refused by every peer, deliberately, and this is a release gate (SAF-058). Do not ship before it is done and tested on real devices.

Also true even with attestation: it raises the bar, it is not absolute (rooted devices with leaked attestation keys exist).
And **KYC does not depend on this**: the identity statement and the driver credentials are signatures by the person's own key that the _counterpart's_ phone checks
cryptographically, so a hacked app cannot forge somebody else's. Build admission protects the rest: it keeps modified clients
(harvesting relayed metadata, skipping checks, spoofing safety prompts) out of the network.

## Build identity

- **`versionCode`**: monotonically increasing integer, per release.
- **`sourceHash`** (`npm run release -- source-hash`): SHA-256 over the _committed_ bytes of every tracked file that defines
  the app (docs, `registry/`, CI config and the generated `build-info.js` are excluded). Same commit ⇒ same hash on every OS.
  The tool refuses to run on a dirty working tree.
- **Artifact hashes** (`.apk`, `.aab`, Hermes bundle, `.ipa`, source archive) are listed in the registry for **audit**: anyone can
  `sha256sum` a download from GitHub Releases and compare. They are not used for admission, because the Play Store and App
  Store re-process binaries, so their final hash cannot be known beforehand.

## Which hash is trusted, and where it lives

Several hashes exist, and each one is published in the **signed registry** (hosted on GitHub Releases and GitHub Pages, and
copied phone to phone). They are not compiled into the app: a build cannot contain its own hash, and baking hashes in would mean
every older app had to be updated before it could recognise a newer official release. Only the signing roots are compiled in (and
they rotate through the registry).

| Hash                                                 | Published as                                                                                                                                                             | Used for                                                                                                   |
| ---------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------- |
| **Source hash** (`sourceHash`)                       | per release, in the registry                                                                                                                                             | the build identity peers compare against (DECLARED level)                                                  |
| **App signing certificate SHA-256**, one per channel | `platformCerts` in the registry: the Google Play App Signing certificate (shown in the Play Console), the key that signs the GitHub APKs, and the App Store app identity | what the platform attests (ATTESTED level). A modified app cannot carry it. This is the hash we trust most |
| **Artifact hashes** (APK, AAB, IPA, bundle)          | per release, in the registry and next to the downloads on GitHub                                                                                                         | people who sideload can check a file by hand with `sha256sum`                                              |

## What the other side does when a hash does not verify

Verification happens **before anything personal is exchanged**, in both directions:

1. **Hop level:** a neighbour whose build cannot be verified is ignored (nothing is relayed for it, nothing is sent to it) and receives a `REJECT`.
2. **Trip level:** `OFFER` and `VERIFY` carry only each side's build proof. The receiving phone checks it against the registry
   (and the attestation), and on failure it **automatically refuses** with a signed `DENY` and stops. The driver's credentials,
   the rider's identity and the exact locations are only sent after both proofs passed.
3. **The refused phone warns its user.** For an unregistered, revoked or unattestable build the text is: _"Tienes una app no
   verificada, podría ser una versión maliciosa no autorizada"_ (plus advice to install only from the official store or repository).
   For an outdated build it asks to update instead. If our own registry already says our build is bad, the block screen applies first.

Because a request can be sent or received by an unverified app but is refused by the honest counterpart, a modified client can
neither harvest driver identities nor start a trip with a verified phone.

## The registry (a "snapshot")

One small binary document (≈ 200 bytes + ≈ 100 per release), identical everywhere. Defined in
[`src/release/snapshot.js`](../src/release/snapshot.js). It contains:

- `seq` (only ever increases: **no rollback**), `issuedAt`, `validUntil` (**no freezing**), `minSafeVersionCode` (**forced-update floor**)
- every release: `versionCode`, `version`, `sourceHash`, `ACTIVE | REVOKED` (+ reason), audit hashes
- the official app-signing certificate digests per platform (used to check attestations)
- the signing **roots for the next registry** (`k-of-n`, strict majority): keys rotate through the registry itself, no app update needed
- signatures: valid only from distinct root keys, at least `k` of them

What the app does with it (`ReleaseGuard.status()`):

| State               | Meaning                                                                                 | User sees                                                                   |
| ------------------- | --------------------------------------------------------------------------------------- | --------------------------------------------------------------------------- |
| `OK`                | registered, active, ≥ floor, registry fresh                                             | normal app                                                                  |
| `NO_REGISTRY`       | never verified a registry (e.g. just installed)                                         | "Verifying this version. Connect to the internet or get near another phone" |
| `REGISTRY_STALE`    | registry past `validUntil`                                                              | "Refresh the list"                                                          |
| `MUST_UPDATE`       | below `minSafeVersionCode`                                                              | **Mandatory update**                                                        |
| `DANGEROUS_BUILD`   | hash unregistered (incl. a real version number with different code) or **revoked**      | "Unofficial or withdrawn version. Don't use it to travel"                   |
| `UNVERIFIED_BUILD`  | newer than any registry we hold ("future" hash)                                         | "Connect to verify"                                                         |
| `REGISTRY_CONFLICT` | two different quorum-signed registries share one `seq` (signer misbehaviour/compromise) | Network paused until a higher `seq`                                         |

In every non-`OK` state the router ignores the network, the node refuses to create, offer or accept trips, and the UI shows
only the block screen (development builds do not skip this: they belong to the development network, **"Ambiente de desarrollo"**, with a registry of their own signed by throwaway keys (`src/release/dev.js`), and have no way to reach the real network at all: see SAF-184 to SAF-186).

## Where the registry lives: trusted media

**Authority comes from the quorum signatures, not from any host.** Hosts only distribute the same bytes; a compromised host can
_withhold_ the registry but cannot _forge, alter or roll it back_. Hence several independent channels:

| Medium                                                                              | Role                                                                                           | Can               | Cannot                         |
| ----------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------- | ----------------- | ------------------------------ |
| **GitHub Release asset** `registry.bin` (`…/releases/latest/download/registry.bin`) | primary download; also hosts APKs with their hashes                                            | publish, withhold | forge or alter                 |
| **GitHub Pages** mirror (`<owner>.github.io/Viajecito/registry.bin`)                | independent second surface, cross-checked                                                      | same              | same                           |
| **The git repository** (`registry/registry.bin`, reviewed PRs, signed tags)         | public audit trail of every change and who approved it                                         | n/a               | n/a                            |
| **Phone-to-phone gossip** (`T_SNAP`)                                                | works with no internet; propagates revocations in minutes                                      | n/a               | forge (every phone verifies)   |
| **Google Play / App Store / GitHub APK**                                            | distribute the binaries. Identified by _signing certificate + versionCode_, attested by the OS | pull a binary     | make a non-official build pass |

The app only fetches from pinned HTTPS hosts (`ALLOWED_REGISTRY_HOSTS`), caps response size, verifies everything, and treats
disagreeing mirrors as `REGISTRY_CONFLICT`. Pinned URLs are set in `src/release/config.js` once the repository location is final.

## Publishing a version (order matters: authorise first, build second)

1. **Pull request** changes the code and/or `registry/draft.json` (new release, revocation, floor, key rotation). Public review.
2. After merge, `npm run release -- source-hash` on the merged commit gives the identity; it goes into the draft.
3. Each signer runs `npm run release -- body …`, **reads the printed summary**, and only then `sign` (offline, own key).
4. `assemble` combines the signatures and **refuses** unless a quorum signed. Commit `registry/registry.bin` + signatures. CI re-verifies.
5. Push tag `vX.Y.Z`. `release.yml` **fails unless the registry authorises exactly this source**, then stamps, builds, and publishes.
6. Submit the same source to Google Play / App Store.

Emergency (vulnerable or malicious build, leaked key): the same flow with `status: REVOKED` and/or a higher
`minSafeVersionCode`. It needs only `k` signers, **no new app release**, and spreads by gossip.

## Keys and governance

- Quorum is a **strict majority** (2-of-3 minimum; 3-of-5 or more recommended), keys held **offline** by different people/organisations.
- Rotation: a registry signed by the current quorum announces the next roots. Lost keys below `n-k+1` are survivable; if `k` keys are
  compromised the network must start a new `NETWORK_NAME` via an app update through the stores (they remain the last-resort anchor).
- **Tension to decide consciously:** "nobody owns Viajecito" vs "the signers decide which builds may join". The signers are a power
  centre. Mitigations: majority quorum, diverse signers, every change reviewed in public, nothing can change silently (monotonic
  `seq`, equivocation detection), and the MIT licence, anyone may fork and run their own network (change `NETWORK_NAME`, bring their
  own signers). What a fork cannot do is join _this_ network without the community's quorum. That is the point.

## What this does not do

- It does not make a rooted/compromised phone trustworthy; it only makes impersonating an official build hard.
- iOS App Attest, to our knowledge, attests the **app identity (team + bundle)** but not the build version; binding the iOS version
  needs another mechanism. Verify against Apple's current documentation before implementing (open problem).
- Platform attestation roots change over time. Shipping them inside the signed registry (so they can be updated without a release)
  is planned, not built.
- Attestation evidence is large (a few KB on Android). Today it travels in every trip handshake; caching/compacting it is future work.
- It cannot stop a user from _not updating_: they are blocked, not forced. A user who sideloads an old build simply cannot use the network.
