# Contributing to Viajecito

Thanks for helping. A few ground rules first, because this project carries real-world risk for real people.

## The rules of this project

1. **Public safety first.** If a feature conflicts with a requirement in
   [docs/SAFETY_REQUIREMENTS.md](docs/SAFETY_REQUIREMENTS.md), the requirement wins and the feature changes (or doesn't ship).
2. **Nobody owns Viajecito and nobody profits from it.** Do not add: payments or fees, ads, trackers/analytics,
   tokens, paid tiers, affiliate links, data collection beyond what a safety requirement needs, or
   anything that gives one person or company control over the network. Such PRs will be closed.
3. **Serverless means serverless.** No operator-run backend. Optional infrastructure (relays) must be
   runnable by anyone and replaceable by the user.
4. **Argentina first.** Defaults, text and rules target Argentina. Keep country-specific data (emergency numbers,
   plate formats, document types) isolated so other countries can be added.
5. **Be kind and keep it safe.** Harassment, doxxing and discrimination are not tolerated. Never post real
   people's personal data (plates, documents, phone numbers) in issues or PRs, use fake data.

## Before you start

- Check existing issues and the [state table in the README](README.md#current-state).
- For anything larger than a small fix, open an issue first and describe the approach.
- If your change touches safety (anything under `src/core/` or any SOS/trip/verification UI) say so in the PR.

## Development setup

```bash
npm install
npm test        # Jest (jest-expo preset)
npm start       # Expo dev server
npm run format  # Prettier
```

The project is **plain JavaScript** (ES modules, JSX for screens). No TypeScript. Document shapes with JSDoc;
shared shapes live in [src/core/types.js](src/core/types.js).

## Code guidelines

- **Safety logic goes in `src/core/`**: pure functions, no React, no network, no `Date.now()`/randomness hidden inside
  (inject them). This keeps it unit-testable and auditable.
- **Fail closed.** On missing, malformed or unexpected input, a safety check must _block_, never pass. Add a test for the bad input.
- **SOS must never depend on anything remote**: no network call, account, feature flag or server config may sit between
  the user and `tel:911`.
- **No secrets, no real personal data** in code, tests, fixtures or screenshots.
- **User-facing text** goes in `src/ui/strings.js` (es-AR). Code, comments and docs are in English.
- Keep dependencies few. Every new dependency is attack surface in a safety app, justify it in the PR.
- Follow the existing style (Prettier config is in the repo).

## Tests

- Every behavior change needs a test; every bug fix needs a test that fails without the fix.
- Safety changes need tests for the **failure** paths, not only the happy path.
- Run `npm test` before pushing. CI must be green.

## Pull requests

1. Fork, branch from `main` (`fix/plate-validation`, `feat/nostr-transport`).
2. Keep PRs focused and small.
3. Fill in the PR template: which `SAF-xxx` requirements the change affects and how you verified it.
4. **Safety-affecting PRs need two approvals**, one of them from someone who did not write the code.
5. Sign off your commits (`git commit -s`) to certify the
   [Developer Certificate of Origin](https://developercertificate.org/). There is no CLA: you keep your copyright and
   license your work under the project's [MIT license](LICENSE).

Commit messages: short imperative subject, then why (not what) in the body.

## Releases and the registry

Nobody, maintainers included, can publish a build alone. A version exists only when a quorum of release-signing keys has signed
a registry listing its source hash ([docs/RELEASES.md](docs/RELEASES.md)). So:

- Do **not** edit `src/release/build-info.js` by hand (the release pipeline stamps it), nor `TRUST_ROOTS` / `REGISTRY_SOURCES` /
  `REQUIRE_ATTESTATION` in `src/release/config.js`, except through a PR that also carries the matching signed registry change.
- Changes under `src/release/`, `src/p2p/mesh.js`, `scripts/release.js` or `.github/workflows/` need **two approvals**.
- Never commit key material (`*.key`, keystores, provisioning profiles). CI fails if one is tracked.
- Your local builds are development builds and are not admitted to the real network, which is expected.
- Want your own network? Fork freely (MIT) and change `NETWORK_NAME` and the signers; you cannot join _this_ network without its quorum.

## Contracts

`contracts/` holds the reference escrow. It is **not audited and must never be deployed with real funds** until SAF-105 and SAF-099 are done.

- Keep it ownerless: no admin, no upgrade, no pause, no fee, no oracle. A change that adds any of these will be rejected.
- Every change needs adversarial tests (`cd contracts && npm test`) and **two approvals**, one from someone who did not write it.
- The phone and the contract must keep agreeing: `contracts/ruling-types.json` and the escrow id vector are shared on purpose.
- Never put real token or contract addresses in `src/defi/config.js` without two independent sources in the PR.

## Reporting problems

- **Bugs and ideas:** open an issue.
- **Vulnerabilities or ways the app could be used to hurt someone:** do not open a public issue, follow [SECURITY.md](SECURITY.md).

## Verified-data and legal changes

Emergency numbers, document requirements (licencia profesional, VTV, seguro) and anything legal must cite an
official source in the PR. If you are a lawyer, a driver, a rider, a security researcher or a safety/NGO professional,
your review is especially valuable, say so in the issue.
