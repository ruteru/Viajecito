# Viajecito protocol (v1 draft)

Implemented in [`src/p2p/`](../src/p2p). Plain JavaScript, [@noble](https://github.com/paulmillr/noble-curves) crypto only
(Ed25519, X25519, HKDF-SHA256, ChaCha20-Poly1305, SHA-256). Covered by `src/p2p/p2p.test.js`.

## Model: every phone is a node

There is no backend. Each phone is the _only_ authority over its own keys and trip data, and every phone also helps
the others. The minimum network is two phones in direct contact; more phones add paths, relays and copies of public data.
Data is split in four classes, see [DATA_CLASSIFICATION.md](DATA_CLASSIFICATION.md): **LOCAL** (1 phone), **PAIR** (the 2 phones
of a trip, end-to-end encrypted), **TRANSIENT** (ride requests, minutes) and **PUBLIC** (replicated everywhere).

- **Nothing happens with fewer than two live devices.** A trip exists only after a 3-message handshake. If the peer goes
  silent (or the link drops) the session stops (`PEER_LOST`, flagged as an incident) instead of continuing alone.
- **Carriers** (`network.js`) are dumb pipes between _neighbours_ (open relays, WebRTC, Bluetooth/Wi-Fi Direct…). Untrusted,
  replaceable. Only an in-memory carrier exists today.
- **The mesh router** (`mesh.js`) turns neighbours into a multi-hop network. A phone cannot accept inbound internet
  connections (NAT, OS limits, battery), so "server" means _authority, storage and forwarding_ reached through carriers.

### Build admission (the lowest layer)

Before anything else, phones prove which build they run ([RELEASES.md](RELEASES.md)):

- **Hop level.** On connecting, each side sends `HELLO(nonce)`; the answer is `PROOF(registry seq, build proof)` bound to
  `H(nonce, checker address, prover address)`: a proof relayed by a man in the middle fails. Neighbours that fail are ignored (their
  frames dropped, never relayed for, never sent trip data) and get a `REJECT(reason)`. Registry snapshots (`SNAP`/`SNAPGET`) flow even
  to refused peers, so an outdated phone learns it must update. A new registry re-judges every neighbour on the spot.
- **End to end.** `OFFER` and `VERIFY` carry only each side's build proof, bound to that trip's keys. Credentials, identity and exact
  locations follow only after both proofs verified (see the handshake table). A compromised relay in the middle cannot vouch for a
  modified counterpart, a failed proof ends in a signed `DENY`, and the later long-term signatures cover the proofs, so the trip record shows which
  build each party ran.
- A phone whose **own** build is not allowed does nothing: no relaying, no requests, no offers.
- Cost: ≈ 134 B per proof without attestation (a few KB more with platform attestation).

### Mesh behaviour

| Traffic                               | Behaviour                                                                                                                                                                                                                                                                                                                         |
| ------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `REQUEST` (ephemeral)                 | Flooded up to **4 hops** inside a 2-byte wrapper (`0x20 \| ttl`), deduplicated. Relays check the signature and age before forwarding, and learn _"the rider is behind this neighbour"_.                                                                                                                                           |
| `OFFER` / `ACCEPT` / `DATA` (private) | Forwarded along the **circuit** learned from the request. `OFFER` records which neighbour each driver's offer came from; `ACCEPT` carries a 4-byte tag that selects the chosen driver's path and locks the circuit. Relays forward blindly and keep only `trip id → two neighbours` (≤ 2000 circuits, dropped after 15 min idle). |
| Public items                          | Inventory gossip: new item → `INV` (8-byte ids) to neighbours → `GET` for what's missing → item. On connecting, neighbours exchange inventories, so late joiners catch up. Items are verified before being stored or forwarded; ≤ 100 per signer, ≤ 2000 per node.                                                                |
| Liveness                              | Peers are not neighbours any more, so silence is the signal: 15 s keep-alives (≈ 26 B, not recorded) and `PEER_LOST` after 45 s without frames.                                                                                                                                                                                   |

## Handshake: builds are verified before anything personal moves

| #   | Message   | Size                            | From to                     | Contains                                                                                                                                                                                                              |
| --- | --------- | ------------------------------- | --------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | `REQUEST` | **110 B** (112 B while flooded) | rider, flooded up to 4 hops | throw-away trip key, ~5 km area cell, time, vehicle type (car/moto), km (to a tenth), the price the rider offers, signature. **No identity, no exact location.** Valid 120 s.                                         |
| 2   | `OFFER`   | 193 B                           | driver to rider (sealed)    | **only the driver's build proof.** Nothing personal.                                                                                                                                                                  |
| 3   | `VERIFY`  | 197 B                           | rider to driver (sealed)    | **only the rider's build proof**, sent after the rider verified the driver's build.                                                                                                                                   |
| 4   | `CREDS`   | ~230 B                          | driver to rider (sealed)    | identity key, name, plate, vehicle type (car or motorbike), make, model, license class, expiry dates, the price asked, **all signed by the driver's key**. Sent **only after** the driver verified the rider's build. |
| 5   | `ACCEPT`  | ~140 B                          | rider to driver (sealed)    | identity key, signature binding it to this trip and to the rider's build proof, **exact** pickup and drop-off                                                                                                         |

About 960 bytes in total without platform attestation (a few KB more with it). If either build proof fails, that side sends a
signed `DENY(reason)` back and the exchange stops there: **no credentials, no identity and no location ever leave the refusing phone**.
`DENY` is signed with the sender's trip key, so only the real counterpart can refuse a trip, and it reaches the refused phone through the
same blind relays, which route it by the 4-byte tag. The refused phone shows its user the "unverified app" warning (UI: `src/ui/buildWarning.js`).

Exact locations are revealed only to the driver the rider accepted (SAF-034). Phone numbers never appear on the wire (SAF-035).
Session keys come from X25519 between the two trip keys; one key per direction, so a `(key, seq)` nonce never repeats and
no nonce is sent.

## Trip frames (~40 bytes for a location update)

```
DATA = 0x10 | tripId (8) | seq (varint, 1–3) | AEAD( kind (1) | t (varint) | payload ) | tag (16)
         location payload = lat int32 + lng int32 (1e-5° ≈ 1.1 m)
```

Frames must arrive strictly in order; replays, gaps and reordering are rejected. Kinds: `LOC`, `PIN`, `PLATE`, `START`,
`START_ACK`, `START_REFUSED`, `CHECKIN`, `ALERT`, `SOS`, `END`, `CHECKPOINT`, and the money entries `FARE`, `FARE_OK`, `PAY_CLAIM`,
`PAY_OK`, `PAY_MISSING`, `EVIDENCE` (see [PAYMENTS.md](PAYMENTS.md)).

## Traceability without surveillance

The requirement is: after an accident, investigators can reconstruct what happened and connect it to real people.
The design gives that **without anyone holding a master copy**:

1. **Tamper-evident log.** Each participant authors a hash chain of their own entries. A signed **checkpoint** over the
   chain head is sent at start, every 10 location updates, on any alert/SOS, and at the end. Cheap on the wire (no per-entry
   signature) but edits, deletions and reordering are detectable.
2. **Co-signed start and end.** The driver's `START_ACK` and both `END` entries commit each side to the other's chain head,
   so neither can later deny the trip or rewrite what the other recorded.
3. **Both participants keep the full record** (`session.exportRecord()` → `encodeRecord()`), and anyone can check it
   offline with `verifyRecord()`, trusting neither participant. It yields a merged timeline (who, when, where), the trip's
   exact pickup/drop-off and both identity keys.
4. **Real-world correlation goes through people, not a database.** A key is tied to a real person by the identity that person's own
   phone verified and signed (docs/KYC.md). Investigators (with the participants' consent or a court order) get the record from the
   phones and ask the participants to reveal the identity committed in it; the record holds only the commitments.
5. **Incidents are kept.** Trips with SOS, alerts, wrong-plate blocks or a lost peer are flagged `incident` and are exempt
   from the default purge (SAF-063).

### What we deliberately did NOT build

- **No central log, escrow or master key, no "lawful intercept" backdoor.** A system that lets _someone_ trace every
  trip is a stalking and coercion tool for whoever controls or breaches it, and "nobody owns Viajecito" would no longer be true.
- **No tracking of riders by default.** Live location goes to the rider's own trusted contacts only.

### Evidence strength (be precise in court)

- Up to the last **checkpoint**: signed by the author's identity key, non-repudiable.
- After the last checkpoint: authenticated to the counterpart only (AEAD), not independently provable. Checkpoints every
  10 updates (≈50 s at 5 s sampling) bound this window; `verifyRecord().coverage` reports it.
- Timestamps come from each phone's clock (checked only loosely: requests older than 120 s are ignored). They are evidence, not proof.
- If **both** phones are destroyed or wiped, the record is gone. Mitigation (planned): encrypted capsules to the rider's
  trusted contacts.

## Open decisions

1. **Retention vs. tracing.** Default purge is 30 days (SAF-032) except incidents (SAF-063). Is 30 days enough for a
   late report? Longer retention means more sensitive location data at rest.
2. **Storage.** Records contain locations: at-rest encryption (key in secure storage) is not implemented yet.
3. **Carrier & discovery** for real networks, and anti-spam for `REQUEST` floods (rate limits per neighbour).
4. **Route failover.** If a relay on the circuit dies the trip ends (`PEER_LOST`, contacts alerted) rather than silently re-routing: rebuilding a circuit safely needs an authenticated route-update message that relays can verify. Not designed yet.
5. **Eclipse attacks.** An attacker controlling _all_ of a phone's neighbours can hide warnings or drop trips. Mitigation: several independent carriers, and the stale-list warning (SAF-072).
6. **Padding/metadata.** Frame sizes and timing leak that a trip is happening to whoever carries the bytes.
