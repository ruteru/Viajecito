# Architecture and threat model

Companion to [SAFETY_REQUIREMENTS.md](SAFETY_REQUIREMENTS.md). Status: **design draft**: the transport is not built yet.

## Principles

1. **No operator.** No server we run, no database we hold, no admin key. If the project's maintainers disappear, the
   network keeps working (and the code is MIT).
2. **Safety logic is local and pure.** `src/core/` decides whether a ride may start. It has no network or UI dependency.
3. **Nobody is trusted to vouch for anybody**: there are no verifiers. The phone does the checks, the person signs their own statement, and the people of each trip (and, after a report, the next person) are the ones who look. The user chooses which contacts to alert.
4. **Fail closed** everywhere (see requirements).

## Components

| Component        | Where                                | Role                                                                                                                                                      |
| ---------------- | ------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Safety gate      | `src/core/gate.js`                   | Pure function; every check must pass for a ride to start.                                                                                                 |
| Trip monitor     | `src/core/monitor.js`, `geo.js`      | Route deviation, long stop, silence, missed check-in.                                                                                                     |
| PIN / plates     | `src/core/pin.js`, `plate.js`        | Secure PIN generation, constant-time compare, AR plate formats.                                                                                           |
| Share / SOS text | `src/core/share.js`, `emergency.js`  | Messages that work over plain SMS; hard-coded emergency numbers.                                                                                          |
| P2P backend      | `src/p2p/`                           | Identity, handshake, encrypted trip sessions, tamper-evident record. Details in [PROTOCOL.md](PROTOCOL.md).                                               |
| Carrier          | `src/p2p/network.js`, `src/net/`     | Dumb byte pipe between neighbouring devices. Relay carriers over WebSocket exist (several at once, key-pinned); Bluetooth and LAN carriers are not built. |
| Network          | `src/net/`, [NETWORK.md](NETWORK.md) | Relays with rooms per area cell, a directory of signed announcements, selection of independent relays. No DNS authority, no DHT.                          |
| Mesh router      | `src/p2p/mesh.js`                    | Multi-hop: bounded request flood, blind circuit relaying, public-data gossip.                                                                             |
| Public store     | `src/p2p/publicStore.js`             | The only data every phone replicates: relay announcements.                                                                                                |
| UI               | `src/ui/`, `App.jsx`                 | React Native screens, es-AR strings.                                                                                                                      |

## Backend: every phone is a node

See [PROTOCOL.md](PROTOCOL.md) and [DATA_CLASSIFICATION.md](DATA_CLASSIFICATION.md). In short: no operator; every phone is a node that
relays for others and replicates a small set of public data, while trip data lives only on the two phones involved, end-to-end
encrypted; each trip leaves a signed, tamper-evident record on both phones.

The **carrier** (how bytes reach the other phone) is deliberately separate and replaceable. Candidates: open relays
(e.g. Nostr relays carrying opaque blobs), WebRTC data channels with relay signaling, Bluetooth / Wi-Fi Direct for nearby
matching. The protocol does not depend on any of them, and none is trusted.

### Nobody verifies anybody

There is no verifier role. Each phone runs the automatic checks (DNI barcode, CUIL, BCRA, live face) and the person signs their own
statement (docs/KYC.md). What a machine cannot prove (that the person is the one on the card, that a licence or a policy is genuine) is corrected
by the people: the person on the other side looks at the photo, the car and the plate, and a mismatch is reported; independent reports publish a
warning for that identity key and the next person offered a trip with that account decides with the warning in front of them
(docs/REPUTATION.md). Nobody can suspend an account.

## Network: no authority, no server logic

Phones do not meet through DNS or a company's servers. They connect through several independent **relays**: byte pipes with a room per area cell, identified by their **key** (never by a name), that forward frames they cannot read and decide nothing.
Anyone can run one (`npm run relay`). Everything a relay claims is verified end to end by the phones; the worst a relay can do is drop or delay traffic and observe coarse metadata, which is why every phone uses several at once.
How discovery works, what a relay sees, how relays are found and chosen, and what is not built: **[NETWORK.md](NETWORK.md)**.

## Threat model (draft)

| Threat                                                                         | Mitigation (planned or existing)                                                                                                                                     |
| ------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Someone enters a car that isn't theirs                                         | PIN (SAF-006) + plate check (SAF-005) + driver photo (SAF-045)                                                                                                       |
| Fake driver / stolen documents                                                 | The checks and the live face (SAF-120), the rider looking at the person and the car, reports and warnings (SAF-042), license/VTV/insurance expiry (SAF-002–004, 007) |
| Abduction / driving off-route                                                  | Route deviation, long stop, silence alerts (SAF-011/012/015), check-ins (SAF-013), SOS (SAF-020)                                                                     |
| Rider coerced into answering "I'm OK"                                          | Discreet SOS / duress option (SAF-024), design pending                                                                                                               |
| Stalking via location data                                                     | Location only to the rider's own contacts, E2E encrypted (SAF-030), coarse area before accept (SAF-034), no phone numbers shared (SAF-035)                           |
| Malicious relay / curious relaying phone                                       | Blind relaying: E2E encryption, no keys, no storage; it can drop or delay but not read or alter undetected                                                           |
| Spam / resource exhaustion of phones                                           | Signature + age checks before relaying, flood TTL 4, caps on circuits, items and items per signer                                                                    |
| Eclipse (attacker owns all your neighbours)                                    | Multiple carriers; stale-registry warning (SAF-072)                                                                                                                  |
| Forged / edited evidence                                                       | Hash-chained entries + signed checkpoints; offline `verifyRecord` (SAF-060)                                                                                          |
| Replay, injection, reordering                                                  | Per-direction AEAD keys, strict sequence numbers, frames bound to trip id                                                                                            |
| PIN brute force by a driver                                                    | 3 attempts then abort (SAF-006)                                                                                                                                      |
| Driver edits their credentials in transit                                      | The credentials are signed by the driver's key and checked by the rider's phone                                                                                      |
| Modified / forked / re-skinned client joins the network                        | Build admission at every hop and end-to-end against a quorum-signed registry; platform attestation (SAF-080–082)                                                     |
| Hosting compromised (GitHub, mirror, store listing)                            | Authority = quorum signatures; several channels + gossip; the host can withhold but not forge                                                                        |
| Rollback / freeze of the registry                                              | Monotonic `seq`, `validUntil`, equivocation → network pause                                                                                                          |
| Signing key theft                                                              | k-of-n strict majority, offline keys, rotation inside the registry                                                                                                   |
| Escrow contract bug, look-alike contract or token                              | Minimal ownerless contract with adversarial tests, audit gate (SAF-105), official addresses compiled in and registry-authorised, every field verified by the phone   |
| Malicious chain RPC                                                            | Fields compared exactly; multi-RPC check planned (SAF-102)                                                                                                           |
| DNS hijack, poisoned answer or man in the middle sends a phone to a fake relay | The relay must prove it holds the pinned key; a wrong key is refused. A hostile relay still sees metadata                                                            |
| One operator isolates a phone (eclipse)                                        | Several independent relays chosen by operator and domain, automatic replacement, a degraded warning                                                                  |
| Relay flooding or abuse                                                        | Frame size, rate and room limits, disconnects, introductions required to reach a phone                                                                               |
| Tampered app build                                                             | Signed, reproducible builds (SAF-056)                                                                                                                                |
| Malformed input bypassing checks                                               | Fail-closed gate; tests for bad input                                                                                                                                |
| Drivers harmed by riders                                                       | Same protections for drivers (SAF-008), blocklists and reports (SAF-040/041)                                                                                         |

## Known limits

- iOS/Android do not let an app send SMS silently, so "alert my contacts" prepares a message the user must send.
- Foreground location only in this version; reliable background tracking needs more permissions and review.
- Without a central party there is no support desk and no central ban. Local blocklists and the warnings of independent reports are the substitute.

## Open problems (help wanted)

1. What replaces a person checking a document, for the drivers' papers (licence, VTV, insurance), without a registry we can use.
2. A duress mechanism that works when the rider is being watched.
3. Offline maps and route planning without a paid or centrally controlled provider (OpenStreetMap-based).
4. What the app does with no peers online (cold start in small towns).
5. Which insurance coverage and licenses Argentine rules actually require for paid passenger transport, by jurisdiction.
6. A legal structure (or none) that fits "nobody owns anything" without exposing volunteers.
