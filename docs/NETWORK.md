# The network: how phones find each other and talk

This document covers the **network layer**: how phones find each other (discovery), what carries their bytes (relays and carriers), what that layer can and cannot see, and how it fails.
What travels over it is in [PROTOCOL.md](PROTOCOL.md), and the system as a whole is in [ARCHITECTURE.md](ARCHITECTURE.md).

Code: [`src/net/`](../src/net) (relay, carriers, directory, relay set), [`scripts/relay.js`](../scripts/relay.js) (reference relay),
[`src/p2p/publicStore.js`](../src/p2p/publicStore.js) (signed relay announcements). Tests: `src/net/net.test.js` (27, including a whole trip over a relay
and over real WebSockets).

## The question: add DNS, or treat it as web 2.0?

Neither, as an authority. The test that decides it is: **can whoever runs the infrastructure decide anything?** Naming a single DNS root or a set of
company servers as "the network" would make that operator the owner (PRJ-002, PRJ-003). What a phone behind a mobile carrier actually needs, though, is
something always on to meet at. Phones sit behind carrier-grade NAT, the OS kills background connections, and batteries are small, so "pure P2P over the
internet" with no always-on help does not work on a phone. Every real mobile peer-to-peer system has such helpers. The design question is therefore not
"server or no server", it is "**infrastructure without authority**".

| Option                                                 | What it would make true                                                                                            | Verdict                                                                     |
| ------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------- |
| **DNS as the directory** of the network                | One naming root. Whoever holds the domain or the registrar account can redirect, seize or censor the whole network | Rejected as an authority. Allowed only as a **locator** for a relay (below) |
| **Web 2.0**: servers with accounts, matching and state | The operator holds the data and makes the decisions                                                                | Rejected (PRJ-002)                                                          |
| **Pure P2P** (DHT, NAT hole punching)                  | No operator at all                                                                                                 | Does not work alone on phones, and a DHT still needs a bootstrap            |
| **Plural, key-pinned, replaceable relays**             | Operators exist but hold no power                                                                                  | **Adopted**                                                                 |

### Why a relay is not web 2.0

| Could a relay operator...                     | Answer                        | Because                                                                                                   |
| --------------------------------------------- | ----------------------------- | --------------------------------------------------------------------------------------------------------- |
| read a trip, a name, a photo, a location?     | **No**                        | everything private is end-to-end encrypted between the two phones (tested: nothing readable on the relay) |
| forge or alter an identity, a fare, a record? | **No**                        | signatures, signed checkpoints and AEAD detect it                                                         |
| decide who may use the network?               | **No**                        | phones verify each other's builds and identities themselves                                               |
| stop a trip?                                  | **Delay or drop frames**, yes | mitigated by being connected through several independent relays at once                                   |
| learn who is where?                           | **Coarse metadata**, yes      | IP, the area cells you join, timing and sizes. See the privacy section                                    |

## How a rider finds a driver (discovery)

1. Ride requests already carry a ~5.5 km **area cell**. Discovery is organised by cell, not by a directory of people.
2. A **driver on duty** joins its own cell and the 8 around it as a _listener_. A **rider** joins only its own cell as a _caller_.
3. The relay keeps a room per cell and applies two rules: a caller is shown the listeners of its cell, and **a listener learns about a caller only when that caller speaks to it**.
   Riders never see each other, and drivers are not flooded with the presence of every rider.
4. The two phones then run the usual **admission handshake** (official build, hop level), the request is flooded to the admitted neighbours of that cell, the driver answers,
   and the rest of the trip (identity exchange, fare, start) runs over the same pipe, end-to-end encrypted. The relay never parses a frame it forwards.

## Where relay addresses come from (the bootstrap ladder)

A relay is described by `{ operator key, endpoint }`. The **key** is what is trusted; the endpoint is only where to look.

1. **Pinned by the user.** Highest priority.
2. **Compiled into the app** (`BOOTSTRAP_RELAYS`, empty until real relays exist). It is part of the source hash, so a fork cannot silently send users of _this_ network to its own servers.
3. **Gossip.** Operators publish a signed `RELAY_INFO` item (endpoint, region, date) that phones replicate like revocations. Announcements expire after 30 days unless refreshed.
4. _Not built:_ a **QR code** from a friend's phone, and **local discovery** over Bluetooth, Wi-Fi Direct or LAN, which also works with no internet at all.

So the first run needs one reachable source, and after that the network helps itself. Even if the bootstrap list is blocked, a user can pin a relay they were given by anybody.

### Where DNS fits

DNS is only how a relay's name becomes an address, like any website. We do not rely on it to be honest: **the relay must prove it holds the pinned key** (it signs the connecting phone's id), so a hijacked domain, a poisoned answer
or a man in the middle can send us to the wrong server but cannot pass for the right one (tested: a server at the right name with the wrong key is refused, and a recorded proof cannot be replayed to another phone).
Endpoints must be `wss://` (plain `ws://` only to localhost for development, never with credentials in the URL).

## Plurality and eclipse resistance

A phone connects through **three relays at once** (`RelaySet`), chosen so that no two share an operator key or a registrable domain. A peer reachable through several relays is one neighbour.
Losing a relay costs nothing while another still reaches the peer, and the lost one is replaced at once by another independent candidate, with exponential backoff for relays that keep failing.
If it cannot find two independent operators the status is `degraded` and the UI should say so: that is the situation in which one party could isolate you.

A bug found while building this: a listener only knows a rider through the relay the rider first spoke on, so redundancy was one-sided and a relay failure still cut the conversation.
A phone now sends an empty "knock" over every additional route it learns, so both sides know all the routes (tested by killing a relay in the middle of a trip).

## What a relay sees, and what it does not

| Sees                                                                          | Does not see                                                                                        |
| ----------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------- |
| Your IP address, the cell(s) you join, when you connect and talk, frame sizes | Names, photos, document data, locations during the trip, fares, payments (all end-to-end encrypted) |

This is not onion routing: your IP is visible to the relays you use. Mitigations in place: callers announce **one** cell (the least they can), a listener's nine cells hide its exact block, relays are plural so none sees everything, and nothing identifying is ever sent in the clear.
Not solved: a network observer who controls all your relays; a VPN or Tor on the phone helps and is outside our scope.

## Abuse limits on a relay

Maximum frame 70 KB; a token bucket per connection (burst 120, then 60 frames per second) and a disconnect after repeated flooding; at most 9 cells per join; a caller is shown at most 64 listeners; a client cannot reach phones it was not introduced to (ids are random and unguessable);
unique ids per connection; a first frame that is not a valid join, or any malformed frame, closes the connection. Spam that is valid but pointless still costs the relay bandwidth: that is a reason to run several, with limits.

## Who runs relays

Anybody, with `npm run relay` behind a TLS terminator (it prints the relay key and a signed announcement). A small VPS is enough, because the relay does no cryptography beyond one signature per connection. Operators are volunteers, cooperatives, universities, municipalities or driver associations.
There is no payment from the protocol (PRJ-001), so **availability depends on goodwill**, the same incentive problem as arbiters. A relay hosted at a commercial cloud makes that provider a carrier of ciphertext, which is replaceable and sees only metadata.
PRJ-005 was written about the path of money; whether it should also exclude companies as hosts of relays is a decision for the maintainers.

## Not built, and why

- **Local discovery** (Bluetooth, Wi-Fi Direct, mDNS). It works with no internet and could prove two phones are physically close at pickup. It needs native code and real devices to test.
- **Direct phone to phone upgrade** (WebRTC). It would cut relay load and metadata, but NAT traversal needs STUN and TURN servers, which is more infrastructure.
- **Waking a sleeping driver.** Push notifications go through Apple and Google, which are companies in the path. A driver on duty keeps the app active (a foreground service on Android, background location on iOS).
- **A DHT.** Matching is by area, which relays solve more simply; a DHT adds churn and complexity on phones and would still need a bootstrap.
- **Relay announcements from the operator.** A relay cannot inject its own `RELAY_INFO` into the gossip without a node; today it is added through the bootstrap list or by an official phone.
- **TLS in the relay itself**, and relay-to-relay federation (not needed: every phone uses several).

## Decisions for the maintainers

1. **Who runs the first relays** (at least three independent operators before launch), and where they are hosted.
2. **Commercial clouds as hosts**: acceptable as carriers of ciphertext, or excluded?
3. **Push notifications**: accept Apple/Google push for waking drivers, or require drivers to stay in an on-duty mode?
4. **Reuse existing relays** (for example Nostr relays) as an extra carrier? Faster to bootstrap, but third parties with their own policies, and their event format costs more bytes per frame.
5. **Default number of relays** (3) and the cell sizes (about 5.5 km).
