# Technical documentation

These pages are the documents of the repository (`docs/`), published as they are, so what you read here is what the maintainers review in
every pull request. They are written in English. A Spanish summary of the main ones is in [the Spanish documentation](../es/docs.html).

## Start here

| Document                                                | What it answers                                                                                           |
| ------------------------------------------------------- | --------------------------------------------------------------------------------------------------------- |
| [Architecture and threat model](docs/architecture.html) | The principles, the components and what the design does and does not protect against.                     |
| [Safety requirements](docs/safety-requirements.html)    | The numbered list (SAF-xxx) of what the app must do, its status, and the gates before any public release. |
| [Protocol](docs/protocol.html)                          | Handshake, encrypted trip sessions, the signed trip record, the mesh.                                     |
| [Data classification](docs/data-classification.html)    | Which data stays on one phone, which goes to two, and which every phone holds.                            |

## Identity, network and money

| Document                                                       | What it answers                                                                        |
| -------------------------------------------------------------- | -------------------------------------------------------------------------------------- |
| [Identity verification (KYC)](docs/kyc.html)                   | How a person is verified with a camera, without a verifier, and what each side learns. |
| [Network](docs/network.html)                                   | How phones find each other, what relays are, what they can and cannot see.             |
| [Payments and disputes](docs/payments.html)                    | Fares, deposits, claims, arbiters, and why there are no guarantees without custody.    |
| [In-app payments (stablecoin escrow)](docs/defi-payments.html) | The ownerless escrow contract, and the direction decided for the rider's payment.      |
| [Reputation](docs/reputation.html)                             | Co-signed receipts, what "immutable" means here, trip farms, reports of impersonation. |
| [Pricing](docs/pricing.html)                                   | The price index from distance and fuel, and "Poné tu precio" offers.                   |

## Building and releasing

| Document                                              | What it answers                                                               |
| ----------------------------------------------------- | ----------------------------------------------------------------------------- |
| [The app](docs/app.html)                              | Screens, logs, the logo.                                                      |
| [Routing](docs/routing.html)                          | Maps and turn by turn directions on the phone, from OpenStreetMap road packs. |
| [Build and run](docs/build.html)                      | How to run a development build and take screenshots with made up data.        |
| [Releases and the build registry](docs/releases.html) | Why only official builds can use the network, and how a version is published. |
