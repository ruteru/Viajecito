<p align="center">
  <img src="assets/icon/logo-256.png" alt="Viajecito logo: the front right corner of a small white car on a blue background" width="160" height="160">
</p>

# Viajecito

**Serverless app for rides and travel, built for Argentina first. Public safety comes before everything else.**

> ⚠️ **Status: pre-alpha. Not safe for public use.** There is no peer network yet and no driver verification.
> The app deliberately refuses to match real people until the release gates in
> [docs/SAFETY_REQUIREMENTS.md](docs/SAFETY_REQUIREMENTS.md#release-gates) are met.
> Do not distribute builds of this project to the public before then.

**Web site:** FAQ and technical documentation, in English and Spanish (GitHub Pages, built from `site/` and `docs/` by `npm run build:site`).

## What is Viajecito?

An open-source mobile app (React Native + Expo, plain JavaScript) that lets riders and drivers find each other
**without a company in the middle**:

- **Serverless**: no operator-run backend, no central database, no account on someone's server.
  Every phone is a node: it relays for others and replicates a small public dataset, while each trip's private data lives only
  on the two phones involved. Trips only exist while both people are connected; with more phones online there are more paths.
- **Nobody owns it**: MIT licensed, no company, no foundation, no token, no ads, no data sales.
  Contributors do not earn money from the project and do not own any part of it.
- **Nobody holds your money, nobody takes a cut, and no company is in the path.** Pay directly by bank transfer or cash, or in the app through an ownerless on-chain escrow in a stablecoin (network fees only). The app does **not** convert currencies and integrates no exchange or ramp: drivers say which methods they take so you pay with what you already hold. The app makes the fare, the payment and the car's condition tamper-evident, drivers choose their own risk policy, and disputes are decided by community arbiters, see [docs/PAYMENTS.md](docs/PAYMENTS.md) and [docs/DEFI_PAYMENTS.md](docs/DEFI_PAYMENTS.md).
- **Argentina first**: Spanish (es-AR) UI, Argentine plates, documents (licencia profesional clase D, VTV, seguro)
  and emergency numbers (911, 144, 102, 107). Other countries come later, through contributors who know them.

## Screenshots

Taken on a development build, with simulated people and made up data: the passenger is "Cosme Fulanito", the driver is "Carlos Demo", and the
position is fixed at the Obelisco in Buenos Aires, so nothing of a real person or place is in a picture.

<table align="center">
  <tr>
    <td align="center"><img src="docs/screenshots/welcome.png" width="200" alt="Welcome"><br><sub>Welcome</sub></td>
    <td align="center"><img src="docs/screenshots/home.png" width="200" alt="Home"><br><sub>Home</sub></td>
    <td align="center"><img src="docs/screenshots/price.png" width="200" alt="Ask for a ride"><br><sub>Ask for a ride</sub></td>
    <td align="center"><img src="docs/screenshots/drivers.png" width="200" alt="Available drivers"><br><sub>Available drivers</sub></td>
  </tr>
</table>

<table align="center">
  <tr>
    <td align="center"><img src="docs/screenshots/boarding.png" width="200" alt="Check before boarding"><br><sub>Check before boarding</sub></td>
    <td align="center"><img src="docs/screenshots/blocked.png" width="200" alt="The safety check says no"><br><sub>The safety check says no</sub></td>
    <td align="center"><img src="docs/screenshots/trip.png" width="200" alt="Trip in progress"><br><sub>Trip in progress</sub></td>
    <td align="center"><img src="docs/screenshots/finished.png" width="200" alt="Trip finished"><br><sub>Trip finished</sub></td>
  </tr>
</table>

<table align="center">
  <tr>
    <td align="center"><img src="docs/screenshots/account.png" width="200" alt="Account"><br><sub>Account</sub></td>
    <td align="center"><img src="docs/screenshots/payments.png" width="200" alt="Payment methods"><br><sub>Payment methods</sub></td>
    <td align="center"><img src="docs/screenshots/contacts.png" width="200" alt="Trusted contacts"><br><sub>Trusted contacts</sub></td>
    <td align="center"><img src="docs/screenshots/activity.png" width="200" alt="Activity"><br><sub>Activity</sub></td>
  </tr>
</table>

## Public safety first

This is the project's first rule and it overrides features, schedule and convenience. In short:

1. **No ride starts unless every safety check passes** (declared driver documents in date, matching plate, matching PIN,
   at least one trusted contact). The check _fails closed_: missing or malformed data blocks the ride.
2. **SOS works offline**, calls 911 with one tap, and never depends on a server, an account or remote config.
3. **Riders are watched over, not tracked by us**: live trip details go only to the rider's own trusted contacts.
4. **Everybody is identity-verified, and each side sees who the other is before anyone drives.** **Nobody verifies anybody**: each phone runs the checks (the ID card read by the camera, the CUIL and registry lookup derived from it, live face) and the person signs their own statement; the two phones then exchange name and photo over the end-to-end encrypted session, and nobody else can read them. What a machine cannot prove is corrected by the people: a wrong person, car or plate is reported, and the next person offered a trip with that account is told and decides. See [docs/KYC.md](docs/KYC.md).
5. **Only official builds can use the network.** Every build's version and source hash must be in a registry signed by a quorum of the community; anything else (a fork, a modified copy, a withdrawn or outdated version) is blocked by the code itself, at every hop and in every trip. The honest phone on the other side refuses automatically, **before any personal data is exchanged**, and the phone with the unverified app warns its user. See [docs/RELEASES.md](docs/RELEASES.md).
6. **A safety requirement that cannot be met blocks the release.** We would rather ship nothing than ship something unsafe.

The full, numbered list (SAF-001 …) with the current implementation status is in
**[docs/SAFETY_REQUIREMENTS.md](docs/SAFETY_REQUIREMENTS.md)**. Every contribution is reviewed against it.

### What this app cannot do

Be honest about the limits, they are why the release gates exist:

- It cannot stop a determined bad actor. Verification lowers risk; it does not remove it.
- With no central party, there is no "support team" to call. Trusted contacts, the people of each trip,
  and the emergency services are the safety net.
- Opening an SMS to your contacts requires a tap (iOS/Android do not let apps send SMS silently).
- It cannot guarantee anyone's identity, intentions or driving. Riders and drivers must use their own judgement.

## Disclaimer and liability

Viajecito is free software provided **"as is", without warranty of any kind** (see [LICENSE](LICENSE)).
It is **not** a transport company, taxi service, employer, insurer or intermediary of any commercial
service. It does not provide, offer or guarantee any trip. Every rider and driver acts on their own responsibility.
**In an emergency, call 911.**

The authors and contributors are individuals publishing source code. They do not operate any network,
verify any person or control any trip.

> A disclaimer is not a shield. Whether and how Argentine law (consumer protection, transport regulation,
> criminal law) applies to publishing or distributing software like this has **not been reviewed by a lawyer yet**.
> Getting that review is a release gate ([SAF-054](docs/SAFETY_REQUIREMENTS.md#release-gates)). If you plan to
> distribute builds to the public, get local legal advice first.

## Architecture in one minute

```
 Rider phone ──signed/encrypted events──▶  open relays (anyone can run)  ◀── Driver phone
      │                                                                          │
      ├─ safety gate (src/core/gate.js)  ◀── credentials signed by the driver, identity of both sides
      ├─ trip session (src/p2p): E2E encrypted, ~40 B location frames, signed hash-chained record
      ├─ trip monitor (route deviation, long stop, missed check-in)
      └─ SOS: tel:911 + SMS to trusted contacts (works offline)
```

- `src/core/`: pure JavaScript, no React, no network. Safety rules (the gate, trip monitor, SOS text) live here and are unit-tested.
- `src/p2p/`: the "backend": every phone is a node. Compact binary protocol, end-to-end encryption, a relaying mesh, and signed
  tamper-evident trip records. Pure JavaScript, no server. See [docs/PROTOCOL.md](docs/PROTOCOL.md) and
  [docs/DATA_CLASSIFICATION.md](docs/DATA_CLASSIFICATION.md) (what stays on 2 phones vs what every phone replicates).
- `src/ui/`: React Native screens (Spanish strings in `src/ui/strings.js`) and device glue (`device.js`).
- `App.jsx`: entry point.

Details and the threat model: [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

## Current state

| Area                                                                                                                                                                                                                                                                                      | State                                                                                                                                                                                                                                                                      |
| ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Safety gate (plate, PIN, document expiry, identity of both sides, trusted contact)                                                                                                                                                                                                        | ✅ implemented + tested                                                                                                                                                                                                                                                    |
| Trip monitor (route deviation, long stop, silence, missed check-in)                                                                                                                                                                                                                       | ✅ logic + tests; ⏳ no route planning yet                                                                                                                                                                                                                                 |
| SOS (911) and "alert my contacts"                                                                                                                                                                                                                                                         | ✅ basic (needs a device test)                                                                                                                                                                                                                                             |
| P2P backend: handshake, E2E-encrypted trip sessions, signed trip records, evidence verification                                                                                                                                                                                           | ✅ implemented + tested (in-memory carrier)                                                                                                                                                                                                                                |
| Mesh: multi-hop relaying through other phones, public-data gossip (relay announcements)                                                                                                                                                                                                   | ✅ implemented + tested (simulated network)                                                                                                                                                                                                                                |
| Payments and disputes without an intermediary: co-signed fare, receiver-only payment confirmation, driver risk policy, hashed car evidence, claims, arbiter panels, rulings and receipts                                                                                                  | ✅ implemented + tested (no UI, no arbiter pool or transport yet)                                                                                                                                                                                                          |
| Discovery: relays with rooms per area cell, key-pinned and plural (no DNS authority), signed relay directory, reference relay server                                                                                                                                                      | ✅ implemented + tested, including over real WebSockets; ⏳ **no relays run yet**, no local (Bluetooth/LAN) discovery                                                                                                                                                      |
| Identity verification (KYC): commitments with selective disclosure, an identity statement signed by each person, end-to-end exchange before the trip, minors and name-match checks, encrypted vault                                                                                       | ✅ implemented + tested, with passenger and driver verification screens; ⏳ no document scanning, **no verifier with state (RENAPER) access yet**                                                                                                                          |
| In-app stablecoin escrow: ownerless reference contract (26 tests), fixed-rate fare, on-chain verification before the trip starts                                                                                                                                                          | ✅ protocol and contract tested; ⏳ **not audited, not deployed, no wallet or UI; no ramps, by design**                                                                                                                                                                    |
| Build registry: quorum-signed, anti-rollback, forced updates, per-hop and end-to-end admission, block screen                                                                                                                                                                              | ✅ implemented + tested                                                                                                                                                                                                                                                    |
| Platform attestation (Android Key Attestation / iOS App Attest) so a lying fork can't pass                                                                                                                                                                                                | ⏳ not implemented, **production builds are refused by design until it is**                                                                                                                                                                                                |
| Key ceremony, pinned registry URLs, first real release                                                                                                                                                                                                                                    | ⏳ not started                                                                                                                                                                                                                                                             |
| App UI: lock on every open (PIN + biometrics), passenger and driver in one app with a profile switch, verification flows, payment methods (passenger) and payouts (driver only), full trip screens for both roles                                                                         | ✅ implemented, render-tested and tried on an Android phone; see [docs/APP.md](docs/APP.md) for what it does not do                                                                                                                                                        |
| Real carrier (relays / WebRTC / Bluetooth) running in production                                                                                                                                                                                                                          | ⏳ not started (the code exists, no relays are deployed)                                                                                                                                                                                                                   |
| Face check against the ID photo with a random head-turn sequence, depth from the turn, a light response test, anti spoofing, and glasses, mask and light checks, on the phone (YuNet, SFace, MiniFASNet, FaceAttribNet, ONNX Runtime Web in a WebView without network)                    | 🟡 works on real photos in tests; basic, not calibrated on ID cards, see [docs/KYC.md](docs/KYC.md)                                                                                                                                                                        |
| Maps, route planning, offline tiles, address search                                                                                                                                                                                                                                       | ⏳ not started (the map is a placeholder, see [docs/APP.md](docs/APP.md))                                                                                                                                                                                                  |
| Reputation: co-signed receipts in append only ledgers, forks, omissions and rollbacks detected, ratings as facts, trip farm detection, ids that change and that only a threshold naming committee can resolve, impersonation reports and flags ([docs/REPUTATION.md](docs/REPUTATION.md)) | 🟡 data model and checks tested; ⏳ network gossip, witnesses, screens; the first key is not yet tied to the person                                                                                                                                                        |
| Price: index from distance and the local fuel price (open data of the state) learned from what other users agreed, offers within limits like "Poné tu precio", car and motorbike ([docs/PRICING.md](docs/PRICING.md))                                                                     | 🟡 index, limits, offers in the protocol and screens tested; ⏳ publication of price samples, calibration with real trips, legal review of the motorbike variant                                                                                                           |
| Routing and turn by turn: on-phone A* over OpenStreetMap road packs (car and motorbike, turn restrictions, one ways), instructions in Spanish, off route detection, route for the trip monitor ([docs/ROUTING.md](docs/ROUTING.md))                                                       | 🟡 router, builder, navigator, server routes (OSRM compatible), OpenStreetMap map and screens tested; real Argentina data checked (Greater Buenos Aires: 19 MB, 40 to 110 ms per route); ⏳ no pack published yet, seen on a real phone, production tile and route servers |
| Reports, blocklists                                                                                                                                                                                                                                                                       | ⏳ not started                                                                                                                                                                                                                                                             |

In development builds, _Account > Development > Demo mode_ simulates a nearby driver or passenger inside the phone so a whole trip can be tried with one device.

## Getting started

Requirements: Node.js 20+ and the [Expo Go](https://expo.dev/go) app or an emulator.

```bash
git clone https://github.com/<your-user>/Viajecito.git
cd Viajecito
npm install
npm test          # unit tests for the safety core
npm start         # then scan the QR code with Expo Go
```

Development builds are, by design, **not part of the real network** (they are not in the release registry): they belong to **"Ambiente de desarrollo"**, a network of their own with a registry of its own, no way to reach any other phone, and a simulated neighbourhood inside the phone.

## Contributing

Contributions are welcome, and strictly non-commercial: nobody gets paid for this, nobody owns it.
Read **[CONTRIBUTING.md](CONTRIBUTING.md)** first. The short version: safety requirements come first,
every behavior change needs a test, and anything touching safety needs a second reviewer.

Found a vulnerability or a safety hole? Do **not** open a public issue, see [SECURITY.md](SECURITY.md).

## License

[MIT](LICENSE). No contributor license agreement; contributors keep the copyright of their work
and license it to everyone under the MIT terms.
