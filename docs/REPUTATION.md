# Reputation, names and reports

A public reputation that **cannot be edited, invented or quietly rewritten, and that marks itself invalid when somebody tries**, with names that **change over time and that only the network can resolve**, with **warnings about impersonation** that reach the next person, and with **detection of trip farms**. Nothing here is run by one party: every phone checks everything, and the few things only "the network" can do are done by a committee of independent nodes (below). Stage 1 is built and tested in `src/reputation/`, `src/naming/` and `src/reports/`; wiring them to gossip and screens is stage 2.

## What "immutable" means here

There is no server and no blockchain, so nobody can _prevent_ a person from hiding data or lying on their own phone. What the design guarantees is that **every copy that was altered, cut, forked or invented is detected by whoever looks, with a proof anyone can verify, and is marked invalid**. A reputation that does not verify has no number at all.

## Names: who can see what

A person has three names:

| Name           | What                                                                                                      | Who knows it                                                                                                              |
| -------------- | --------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------- |
| **Root**       | 32 bytes from a threshold oblivious function of the CUIL (`src/naming/oprf.js`). Stable, never published. | The owner, and the naming nodes                                                                                           |
| **Dynamic id** | `H(root, epoch)`, new every 7 days. This is what appears in public checkpoints.                           | Anybody sees it, **nobody without the root can link two of them or go back to the root**; the naming nodes can resolve it |
| **Ledger id**  | The hash of the ledger's first key. The name the ledger's own copies carry.                               | Whoever holds a copy; it leads to neither the root nor the person without the nodes                                       |

**Why users cannot search backwards.** The root is `H(CUIL, K * HashToGroup(CUIL))` where `K` is a secret that nobody holds whole: it is split with Shamir sharing among `n` naming nodes and any `t` answer. The client **blinds** the CUIL (the nodes never see it), each node multiplies the blinded point by its share and proves it did (Chaum-Pedersen), the client combines `t` answers and unblinds. So: nobody can compute a root offline, a table of CUIL to id cannot be built, a published id cannot be checked against a guess, and every guess costs an online query that each node limits per device (5 an hour). Querying for somebody else's CUIL stays possible but rate limited per attested device, and registering a root for somebody else needs the evidence below.

**What the network can do.** The nodes keep the table of registered roots, so given a dynamic id and an epoch they find the profile. They do it only for a purpose their policy accepts (suspension after a ruling, a flagged impersonation, audit), and **every call, allowed or not, is written in a signed log**.

**Who the network is.** A committee of independent, community run, plural and replaceable nodes whose keys and public shares are published in the signed release registry, like the relays and the release signers. In this stage the key shares come from a trusted dealer (`dealShares`) for tests only: a real network needs a **distributed key generation ceremony** (no party ever sees `K`), as the release keys do. Not built.

**What one node can do, plainly.** It knows pseudonymous roots, so it can follow a profile across epochs. It cannot turn a root into a CUIL (that needs `t` shares). `t` nodes colluding could try guesses offline: `t` must be large enough and the nodes independent. If fewer than `t` nodes are reachable, nobody can create or resolve a profile, but every existing ledger keeps verifying offline.

**One person, one profile.** A node refuses a second registration of the same root for a different ledger (`EXISTS`, without saying which ledger). A registration carries evidence the node's policy checks (stage 2: the build's hardware attestation, `src/release/androidAttestation.js`, with a challenge bound to root, ledger id and key, plus the statement that the KYC checks passed). **There is deliberately no default policy**: a node that approves everything would let anybody claim any root. The `t` signatures the nodes return go in the first entry of the ledger (`committeeGenesisPolicy`), so any phone can check that this ledger was registered, once.

**Moving to another phone.** Verify again on the new phone: the same CUIL gives the same root and the same dynamic id, so the owner's devices find the latest checkpoint in public and recover the ledger from its holders. The new key takes the ledger over with either a key change signed by both keys, or, if the old phone is lost, a **succession claim** that is public for 14 days and takes effect only if the old key does not contest it.

## The pieces of reputation

| Piece          | What it is                                                                                                                                                                                                                                                                                                                                                                                                         | File                      |
| -------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------- |
| **Receipt**    | The public fact "these two profiles made this trip and it ended like this", **signed by both**. No place, time of day, name or amount: the hash of the private trip record, the two ledger ids, outcome, payment kind, day, where each ledger stood, and two **coarse response timings** both signed (how long the driver took to answer, how long from the offer to the start). One signature counts for nothing. | `receipt.js`              |
| **Ledger**     | Append only chain of entries (genesis, receipts, key changes, successions). Each entry names the hash of the previous one and is signed by the profile's key at that moment.                                                                                                                                                                                                                                       | `ledger.js`               |
| **Checkpoint** | The owner's signed "my ledger is at position N with head H", named in public by the epoch's dynamic id.                                                                                                                                                                                                                                                                                                            | `ledger.js`               |
| **Rating**     | A closed list of facts (punctual, respectful, safe, vehicle as described; late, disrespectful, unsafe, vehicle issue), committed as a hash first and opened later, kept outside the rated profile's ledger so it cannot be left out.                                                                                                                                                                               | `rating.js`               |
| **Score**      | A pure function of the valid ledger, the ratings that count and the trip farm patterns. Same inputs, same output on every phone.                                                                                                                                                                                                                                                                                   | `score.js`, `patterns.js` |

## What each attack runs into

| Attack                                                  | What happens                                                                                                                                                                                                                  |
| ------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Edit, delete or reorder an entry                        | Every hash after it changes. Invalid.                                                                                                                                                                                         |
| Invent a receipt about somebody else                    | It needs that person's signature.                                                                                                                                                                                             |
| Leave a bad receipt out of your own ledger              | The receipt named where your ledger stood; if the ledger went on from there with something else, you signed two continuations of the same point: an **omission is an equivocation**, provable by anybody holding the receipt. |
| Show two different histories                            | `compareLedgers` returns an equivocation anyone can check. Invalid.                                                                                                                                                           |
| Roll back after publishing a checkpoint                 | `FORK` or `TRUNCATED`. Invalid.                                                                                                                                                                                               |
| Rating about a trip you were not in, or revenge ratings | Bound to one receipt; committed before revealed.                                                                                                                                                                              |
| Take over a profile from a lost phone                   | 14 days in public, contestable by the old key; a dispute is `UNVERIFIABLE`, never a proof against the owner.                                                                                                                  |
| Two profiles for one person                             | Same root, the nodes refuse the second.                                                                                                                                                                                       |
| File a ledger under somebody else's name                | A ledger id is the hash of its first key.                                                                                                                                                                                     |

## Trip farms (`patterns.js`)

Accounts riding with each other to build a score. A real driver in a city meets a different passenger almost every time; when the same two meet again it is usually a return the same day. Each detector counts hits against a **limit** and fires when the limit is reached; limits are in `PATTERN_CONFIG`, part of the signed build.

| Pattern                   | Fires when                                                                                                                                              |
| ------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `REPEAT_PAIR`             | the same two people on 3 different days within 30 (several trips the same day, a return, count once)                                                    |
| `CONCENTRATION`           | one counterpart is 40% or more of at least 8 trips                                                                                                      |
| `FEW_COUNTERPARTS`        | at least 10 trips with 2 or fewer people                                                                                                                |
| `INSTANT_ACCEPT`          | at least 60% of the answers come in under 2 seconds (a script)                                                                                          |
| `INSTANT_ACCEPT_SPECIFIC` | instant answers to a few people and ordinary ones to everybody else (the answer was waiting for them)                                                   |
| `UNIFORM_TIMING`          | 90% of the answers in the same time bucket                                                                                                              |
| `DAILY_BURST`             | 20 or more trips in one day                                                                                                                             |
| `NEW_ACCOUNT_BURST`       | 8 or more trips in the first 3 days of an account                                                                                                       |
| `CLOSED_RING`             | a group of 2 to 6 accounts whose trips are almost all with each other (`findClosedRings`, needs many ledgers: the naming nodes or anybody holding many) |

Patterns that point at the same counterparts **corroborate each other** (their severities are multiplied by 1.5). The suspicion that results reduces the score (`score = base * (1 - suspicion)`, capped at 90%) and the profile shows which patterns fired. Cancelled trips count for nothing. What it cannot do: a careful farm spread over many accounts and many weeks gets through, at the price of a slow, expensive and low score; and a real regular pair (a commuter and a regular driver) fires the pair patterns: the alert is for a counterpart to read and the penalty is a reduction, not a ban. Cash trips cannot be confirmed by anybody else, so they weigh half.

## Reports of impersonation (`src/reports/`)

A person who made a trip and found that the one who showed up was not the verified person, or that the vehicle was not the one named, can send a **signed report** from a closed list (person, vehicle): no free text. It names the identity key seen in the trip. The naming nodes turn the key into a profile, weigh the reports (one per reporter per target per kind in 30 days, less weight for reporters with no history or who look like a farm, half weight for retaliation) and, when **at least 3 independent profiles with enough weight** reported the same profile, publish a **flag notice** signed by `t` nodes that lists the profile's identity keys. Phones keep the notices they hear and check them locally: nobody asks a server whom they are about to meet.

The next person is told before choosing (`ALERT_ACK_REQUIRED`: the choice goes through only after an explicit yes), is warned again at pickup, and the pickup screen asks them to compare the **verified photo** with the face and the plate with the car. **The verification photo is the profile photo and cannot be changed**: there is no photo field in the settings; it only changes with a new verification.

What a flag cannot do: know a report is true. It is a warning to read, not a verdict. An accused person cannot yet ask for a review (not built).

## What this stage does NOT do

- **Wiring.** Nothing is gossiped, stored or shown yet: notices and checkpoints need to travel (public store limits), the phones need the committee keys from the registry, the screens need a public profile, and the receipts need the real response times from the trip.
- **The distributed key generation ceremony,** and the policy nodes use to authorize registration (hardware attestation plus the KYC statement). Until then nobody should rely on a profile id: the first to publish under a name owns it.
- **Prove a receipt is true.** Both parties signed it; if both lie nothing here knows.
- **Order things in time.** Dates are the author's word until witnesses co-sign checkpoints. They cannot go backwards inside a ledger.
- **Force publication,** or stop two real people from agreeing to fake trips (it makes it costly and capped).
- **Privacy review** (SAF-044) and legal review (Ley 25.326, SAF-099) before anything is replicated: the public data holds no names, places, times or amounts, but a flag or a ledger is still information about a pseudonymous person.

## The score (SCORE_VERSION 2)

Weights per receipt: `1/(1 + earlier trips with the same counterpart)` times 0.5 for cash, 1 for transfer and escrow. Completed and paid: good. Incident, or an agreed fare left unpaid: bad. Cancelled: ignored. Each positive fact adds a quarter of the weight to good, each negative fact adds half of it to bad. The base is the lower bound of the Wilson interval (one sided 95%); the published score is `base * (1 - suspicion)`, next to the weighted evidence it rests on, the number of distinct counterparts, the plain counts and the patterns that fired. The formula and every limit are part of the signed build, so a fork cannot show another number and still be admitted.
