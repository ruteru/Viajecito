import { expect } from 'chai';
import { network } from 'hardhat';
import rulingTypes from '../ruling-types.json' with { type: 'json' };

const { ethers, networkHelpers } = await network.create();

const AMOUNT = 5_000_000n; // 5 USDC (6 decimals)
const HOUR = 3_600;
const DAY = 86_400;
const S = {
  None: 0n,
  Locked: 1n,
  Started: 2n,
  Released: 3n,
  Refunded: 4n,
  Disputed: 5n,
  Resolved: 6n,
};
const N = 0xfffffffffffffffffffffffffffffffebaaedce6af48a03bbfd25e8cd0364141n;

async function setup({ returnsBool = true, feeBps = 0 } = {}) {
  const [rider, driver, a1, a2, a3, stranger, rider2] = await ethers.getSigners();
  const token = await ethers.deployContract('MockERC20', [returnsBool, feeBps]);
  const escrow = await ethers.deployContract('TripEscrow');
  for (const r of [rider, rider2]) {
    await token.mint(r.address, 100_000_000n);
    await token.connect(r).approve(await escrow.getAddress(), ethers.MaxUint256);
  }
  const tripId = ethers.id('trip-1');
  const now = await networkHelpers.time.latest();
  const startBy = now + HOUR;
  const claimableAt = now + DAY;
  const panel = [a1.address, a2.address, a3.address];
  const id = await escrow.escrowId(rider.address, tripId);
  // The same file the phone app uses (src/defi/escrow.js): what is signed here is what the app asks wallets to sign.
  const domain = {
    ...rulingTypes.domain,
    chainId: (await ethers.provider.getNetwork()).chainId,
    verifyingContract: await escrow.getAddress(),
  };
  const lock = (signer = rider, over = {}) =>
    escrow
      .connect(signer)
      .lock(
        over.tripId ?? tripId,
        over.driver ?? driver.address,
        over.token ?? token,
        over.amount ?? AMOUNT,
        over.panel ?? panel,
        over.startBy ?? startBy,
        over.claimableAt ?? claimableAt,
      );
  const sign = (arbiter, riderAmount, driverAmount, escrowId = id) =>
    arbiter.signTypedData(domain, rulingTypes.types, { id: escrowId, riderAmount, driverAmount });
  const signStart = (who = rider, escrowId = id) =>
    who.signTypedData(domain, rulingTypes.startTypes, { id: escrowId });
  /** lock, then the rider signs boarding and the driver submits it */
  const lockAndStart = async (signer = rider) => {
    await lock(signer);
    await escrow.connect(driver).start(id, await signStart(rider));
  };
  return {
    rider,
    driver,
    a1,
    a2,
    a3,
    stranger,
    rider2,
    token,
    escrow,
    tripId,
    startBy,
    claimableAt,
    panel,
    id,
    domain,
    lock,
    sign,
    signStart,
    lockAndStart,
  };
}
const bal = (t, a) => t.balanceOf(a.address ?? a);
const status = async (c, id = c.id) => (await c.escrow.getEscrow(id)).status;

describe('TripEscrow', () => {
  describe('lock (proof of funds)', () => {
    it('takes exactly the amount and records the agreed terms', async () => {
      const c = await setup();
      await c.lock();
      expect(await bal(c.token, c.escrow.target)).to.equal(AMOUNT);
      const e = await c.escrow.getEscrow(c.id);
      expect(e.rider).to.equal(c.rider.address);
      expect(e.driver).to.equal(c.driver.address);
      expect(e.amount).to.equal(AMOUNT);
      expect(e.startBy).to.equal(BigInt(c.startBy));
      expect([...e.panel]).to.deep.equal(c.panel);
      expect(e.status).to.equal(S.Locked);
    });

    it('a rider without the money cannot lock, so there is no trip to start', async () => {
      const c = await setup();
      await expect(c.lock(c.stranger)).to.be.revert(ethers); // no balance, no allowance
      expect(await status(c, await c.escrow.escrowId(c.stranger.address, c.tripId))).to.equal(
        S.None,
      );
    });

    it('rejects bad terms', async () => {
      const c = await setup();
      const rev = (p) => expect(p).to.be.revertedWithCustomError(c.escrow, 'BadArgument');
      const now = await networkHelpers.time.latest();
      await rev(c.lock(c.rider, { amount: 0n }));
      await rev(c.lock(c.rider, { driver: ethers.ZeroAddress }));
      await rev(c.lock(c.rider, { driver: c.rider.address }));
      await rev(c.lock(c.rider, { startBy: now - 1 }));
      await rev(c.lock(c.rider, { startBy: now + DAY, claimableAt: now + HOUR })); // the claim window must open after the start deadline
      await rev(c.lock(c.rider, { claimableAt: now + 1 }));
      await rev(c.lock(c.rider, { panel: [c.a1.address, c.a1.address, c.a3.address] })); // duplicate arbiter
      await rev(c.lock(c.rider, { panel: [c.a1.address, c.a2.address, c.driver.address] })); // driver cannot judge
      await rev(c.lock(c.rider, { panel: [c.a1.address, c.a2.address, c.rider.address] })); // rider cannot judge
      await rev(c.lock(c.rider, { panel: [c.a1.address, c.a2.address, ethers.ZeroAddress] }));
      await rev(c.lock(c.rider, { token: c.stranger.address })); // not a contract
    });

    it('rejects a used trip id, but another rider can use the same id (no squatting)', async () => {
      const c = await setup();
      await c.lock();
      await expect(c.lock()).to.be.revertedWithCustomError(c.escrow, 'BadStatus');
      await c.lock(c.rider2);
      expect(await c.escrow.escrowId(c.rider2.address, c.tripId)).to.not.equal(c.id);
    });

    it('rejects fee-on-transfer tokens (the driver must receive what was agreed)', async () => {
      const c = await setup({ feeBps: 100 });
      await expect(c.lock()).to.be.revertedWithCustomError(c.escrow, 'TransferFailed');
    });

    it('works with tokens that return nothing (USDT-style)', async () => {
      const c = await setup({ returnsBool: false });
      await c.lockAndStart();
      await c.escrow.connect(c.rider).release(c.id);
      expect(await bal(c.token, c.driver)).to.equal(AMOUNT);
    });
  });

  describe('start: only the rider can say the trip began', () => {
    it('accepts the rider signature, submitted by anyone, once', async () => {
      const c = await setup();
      await c.lock();
      const sig = await c.signStart(c.rider);
      await c.escrow.connect(c.stranger).start(c.id, sig);
      expect(await status(c)).to.equal(S.Started);
      await expect(c.escrow.start(c.id, sig)).to.be.revertedWithCustomError(c.escrow, 'BadStatus');
    });

    it("a driver cannot fake a start: not with its own signature, not with a stranger's, not from another escrow", async () => {
      const c = await setup();
      await c.lock();
      const bad = (sig) =>
        expect(c.escrow.connect(c.driver).start(c.id, sig)).to.be.revertedWithCustomError(
          c.escrow,
          'BadSignatures',
        );
      await bad(await c.signStart(c.driver));
      await bad(await c.signStart(c.stranger));
      await bad(await c.signStart(c.rider, await c.escrow.escrowId(c.rider2.address, c.tripId))); // the rider's signature for ANOTHER trip
      await bad('0x');
      const s = ethers.Signature.from(await c.signStart(c.rider));
      const twin = ethers.concat([
        s.r,
        ethers.toBeHex(N - BigInt(s.s), 32),
        ethers.toBeHex(s.v === 27 ? 28 : 27, 1),
      ]);
      await bad(twin); // high-s malleated twin of a valid signature
      expect(await status(c)).to.equal(S.Locked);
    });

    it('cannot start after the start deadline', async () => {
      const c = await setup();
      await c.lock();
      await networkHelpers.time.increase(HOUR + 5);
      await expect(c.escrow.start(c.id, await c.signStart(c.rider))).to.be.revertedWithCustomError(
        c.escrow,
        'BadStatus',
      );
    });
  });

  describe('if the trip never starts: the rider always gets everything back', () => {
    it('driver no-show: the rider cancels after the deadline, with no panel and no loss', async () => {
      const c = await setup();
      const before = await bal(c.token, c.rider);
      await c.lock();
      await expect(c.escrow.connect(c.rider).cancel(c.id)).to.be.revertedWithCustomError(
        c.escrow,
        'BadStatus',
      ); // too early: the driver may still arrive
      await networkHelpers.time.increase(HOUR + 5);
      await expect(c.escrow.connect(c.driver).cancel(c.id)).to.be.revertedWithCustomError(
        c.escrow,
        'NotAllowed',
      );
      await expect(c.escrow.connect(c.driver).claim(c.id)).to.be.revertedWithCustomError(
        c.escrow,
        'BadStatus',
      ); // a driver cannot collect an unstarted trip
      await c.escrow.connect(c.rider).cancel(c.id);
      expect(await bal(c.token, c.rider)).to.equal(before);
      expect(await bal(c.token, c.driver)).to.equal(0n);
      expect(await status(c)).to.equal(S.Refunded);
    });

    it('cannot cancel once started, nor after a dispute freeze', async () => {
      const a = await setup();
      await a.lockAndStart();
      await networkHelpers.time.increase(HOUR + 5);
      await expect(a.escrow.connect(a.rider).cancel(a.id)).to.be.revertedWithCustomError(
        a.escrow,
        'BadStatus',
      );

      const b = await setup();
      await b.lock();
      await b.escrow.connect(b.driver).dispute(b.id); // the driver arrived and the rider is not boarding
      await networkHelpers.time.increase(HOUR + 5);
      await expect(b.escrow.connect(b.rider).cancel(b.id)).to.be.revertedWithCustomError(
        b.escrow,
        'BadStatus',
      );
    });

    it('a driver who arrived to an absent rider can freeze the funds and ask the panel for a cancellation fee', async () => {
      const c = await setup();
      await c.lock();
      await c.escrow.connect(c.driver).dispute(c.id);
      const fee = 500_000n;
      const sigs = [await c.sign(c.a1, AMOUNT - fee, fee), await c.sign(c.a2, AMOUNT - fee, fee)];
      await c.escrow.resolve(c.id, AMOUNT - fee, fee, sigs);
      expect(await bal(c.token, c.driver)).to.equal(fee);
    });
  });

  describe('normal endings', () => {
    it('release: only the rider, only pays the driver, only once', async () => {
      const c = await setup();
      await c.lockAndStart();
      await expect(c.escrow.connect(c.driver).release(c.id)).to.be.revertedWithCustomError(
        c.escrow,
        'NotAllowed',
      );
      await expect(c.escrow.connect(c.stranger).release(c.id)).to.be.revertedWithCustomError(
        c.escrow,
        'NotAllowed',
      );
      await c.escrow.connect(c.rider).release(c.id);
      expect(await bal(c.token, c.driver)).to.equal(AMOUNT);
      expect(await bal(c.token, c.escrow.target)).to.equal(0n);
      await expect(c.escrow.connect(c.rider).release(c.id)).to.be.revertedWithCustomError(
        c.escrow,
        'BadStatus',
      );
      await expect(c.escrow.connect(c.driver).refund(c.id)).to.be.revertedWithCustomError(
        c.escrow,
        'BadStatus',
      );
    });

    it('refund: only the driver, only pays the rider', async () => {
      const c = await setup();
      const start = await bal(c.token, c.rider);
      await c.lock();
      await expect(c.escrow.connect(c.rider).refund(c.id)).to.be.revertedWithCustomError(
        c.escrow,
        'NotAllowed',
      );
      await c.escrow.connect(c.driver).refund(c.id);
      expect(await bal(c.token, c.rider)).to.equal(start);
      expect(await bal(c.token, c.driver)).to.equal(0n);
    });

    it('claim: after the window, only if the rider signed the start, and not before', async () => {
      const c = await setup();
      await c.lockAndStart();
      await expect(c.escrow.connect(c.driver).claim(c.id)).to.be.revertedWithCustomError(
        c.escrow,
        'BadStatus',
      );
      await networkHelpers.time.increase(DAY + 1);
      await expect(c.escrow.connect(c.rider).claim(c.id)).to.be.revertedWithCustomError(
        c.escrow,
        'NotAllowed',
      );
      await c.escrow.connect(c.driver).claim(c.id);
      expect(await bal(c.token, c.driver)).to.equal(AMOUNT);
      await expect(c.escrow.connect(c.driver).claim(c.id)).to.be.revertedWithCustomError(
        c.escrow,
        'BadStatus',
      );
    });
  });

  describe('disputes', () => {
    async function disputed() {
      const c = await setup();
      await c.lockAndStart();
      await c.escrow.connect(c.rider).dispute(c.id);
      return c;
    }

    it('freezes the funds: no claim, and disputes must be opened inside the window by a party', async () => {
      const c = await disputed();
      await networkHelpers.time.increase(DAY + 1);
      await expect(c.escrow.connect(c.driver).claim(c.id)).to.be.revertedWithCustomError(
        c.escrow,
        'BadStatus',
      );

      const d = await setup();
      await d.lockAndStart();
      await expect(d.escrow.connect(d.stranger).dispute(d.id)).to.be.revertedWithCustomError(
        d.escrow,
        'NotAllowed',
      );
      await networkHelpers.time.increase(DAY + 1);
      await expect(d.escrow.connect(d.rider).dispute(d.id)).to.be.revertedWithCustomError(
        d.escrow,
        'BadStatus',
      ); // too late
    });

    it('two of three panel signatures decide the split', async () => {
      const c = await disputed();
      const rider = 1_000_000n;
      const driver = AMOUNT - rider;
      const sigs = [await c.sign(c.a1, rider, driver), await c.sign(c.a3, rider, driver)];
      await c.escrow.connect(c.stranger).resolve(c.id, rider, driver, sigs);
      expect(await bal(c.token, c.driver)).to.equal(driver);
      expect(await bal(c.token, c.escrow.target)).to.equal(0n);
      expect(await status(c)).to.equal(S.Resolved);
    });

    it('one signature, the same arbiter twice, outsiders and parties are not enough', async () => {
      const c = await disputed();
      const r = 0n;
      const d = AMOUNT;
      const bad = (sigs) =>
        expect(c.escrow.resolve(c.id, r, d, sigs)).to.be.revertedWithCustomError(
          c.escrow,
          'BadSignatures',
        );
      await bad([await c.sign(c.a1, r, d)]);
      const same = await c.sign(c.a1, r, d);
      await bad([same, same]);
      await bad([await c.sign(c.a1, r, d), await c.sign(c.stranger, r, d)]);
      await bad([await c.sign(c.rider, r, d), await c.sign(c.driver, r, d)]);
      await bad([]);
    });

    it('a signed ruling cannot be changed, moved to another dispute, or malleated', async () => {
      const c = await disputed();
      const sigs = [await c.sign(c.a1, 0n, AMOUNT), await c.sign(c.a2, 0n, AMOUNT)];
      await expect(c.escrow.resolve(c.id, AMOUNT, 0n, sigs)).to.be.revertedWithCustomError(
        c.escrow,
        'BadSignatures',
      );
      await expect(c.escrow.resolve(c.id, 1n, AMOUNT, sigs)).to.be.revertedWithCustomError(
        c.escrow,
        'BadArgument',
      );
      const other = await c.escrow.escrowId(c.rider2.address, c.tripId);
      const foreign = [
        await c.sign(c.a1, 0n, AMOUNT, other),
        await c.sign(c.a2, 0n, AMOUNT, other),
      ];
      await expect(c.escrow.resolve(c.id, 0n, AMOUNT, foreign)).to.be.revertedWithCustomError(
        c.escrow,
        'BadSignatures',
      );
      const s = ethers.Signature.from(sigs[0]);
      const twin = ethers.concat([
        s.r,
        ethers.toBeHex(N - BigInt(s.s), 32),
        ethers.toBeHex(s.v === 27 ? 28 : 27, 1),
      ]);
      await expect(
        c.escrow.resolve(c.id, 0n, AMOUNT, [twin, sigs[1]]),
      ).to.be.revertedWithCustomError(c.escrow, 'BadSignatures');
      await c.escrow.resolve(c.id, 0n, AMOUNT, sigs);
      await expect(c.escrow.resolve(c.id, 0n, AMOUNT, sigs)).to.be.revertedWithCustomError(
        c.escrow,
        'BadStatus',
      );
    });

    it('a start signature is not a ruling and a ruling is not a start (domain separation)', async () => {
      const c = await setup();
      await c.lock();
      // an arbiter signing "Start(id)" gives nobody the power to start; only the rider's own signature counts
      await expect(c.escrow.start(c.id, await c.signStart(c.a1))).to.be.revertedWithCustomError(
        c.escrow,
        'BadSignatures',
      );
    });

    it('the parties can still settle by themselves while disputed (rider pays or driver concedes)', async () => {
      const a = await disputed();
      await a.escrow.connect(a.rider).release(a.id);
      expect(await bal(a.token, a.driver)).to.equal(AMOUNT);
      const b = await disputed();
      await b.escrow.connect(b.driver).refund(b.id);
      expect(await bal(b.token, b.escrow.target)).to.equal(0n);
    });

    it('if the panel never rules, anyone can trigger a neutral 50/50 split after 30 days', async () => {
      const c = await disputed();
      await expect(c.escrow.settleTimeout(c.id)).to.be.revertedWithCustomError(
        c.escrow,
        'BadStatus',
      );
      await networkHelpers.time.increase(30 * DAY + 1);
      const riderBefore = await bal(c.token, c.rider);
      await c.escrow.connect(c.stranger).settleTimeout(c.id);
      expect(await bal(c.token, c.driver)).to.equal(AMOUNT / 2n);
      expect((await bal(c.token, c.rider)) - riderBefore).to.equal(AMOUNT - AMOUNT / 2n);
      expect(await bal(c.token, c.escrow.target)).to.equal(0n);
    });
  });

  describe('agreement with the phone app', () => {
    it('computes the same escrow id as src/defi/escrow.js (shared vector)', async () => {
      const c = await setup();
      const tripId = ethers.id('vector');
      expect(tripId).to.equal('0x21c55cde1a8b741b30d8e78ab6d05799cd8b24f366a420a4049982f13704a49c');
      expect(
        await c.escrow.escrowId('0x70997970C51812dc3A010C7d01b50e0d17dc79C8', tripId),
      ).to.equal('0x16291429035997014175e9ae8d0fec566d293640e2adf86c1e111191eefe3565');
    });
  });

  describe('safety properties', () => {
    it('has no owner, admin, fee, upgrade or pause: nobody can move funds outside the rules', async () => {
      const c = await setup();
      const names = c.escrow.interface.fragments
        .filter((f) => f.type === 'function')
        .map((f) => f.name);
      for (const forbidden of [
        'owner',
        'transferOwnership',
        'setFee',
        'withdraw',
        'sweep',
        'pause',
        'upgradeTo',
        'upgradeToAndCall',
        'setPanel',
      ]) {
        expect(names).to.not.include(forbidden);
      }
    });

    it('a hostile token cannot re-enter during payout', async () => {
      const [rider, driver, a1, a2, a3] = await ethers.getSigners();
      const token = await ethers.deployContract('ReentrantToken');
      const escrow = await ethers.deployContract('TripEscrow');
      await token.mint(rider.address, AMOUNT * 2n);
      await token.connect(rider).approve(await escrow.getAddress(), ethers.MaxUint256);
      const tripId = ethers.id('evil');
      const id = await escrow.escrowId(rider.address, tripId);
      const now = await networkHelpers.time.latest();
      await escrow
        .connect(rider)
        .lock(
          tripId,
          driver.address,
          token,
          AMOUNT,
          [a1.address, a2.address, a3.address],
          now + HOUR,
          now + DAY,
        );
      await token.arm(await escrow.getAddress(), id, true);
      await escrow.connect(rider).release(id);
      expect(await token.reentered()).to.equal(true);
      expect(await token.balanceOf(driver.address)).to.equal(AMOUNT);
      expect(await token.balanceOf(await escrow.getAddress())).to.equal(0n);
    });

    it('funds held always equal the sum of open escrows (two riders, mixed endings)', async () => {
      const c = await setup();
      await c.lockAndStart();
      await c.lock(c.rider2, { amount: 3_000_000n });
      expect(await bal(c.token, c.escrow.target)).to.equal(AMOUNT + 3_000_000n);
      await c.escrow.connect(c.rider).release(c.id);
      expect(await bal(c.token, c.escrow.target)).to.equal(3_000_000n);
      await c.escrow.connect(c.driver).refund(await c.escrow.escrowId(c.rider2.address, c.tripId));
      expect(await bal(c.token, c.escrow.target)).to.equal(0n);
    });
  });
});
