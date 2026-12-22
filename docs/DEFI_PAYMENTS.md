# In-app payments: no company in the path of the money

Code: [`contracts/contracts/TripEscrow.sol`](../contracts/contracts/TripEscrow.sol) (reference contract, **not audited**),
[`src/core/payment.js`](../src/core/payment.js), [`src/core/fx.js`](../src/core/fx.js), [`src/defi/`](../src/defi) (phone side),
[`src/p2p/session.js`](../src/p2p/session.js). Tests: `contracts/test/TripEscrow.js` (26), `src/defi/defi.test.js`, `src/p2p/payments.test.js`.

> **Status: protocol and reference contract are built and tested. Nothing is deployed and no real money may flow until the independent audit
> (SAF-105) and the legal review (SAF-099) are done.** There is also no wallet, no chain client and no UI yet (see the end).

## The rule

**No company sits in the path of the money, earns from it, or is required to use the app (PRJ-005).** Viajecito integrates, recommends and routes users to no
exchange, ramp, payment processor, paymaster or custodian. The only costs the app's own flows may impose are network costs. Every default path must work on that basis.

A direct consequence: **the app does not convert currencies.**

## Are "ramps" companies, or the crypto network?

Companies. A ramp is what turns pesos into stablecoin and back: Lemon, Belo, Ripio, Binance P2P and similar are firms with their own fees and spreads. The crypto network does not
know pesos at all: there is no on-chain peso, and pesos live in the banking system. So every conversion needs a counterparty that holds the other currency, and that counterparty is
either a company (which charges a fee or spread) or a person (who charges the spread they agree to). The network itself only ever charges transaction fees.

That makes "only network costs" achievable in exactly one situation: **when nothing has to be converted.** So the design is built to avoid conversion, not to optimise it.

## Three lanes

| Lane                                                   | Rider pays with                   | Driver takes  | What it costs                                                                                                                                                                                                              | Protection                                                                    |
| ------------------------------------------------------ | --------------------------------- | ------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------- |
| **A. Pesos to pesos**                                  | bank transfer (alias, CBU or CVU) | bank transfer | Nothing from the app. Banks carry the transfer exactly as they do today (immediate transfers between accounts are generally free to users in Argentina; check your bank). No company earns anything _because of_ Viajecito | No escrow. The driver's risk policy: prepay or verified rider (`PAYMENTS.md`) |
| **B. Stablecoin to stablecoin**                        | stablecoin                        | stablecoin    | Network fee only (see below). No project fee, no contract fee                                                                                                                                                              | **Escrow**: funds locked before the trip, released by rules                   |
| **C. Mixed** (rider holds one, driver wants the other) |                                   |               | **Not converted by the app**                                                                                                                                                                                               |                                                                               |

Lane C, without a middleman, in order of preference:

1. **Pay what the rider holds and let the driver decide.** The driver accepts pesos (or stablecoin) at the price fixed in the signed fare; what they do with it afterwards is their business.
   The agreed rate means nobody is surprised. This is why each driver advertises, inside its signed offer, which methods it takes (`acceptedMethods`), so a rider only meets drivers it can pay as it is.
2. **Convert on your own, outside the app**, with whoever you like (a bank, a friend, a company). The app does not route, recommend or earn from it. Costs are between you and them
   (locally reported at roughly 0.5% to 2% per leg, and the sources disagree; check any provider's current terms).
3. **Peer-to-peer swap between members. Designed, not built, and deliberately not started.** One person locks stablecoin for the other, who sends pesos by bank transfer, and the first releases.
   No company, only network fees plus the spread two people agree. But the pesos leg cannot be verified on chain (a bank receipt can be faked), so arbiters would have to judge it, and
   running an exchange function among users may itself be a regulated activity (see _Regulation_). Needs the legal review first.

## The escrow lane, step by step

1. **Driver proposes** a `STABLECOIN` fare: pesos, the **agreed rate** (centavos of peso per USD), the exact token amount (the contract has no oracle: the rate lives inside the signed agreement, so nothing
   can move under anybody), its payout address, the **arbiter panel** (3 addresses chosen by the deterministic sortition in `src/disputes/panel.js`, each side's strikes applied), the dispute window, and
   a random on-chain trip id (unlinkable to the protocol trip id). The app shows a reference rate from any public source and warns above 3% deviation.
2. **Rider accepts**, committing the address it will pay from.
3. **Rider locks** the exact amount in `TripEscrow.lock` (token approval once, then lock).
4. **Driver's phone verifies on chain** that the escrow holds _exactly_ what was signed: contract, chain, token, amount, rider, driver, panel (in order) and window (`checkEscrowMatchesFare`).
   Only then `ESCROW_OK` is signed into the log and **the trip can start**. A look-alike contract, a short amount or a different panel is refused.
5. **Boarding**: after the plate and PIN checks the rider's wallet signs `Start(id)` (EIP-712) and the app hands it to the driver inside the signed log (`ESCROW_START`). The driver submits it to
   `TripEscrow.start`. **Only the rider can produce that signature**, so a driver cannot fake a start. If it never arrives by `startBy`, the rider calls `cancel` and gets **everything back with no panel and no waiting**.
6. **After the trip**: the rider taps "all good" and the app calls `release` (driver paid at once). If the rider does nothing, the driver may `claim` after the window, but **only a started trip can be claimed**.
   If the rider disagrees it calls `dispute` before the window closes (the driver can too). The driver can also concede with `refund`.
7. **Dispute**: funds freeze. Two of the three panel members sign an EIP-712 ruling `(riderAmount, driverAmount)` and anyone submits it to `resolve`. If the panel never rules, after 30 days anyone can
   trigger a neutral 50/50 split, so funds are never stuck forever.
8. Both phones record `ESCROW_DONE` (or `ESCROW_DISPUTE`) with the transaction hash in the signed log.

## Can the app know the rider has the money, and keep it from the driver until the trip is done?

Yes, and that is exactly what the escrow lane does:

- **Proof of funds is the lock itself.** The rider can only lock money it has, atomically. The driver's phone then checks on chain that the exact amount is there, for the exact parties, panel and windows, and only then does the trip start.
  "I will pay at the end" is replaced by "it is already locked".
- **The driver cannot take the money and disappear**, because it cannot collect without a start signed by the rider, and even then only after the dispute window and only if nobody froze it.
- **The rider cannot refuse to pay and walk away**, because the money is already out of the rider's hands: only `release`, a driver `claim` or a panel ruling can move it.

Both incidents you describe are covered, and each malicious move has a bounded outcome:

| When                | A rider who tries to cheat                             | Outcome                                                                                                                                                            | A driver who tries to cheat        | Outcome                                                                                               |
| ------------------- | ------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------- | ----------------------------------------------------------------------------------------------------- |
| Before the trip     | Claims to have the money                               | Cannot lock it, so there is no verified escrow and **the trip never starts**. The driver lost nothing                                                              | Asks to start without a lock       | Both phones refuse: the gate needs the verified escrow                                                |
| Locked, not started | Locks, then cancels at once to waste the driver's time | `cancel` is blocked until `startBy`. A driver who arrived and found nobody `dispute`s and asks the panel for a cancellation fee, backed by the signed location log | Takes the lock and never comes     | After `startBy` the rider cancels: **100% back, no panel, no loss** except time                       |
| Locked, not started | Never signs the start so the driver cannot collect     | The driver cannot claim an unstarted trip, but is not left empty handed: dispute, panel, fee                                                                       | **Fakes a start**                  | Impossible: the contract needs the rider's own signature                                              |
| During the trip     | Refuses to release at the end                          | Driver `claim`s after the window, unless the rider disputes in time; then the panel decides from the signed log                                                    | Abandons the rider, detours, stops | The rider disputes before the window closes; the log has route deviation, long stops, silence and SOS |
| After the trip      | Disputes everything just to stall                      | Panel, or after 30 days a neutral 50/50. The cost is delay, and the signed log lets a panel decide quickly                                                         | Tries to collect early             | Impossible: `claim` opens only after the window                                                       |

What it does not stop: a colluding panel, a stablecoin depeg or freeze, a lost wallet key, and **damage beyond the fare** (the escrow holds only the fare). See the risk table below.

**Without crypto (the deposit lane, pesos by transfer).** Nothing can lock pesos, but the exposure of both sides can be bounded: the fare carries a **deposit** the driver confirms in its own bank app before the trip starts, and the rest is paid on arrival.
If the driver vanishes the rider loses at most the deposit (a `NO_SHOW` claim backed by the signed log is `STRONG`); if the rider vanishes the driver loses at most the remainder (a `NON_PAYMENT` claim is `STRONG` when reported at the time).
Each driver sets how much of the fare every rider must prepay (`prepayPct`, default 0%). The honest difference: here the recovery is a ruling that goes into the debtor's reputation, not funds already locked.

## Idea under study: a P2P DEX priced in fiat, with an invisible wallet

The goal is that nobody needs to know what crypto is. Two separate things are hiding in that idea:

1. **An invisible wallet** is feasible and worth building: the app keeps an EVM key in the device's secure storage, shows balances in pesos at a reference rate, and signs the three on-chain actions (lock, start, release) with a tap.
   Costs to be honest about: losing the phone loses the funds unless a recovery design exists (the key is the user's, nobody else holds it); the balance is really in dollars, so its peso value moves with the exchange rate and users must be told so;
   and gas still has to be paid without a paymaster company (see the table above).
2. **A P2P exchange among members, priced in pesos**, is the hard one, because the pesos leg happens in a bank and the chain cannot see it. Ways to verify it, all with trade-offs:
   - _The seller confirms in its own bank app_ (what our off-chain payments already do). Fake transfer receipts are the standard scam in Argentine P2P, and the practical rule is never to release on a receipt the other side sends
     ([Rankia](https://www.rankia.com.ar/blog/cripto/7555736-comprar-usdt-por-p2p-argentina-como-funciona-evitar-estafas)), so disputes need arbiters and bank statements.
   - _Zero-knowledge proofs of the payment_ (ZKP2P is the existing example): the buyer proves, without revealing credentials, that a payment happened on a supported payment app, and an escrow releases the funds. Its documentation lists Mercado Pago for Latin America, but the pages
     disagree with each other and it relies on a trusted witness signing the attestation, and on a company's app and formats ([docs](https://www.mintlify.com/zkp2p/zkp2p-contracts/resources/supported-payment-methods)). Promising, not something to build on blindly, and plain bank transfers (CBU) are not what it covers.
   - _Bonded liquidity providers_ who lock collateral so that a failed delivery costs them. Needs its own contract and a trust model.
     And **legally**, matching people who want to swap virtual assets for pesos is closer to the regulated activity than anything else in this project, even with no company behind it (see _Regulation_).

   Recommendation: **do not build the swap for the first release.** The escrow lane and the deposit lane already give both parties the protection you asked for without it. Revisit after the legal review, starting with an invisible wallet and a read-only study of proof-of-payment systems.

## Direction decided for the rider's payment (22 December 2026)

The passenger screen (`Métodos de pago`) now describes this model, and the preferred method is always one that is **paid before the trip** (bank transfer today, card later; cash cannot be the preferred one):

1. The rider pays the agreed amount **in pesos before the trip starts**.
2. That payment is **backed by a contract in stablecoins**, a P2P exchange among members that prices in pesos and uses an automated market maker (AMM) for the rate.
3. When the trip ends, the driver is paid **the same amount in pesos**.
4. The record of the payment is not kept by the project: the **nodes of the network keep it**, the way Bitcoin and Ethereum nodes keep their ledger.

What this changes, and what is still open. None of it is built; the screen only announces it.

- It **replaces** the position of the section above ("do not build the member-to-member swap for the first release"). That section recommended waiting for the legal review (SAF-099), because matching people who swap stablecoin for pesos is the activity closest to the regulated one (PSAV, see _Regulation_). That review is now a gate for this model too.
- The peso leg still happens in a bank and the chain cannot see it. Something must decide that the pesos arrived (the seller confirming in its own bank app, arbiters, or a proof of payment); the AMM prices the swap, it does not prove the transfer.
- A card is processed by a company (an acquirer), which is against PRJ-005 unless a design is found where no company is in the path. That is why the card row says "Próximamente" and cannot be chosen.
- The contract is still the unaudited reference one (SAF-105). Nothing is deployed.

## Who still earns something, stated plainly

"Only network costs" is the goal, and it is worth being exact about what that includes:

| Cost or dependency                                                | Who earns it or controls it                                                                                                                                           | Our position                                                                            |
| ----------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------- |
| **Transaction fees (gas)**                                        | Validators on a layer 1 or a sidechain. On a **rollup** (Base, Arbitrum, Optimism), the sequencer operator, which today is a single company that keeps the fee margin | A network cost, but not company-free on rollups. A decision for the maintainers (below) |
| **Gas sponsorship** (a "paymaster" lets a wallet pay gas in USDC) | A company. Circle's, for example, adds a 10% surcharge on the gas fee on Base and Arbitrum ([docs](https://developers.circle.com/paymaster))                          | **Not used by default**: it is a company in the path                                    |
| **The stablecoin issuer** (USDC: Circle)                          | Earns interest on its reserves of every coin in circulation, and **can freeze an address**                                                                            | Not paid by the app, but not company-free. Decision below                               |
| **Banks** (lane A)                                                | Carry transfers as they always do                                                                                                                                     | They earn nothing because of Viajecito                                                  |
| **Ramps, exchanges, processors**                                  | Companies                                                                                                                                                             | **Not integrated, not recommended, not routed to**                                      |
| **The project and its contributors**                              | Nobody                                                                                                                                                                | 0                                                                                       |

Who pays gas without a paymaster? Each user, in the chain's own coin, which they must obtain (outside the app, as in lane C). That is a real usability cost. Chains where fees can be paid in the stablecoin
natively exist (worth evaluating, verify the current state before choosing), and they remove the need to hold a second coin.

## Cost and speed

- A paid trip needs about two transactions (lock, release), plus a one-time token approval. On the low-fee chains this targets, each costs cents or less. Finality takes seconds, so release is effectively instant.
- Lane A is instant between bank accounts. Lane B is instant once both hold stablecoin; **getting stablecoin in the first place is the conversion this app does not do.**
- Honest summary: in lane A you pay nothing; in lane B you pay network fees; anything that crosses currencies costs whatever the counterparty charges, and the app will not hide that behind a partner.

## Regulation (Argentina)

Law 27.739 made virtual-asset service providers (PSAV) obligated subjects, with a registry kept by the CNV (General Resolutions 994/2024 and 1058/2025; the CNV issued General Resolution 1172/2026 in
October 2026 amending the chapter). UIF Resolution 49/24 sets the AML/CFT rules. Per legal summaries there is no stablecoin-specific regime, but stablecoins are virtual assets, so offering, custodying or
intermediating them in Argentina falls under the PSAV regime, and foreign providers serving local customers must register too. Sources:
[argentina.gob.ar](https://www.argentina.gob.ar/noticias/regulacion-de-los-proveedores-de-servicios-de-activos-virtuales-psav),
[Chambers Fintech 2026](https://chambers.com/practice-guides/guides/fintech-2026/argentina/law-and-practice),
[Boletin Oficial, CNV RG 1172/2026](https://www.boletinoficial.gob.ar/detalleAviso/primera/348986/20261015).

Our position: the project code never converts or custodies anything and the escrow has no operator, which is another reason lane C is left to the users. Whether publishing software that automates
lane B is itself regulated is what the legal review must answer (SAF-099); a member-to-member swap (lane C, option 3) would raise that question much more sharply. Not legal advice; the texts change.

## Privacy: the chain is public

On chain, anyone can see the rider and driver **addresses**, the amount, the timing, the panel and the outcome. Not visible: names, plates, locations, the protocol trip id. A random on-chain trip id per trip and no personal data
in any call are the mitigations. **Not solved**: addresses can be linked across trips by an observer; a fresh address per trip needs a way to fund its gas without a company. Also, a stablecoin issuer can freeze an address,
which would strand that party's funds.

## What can still go wrong

| Risk                                          | Mitigation                                                                                                                                    | Residual                                                                            |
| --------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------- |
| Bug in the contract                           | Minimal code, no admin, 26 adversarial tests (reentrancy, malleable signatures, replay on another escrow, fee-on-transfer, USDT-style tokens) | **Unaudited.** An independent audit is a hard gate (SAF-105)                        |
| Look-alike contract or token                  | Official addresses are compiled in, per chain, covered by the release registry; the phone checks every field                                  | Empty until deployment, so currently refused                                        |
| A malicious or wrong chain RPC says "locked"  | Every field is compared exactly; any block explorer can double check                                                                          | Multi-RPC cross-checking is not built                                               |
| Rider disputes everything to stall the driver | The window is fixed in the signed fare, the panel decides, 30-day neutral fallback                                                            | Worst case the driver waits, and splits 50/50 if no panel rules                     |
| Panel collusion                               | 2 of 3, strikes by both sides, parties excluded, large pool required                                                                          | The sortition can be ground by trip id (see PAYMENTS.md), so the pool must be large |
| Stablecoin depeg or freeze                    | Short exposure (hours), the amount is fixed in stablecoin units                                                                               | Real, and outside the project's control                                             |
| Lost phone or keys (self-custody)             | none yet                                                                                                                                      | Funds in that wallet are gone. Backup and recovery UX is unbuilt                    |
| Sequencer or chain outage                     | Funds stay in the contract; nothing is lost                                                                                                   | Delays until the chain returns                                                      |

## Built and not built

**Built and tested**: rate fixing and amount consistency, the stablecoin fare in the signed log, drivers advertising accepted methods in their signed offer, the driver-side escrow check, the start gate (no trip until the lock
is verified), outcome and dispute recording, the shared escrow id and EIP-712 types (phone and contract agree, tested on both sides), the reference contract with 26 tests, and a clock-independent causal order for the record
(a bug found while building this: two phones' clocks differ by seconds, which would have produced false settlement anomalies).

**Not built**: a wallet (including the invisible wallet above) and key backup; submitting transactions and the "pay" screen; a chain client with multi-RPC verification; watching chain events to record outcomes automatically; the directory binding an arbiter's
identity key to the EVM address they sign with; deployment; the audit; the legal review. **Deliberately not built**: any ramp, exchange or paymaster integration, and the member-to-member peso swap.

## Decisions for the maintainers

1. **How pure is "no company"?** Rollups are cheap but their sequencer is one company; a layer 1 or sidechain with a validator set is purer but has other trade-offs (cost, liquidity, official stablecoin support). Pick the chain with that in mind.
2. **Which stablecoin?** USDC is liquid and widely available but its issuer is a company that can freeze addresses. Overcollateralised crypto-backed stablecoins have no issuer-company, with their own risks (collateral volatility, thinner liquidity).
   This choice defines how far "no company" can really go, and it cannot be changed after deployment without a new contract.
3. **Gas without a paymaster**: accept that users hold a little of the chain's coin, or choose a chain where fees can be paid in the stablecoin.
4. **Dispute window**: how long after the trip can the driver `claim` (proposal: 24 h after the estimated arrival)?
5. **Wallet**: integrate an existing one or embed one? Embedding means the app handles key backup, which is a safety feature of its own.
6. **Member-to-member swap (lane C, option 3)**: research it only after the legal review?
