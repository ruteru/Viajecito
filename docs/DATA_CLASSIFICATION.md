# Data classification: who may hold what

Every phone is a node, so every phone _could_ store anything. The rule that keeps people safe is a strict split of
data into four classes. **Default to the most private class**; moving data to a more public one needs a PR that
justifies it against the checklist at the bottom.

| Class         | Held by                                | Readable by         | Examples                                                                                                                                                                                                                                                                                                                              | On the network                                          |
| ------------- | -------------------------------------- | ------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------- |
| **LOCAL**     | 1 phone                                | that phone          | **the verified identity credential (document data and photo, encrypted at rest)**, identity seed, trusted contacts and their phone numbers, profile name, trip PIN, trip ephemeral keys                                                                                                                                               | never leaves the device                                 |
| **PAIR**      | exactly 2 phones (rider + driver)      | those 2 phones      | driver name, plate, vehicle, documents' dates, all signed by the driver's key (`CREDS`); rider identity key and **exact** pickup/drop-off (`ACCEPT`); every live location, PIN, SOS, check-in and alert; **the counterpart's name and photo (identity disclosure)**; the signed trip record, which holds identity only as commitments | end-to-end encrypted; **other phones relay it blindly** |
| **TRANSIENT** | nobody (relays keep it for minutes)    | everyone, by design | the ride `REQUEST`: throw-away key, ~5 km area cell, time. Relays also keep `trip id → neighbour` routing hints for ≤ 15 min idle                                                                                                                                                                                                     | flooded ≤ 4 hops, expires in 120 s                      |
| **PUBLIC**    | **every** phone (replicated by gossip) | everyone            | the **signed build registry** (which app versions are official) and **relay announcements** (a relay's key, endpoint and region)                                                                                                                                                                                                      | signed, tiny, bounded                                   |

## What a relay server sees

Relays are servers run by volunteers, not phones that relay for each other. A relay sees the **METADATA** of the people connected to it (IP address, the area cells they join, when they talk, frame sizes) and **none of the content**. Details and mitigations: [NETWORK.md](NETWORK.md).

## What relaying phones can and cannot learn

A phone that forwards someone else's trip sees: an opaque 8-byte trip id, which neighbour sent a frame and which neighbour
receives it, frame sizes and timing. It **cannot** read content, forge or alter frames undetected (AEAD + signed checkpoints),
learn names, plates, identity keys or locations, or keep a usable copy: it has no keys and does not store the frames.

It _can_ tell that a trip is happening and drop or delay frames (denial of service). This is not onion routing: your direct
neighbour knows your carrier address. Stronger anonymity is future work.

## The one exception we do not control: the chain

If the in-app escrow is used, the escrow's existence, the rider and driver addresses, the amount, the timing and the outcome are public **on the blockchain**, forever. That is not an Viajecito dataset and cannot be deleted. No names, plates, locations or protocol trip ids go on chain. See [DEFI_PAYMENTS.md](DEFI_PAYMENTS.md#privacy-the-chain-is-public).

## Deliberately NOT public

- **Driver credentials.** They are shown per offer, only to the rider who asked. Publishing them would
  create a public directory linking names, plates and keys.
- **Dispute claims, evidence and rulings.** They go to the parties and their arbiters, sealed. There are no public traces: a ruling goes into the debtor's reputation, not into a list.
- **Reports about people.** They go signed to the naming committee, which publishes a warning for an identity key only when independent people reported the same thing (docs/REPUTATION.md). Public accusations by a single party
  are a defamation and harassment vector.
- **Positions, trip history, driver "availability" beacons.** A broadcast of where a driver works is a tracking feed.
- **Ratings/reputation.** Designed in [REPUTATION.md](REPUTATION.md): the public ledger holds only profile ids (hashes), receipt hashes, outcomes, payment kind, day and closed-list facts; never names, places, times or amounts. Still needs the privacy review (SAF-044) before anything is replicated, because a profile id can be computed by anyone who knows a CUIL.

## Checklist for making data PUBLIC

All must be true:

1. Signed by its author and verifiable by anyone.
2. Contains no personal data (names, documents, phone numbers, locations, plates).
3. Harmless if copied and kept forever by anyone.
4. Small, with a hard cap per signer and per node (storage and bandwidth are the user's, on a phone).
5. Useful to _everybody_, not just two people. Otherwise it is PAIR.

## Consequences for availability

- The more phones online, the more paths, relays and copies of public data: the network gets _better_ with size.
- The minimum viable network is **two phones in direct contact** (one rider, one driver). Nothing else is required.
- Public data (revocations) is only as fresh as the last time a phone was connected to others. The app must tell the user
  when its revocation list is stale (SAF-072).
