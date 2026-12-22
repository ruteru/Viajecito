# contracts/

`TripEscrow.sol`: the ownerless trip escrow described in [docs/DEFI_PAYMENTS.md](../docs/DEFI_PAYMENTS.md).

**Not audited. Do not deploy with real funds** until the independent audit (SAF-105) and the legal review (SAF-099) are done.

```bash
npm ci
npm test      # Hardhat 3, 26 tests
```

Design rules: no owner, no admin, no upgrade, no pause, no fee, no oracle. `ruling-types.json` is shared with the phone app
(`src/defi/escrow.js`) so what arbiters sign and what the contract verifies cannot drift apart.
