# registry/

Where the community authorises builds. See [docs/RELEASES.md](../docs/RELEASES.md).

- `draft.json`: the human-reviewable proposal (new release, revocation, minimum safe version, key rotation).
  It changes **only through a pull request**, reviewed in public.
- `signatures/*.sig`: one file per signer, produced offline after reviewing `npm run release -- body`.
- `registry.bin`: the assembled, quorum-signed registry that phones verify. CI verifies it on every push.

Never commit secret keys (`*.key`); CI fails if one is tracked.
