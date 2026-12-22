# Payments and disputes without an intermediary

Code: [`src/core/payment.js`](../src/core/payment.js) (rules), [`src/p2p/session.js`](../src/p2p/session.js) (fare, payment and evidence entries),
[`src/disputes/`](../src/disputes) (claims, panel, rulings). Tests: `payments.test.js`, `disputes.test.js`.

## Principles

1. **No custody, no fee.** Nobody in the project holds, moves or takes a cut of anybody's money (PRJ-001). Rider and driver settle directly
   (cash, or a bank transfer by alias/CBU/CVU) **or in the app through an ownerless on-chain escrow** ([DEFI_PAYMENTS.md](DEFI_PAYMENTS.md)),
   where the funds are held by a contract nobody controls. Holding other people's money ourselves would make the project a payment intermediary,
   which is regulated and exactly what "nobody owns it" rules out.
2. **Make the deal and its outcome non-repudiable.** The fare is co-signed before the trip. Payment counts as made only when the
   **receiver** confirms it in the signed log. Photos of the car are committed by hash. None of it can be edited or denied later.
3. **Without custody there are no guarantees, only costs and choices.** The design makes abuse expensive and lets each driver choose
   how much risk to accept (prepayment, verified riders). It cannot force anyone to pay.
4. **Enforcement is reputation, not a ban list**: nobody can suspend an account. A ruling is a signed document that goes into the debtor's reputation (docs/REPUTATION.md), where anybody about to take a trip with that account can see it.

## The flow

| Step | Who                | What is signed into both phones' logs                                                                                                                                                                              |
| ---- | ------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 1    | driver             | `FARE`: amount in whole ARS, method (cash, transfer or [stablecoin escrow](DEFI_PAYMENTS.md)), timing (on arrival or **prepaid**), and an optional **deposit** (part of the fare paid by transfer before the trip) |
| 2    | rider              | `FARE_OK`: accepts exactly that. **A trip cannot start without it** (gate `FARE_NOT_AGREED`). A changed proposal cancels the acceptance                                                                            |
| 3    | both               | optional `EVIDENCE`: SHA-256 of "car before" photos. The photos stay on the phones                                                                                                                                 |
| 4    | rider (prepaid)    | `PAY_CLAIM`: "I transferred", with the operation number stored **only as a hash**                                                                                                                                  |
| 5    | driver (prepaid)   | `PAY_OK`: "I received X", checked in the driver's own bank app. **A prepaid trip cannot start until this exists**                                                                                                  |
| 6    | driver             | on `START`, the driver's own policy decides (below). A refusal is automatic, signed, and tells the rider why                                                                                                       |
| 7    | rider (on arrival) | `PAY_CLAIM`, then driver `PAY_OK` (confirmations add up, so partial payments are visible)                                                                                                                          |
| 8    | either             | `END` any time (safety first, SAF-016). A trip that ends with an agreed fare not confirmed paid is flagged and **kept** (SAF-063)                                                                                  |
| 9    | driver             | still possible after the trip or after the rider vanished: `PAY_MISSING`, and `EVIDENCE` ("car after", "damage")                                                                                                   |

One shared reducer (`applyPaymentEntry`) derives the state from the log everywhere: on the phones, in `verifyRecord`, and in dispute
analysis. Only the right party may say each thing: a rider cannot confirm its own payment, a driver cannot accept its own fare; such
entries are recorded as anomalies and change nothing.

Settlement states: `NO_FARE`, `FARE_PENDING`, `UNPAID`, `CLAIMED_UNCONFIRMED`, `PAID`, `UNDERPAID`, `UNPAID_REPORTED`, `CONTESTED` (the rider says it paid, the driver says it did not receive it).

### Argentina specifics

- Amounts are whole **ARS**, fixed at agreement (no exchange rate, no hidden extras). Inflation is the driver's problem to price in.
- **Never trust a screenshot of a transfer**: fake receipts are common. That is why only the receiver's confirmation counts.
- The app cannot check a bank. The driver confirms in their own banking app; a false "not received" is possible and is covered under _Abuse scenarios_.
- Taxes (monotributo, invoicing) are the driver's responsibility and out of scope.

## The driver's risk policy

Since nothing guarantees payment, each driver decides. `node.driverPolicy`:

| Field             | Behaviour                                                                                                                                                                                       |
| ----------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `acceptedMethods` | the payment methods the driver takes (cash, transfer, digital dollars); the rider sees them in the offer                                                                                        |
| `prepayPct`       | how much of the fare **every** rider must already have paid by transfer before the trip starts: 0 (the default) asks for nothing, 30 takes a 30% deposit and the rest on arrival, 100 all of it |

Everybody is identity-verified (docs/KYC.md), and no policy can waive that. With a prepayment asked, a confirmed transfer or a verified escrow satisfies it; a cash deposit cannot be checked remotely, so it does not.
There are no verifiers to vouch for a rider: the only thing that sets one rider apart from another is what the driver asks for in advance, and, later, the reputation of the account (stage 2 of docs/REPUTATION.md).
Fails closed: a missing policy refuses everybody.

## Abuse scenarios

| Scenario                                                 | What stops or limits it                                                                                                                                                                               | Residual risk                                                                                                                                                     |
| -------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Rider has no money, leaves without paying                | A driver who asks for the fare in advance is not exposed. Otherwise the rider risks a ruling that goes into their reputation. The fare, the missing payment and the rider's key are signed in the log | A verified rider can still skip one fare. A cash-on-arrival loss is possible until a ruling                                                                       |
| Rider claims "I paid" but did not                        | Only the driver's `PAY_OK` counts. The claim alone is `CLAIMED_UNCONFIRMED`                                                                                                                           | none beyond a false "not received" by the driver                                                                                                                  |
| Driver falsely says "not received"                       | State becomes `CONTESTED`. The rider's operation-number hash plus the bank statement settle it in front of arbiters. The log shows the driver's own earlier `PAY_OK`, if any                          | Needs the rider to keep bank evidence                                                                                                                             |
| Driver charges more than agreed                          | `PAY_OK` above the fare is signed by the driver: claim `OVERCHARGE` is `STRONG`                                                                                                                       | Needs the rider to file (72 h)                                                                                                                                    |
| Damage inside the car before or after the rider leaves   | "Before" photos by both sides, "after" and "damage" photos by the claimant, all hash-committed with timestamps; analysis says whether the starting condition was documented                           | Photos still need human judgement. No "before" photos means the claim is `WEAK`                                                                                   |
| Rider dodges a ruling with a new key                     | One person has one profile (the naming committee refuses a second registration of the same CUIL, docs/REPUTATION.md), and a driver can always ask for the fare in advance                             | A new identity needs a new, valid CUIL, DNI, BCRA entry and face                                                                                                  |
| Arbiters collude or are bribed                           | Parties strike up to 2 each, anybody who shared a trip with either party is excluded, the pool must be at least `size + 4`, majority needed, all votes are signed and public to the parties           | The dispute id is derived from trip data, so a party could try to grind it to favour a colluding arbiter. Strikes and a large pool make it costly, not impossible |
| Coercion at the curb ("pay me more or you do not leave") | The rider can always end the trip and the SOS works offline. Amount disputes happen later, in the log, not at the curb                                                                                | Physical safety is never traded for money                                                                                                                         |
| Fake damage claim as revenge                             | Claim needs hashed evidence from before the trip. A claim the log contradicts is `UNSUPPORTED`                                                                                                        | Strikes against repeat false claimants are not built yet (SAF-097)                                                                                                |

## Disputes

1. **Claim.** Within **72 h** the claimant files a signed claim (`NON_PAYMENT`, `UNDERPAYMENT`, `DAMAGE`, `OVERCHARGE`, `NO_SHOW`, `OTHER`)
   bound by hash to the record it relies on. It contains only keys, amounts and hashes.
2. **Analysis.** Both parties hand over their records; every fact is verified offline. `analyzeClaim` says what the signed log
   already settles (`STRONG`, `CONTESTED`, `WEAK`, `NEEDS_JUDGEMENT`, `UNSUPPORTED`) so arbiters argue only about what is genuinely open.
3. **Panel.** A public pool of arbiters. The parties and anybody who shared a trip with them are excluded, each side strikes up to 2, the first 3
   by `H(disputeId, arbiterKey)` sit. Deterministic: every phone computes the same panel without a lottery server.
4. **Ruling.** A strict majority of the panel must sign the same outcome and award. Votes from outsiders, duplicates, forgeries or other
   disputes count for nothing.
5. **Enforcement.** A ruling moves no money and bans nobody. The signed ruling is shown to whoever needs it and is recorded in the debtor's reputation. When the creditor signs a **receipt** for the full amount, the debt shows as settled. Receipts from
   the debtor, for another dispute, or for less than the award are rejected.

## What is not built or not solved

- **No UI yet** for fare, payment or evidence screens, and no persistence of sessions and records across app restarts (records must be stored encrypted at rest, SAF-033).
- **Arbiter pool and transport**: who is in the pool, how claims and votes travel between phones, and how rulings reach reputation ledgers are not defined yet. They should be
  public, replicated and signed like the registry, but that needs a decision (below).
- **Arbiters are unpaid** (PRJ-001: no fees, no tokens). Volunteers, cooperatives and NGOs have to be willing and available. This is an incentive problem, not a code problem.
- **No appeals, no sanctions for false claimants, no reputation score** (a reputation about people needs its own privacy review).
- **No public list of debtors**: a ruling is shown to those who need it, not published as a list.
- **Legal status is unreviewed.** Not holding funds avoids the biggest regulatory exposure, but arbitration, exclusion of people from a service, and facilitating payments between
  individuals may still be regulated (consumer protection, Banco Central, UIF). The signed record may be useful evidence in mediation or court; its legal value has not been assessed.
  This is a release gate (SAF-099). Nothing here is legal advice.

## Decisions for the maintainers

1. **Default prepayment**: 0 (nothing in advance) today. Should a rider with no history be asked for a deposit once reputation exists?
2. **Who publishes the arbiter pool**: a section of the signed registry (same quorum), or volunteers announcing themselves?
3. **Small-claims threshold**: should damage claims have a cap or a deposit by transfer?
4. ~~Optional crypto escrow module~~ **Now built as a reference** (see DEFI_PAYMENTS.md): it needs an independent audit and the legal review before any real funds.
