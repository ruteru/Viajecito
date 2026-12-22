/** @jest-environment node */
import { randomBytes } from 'crypto';
import { newIdentity } from '../p2p/crypto';
import { toHex } from '../p2p/bytes';
import { blind, dealShares, evaluateShare, finalize, lagrange, verifyShare } from './oprf';
import {
  NamingNode,
  RESOLVE_PURPOSE,
  committeeGenesisPolicy,
  encodeGenesisProof,
} from './committee';
import { EPOCH_DAYS, dynamicId, epochOf, ledgerIdOf } from './ids';

const random = (n) => new Uint8Array(randomBytes(n));
const CUIL = new TextEncoder().encode('27300123450');

function committee({
  t = 3,
  n = 5,
  authorize = () => true,
  clock = { t: 1_000_000 },
  authorizeResolve = () => true,
} = {}) {
  const dealt = dealShares(t, n, random);
  const nodes = dealt.shares.map(
    (share) =>
      new NamingNode({
        share,
        identity: newIdentity(random),
        random,
        nowSec: () => clock.t,
        authorizeRegister: authorize,
        authorizeResolve,
      }),
  );
  const publicShares = new Map(dealt.shares.map((s) => [s.index, s.pub]));
  return { dealt, nodes, publicShares, t, clock };
}
function rootFor(c, input, { use = [0, 1, 2], client = 'device-a' } = {}) {
  const { blinded, r } = blind(input, random);
  const answers = use.map((i) => c.nodes[i].evaluate(client, blinded));
  return finalize({ input, r, blinded, answers, publicShares: c.publicShares, t: c.t });
}

describe('the threshold oblivious function', () => {
  it('gives the same root for the same input from any t nodes, and another root for another input', () => {
    const c = committee();
    const a = rootFor(c, CUIL, { use: [0, 1, 2] });
    expect(rootFor(c, CUIL, { use: [4, 2, 0], client: 'device-b' })).toEqual(a);
    expect(rootFor(c, new TextEncoder().encode('27300123451'), { client: 'device-c' })).not.toEqual(
      a,
    );
    expect(a).toHaveLength(32);
  });

  it('a node never sees the input: its view of the same input differs every time', () => {
    expect(toHex(blind(CUIL, random).blinded)).not.toBe(toHex(blind(CUIL, random).blinded));
  });

  it('needs t answers, and ignores an answer that fails its proof', () => {
    const c = committee();
    const { blinded, r } = blind(CUIL, random);
    const answers = [0, 1].map((i) => c.nodes[i].evaluate('d', blinded));
    expect(() =>
      finalize({ input: CUIL, r, blinded, answers, publicShares: c.publicShares, t: 3 }),
    ).toThrow('NOT_ENOUGH_VALID_ANSWERS');
    const liar = { ...c.nodes[2].evaluate('d', blinded), y: c.nodes[3].evaluate('d', blinded).y }; // node 3's point under node 2's name
    expect(verifyShare(c.publicShares.get(3), blinded, liar)).toBe(false);
    expect(() =>
      finalize({
        input: CUIL,
        r,
        blinded,
        answers: [...answers, liar],
        publicShares: c.publicShares,
        t: 3,
      }),
    ).toThrow();
    const honest = c.nodes[2].evaluate('d', blinded);
    expect(verifyShare(c.publicShares.get(3), blinded, honest)).toBe(true);
    expect(
      finalize({
        input: CUIL,
        r,
        blinded,
        answers: [...answers, liar, honest],
        publicShares: c.publicShares,
        t: 3,
      }),
    ).toHaveLength(32);
  });

  it('rations queries per device, so guessing CUILs one by one is slow', () => {
    const c = committee();
    for (let i = 0; i < 5; i++) c.nodes[0].evaluate('phone', blind(CUIL, random).blinded);
    expect(() => c.nodes[0].evaluate('phone', blind(CUIL, random).blinded)).toThrow('RATE_LIMITED');
    c.nodes[0].evaluate('another phone', blind(CUIL, random).blinded);
    c.clock.t += 3601;
    expect(() => c.nodes[0].evaluate('phone', blind(CUIL, random).blinded)).not.toThrow();
  });

  it('fewer than t shares say nothing: two shares do not give the root of any input', () => {
    const c = committee();
    const { blinded, r } = blind(CUIL, random);
    const two = [0, 1].map((i) => evaluateShare(c.dealt.shares[i], blinded, random));
    expect(() =>
      finalize({ input: CUIL, r, blinded, answers: two, publicShares: c.publicShares, t: 2 }),
    ).not.toThrow(); // a lower t would "work": t is part of the committee's definition
    expect(
      finalize({ input: CUIL, r, blinded, answers: two, publicShares: c.publicShares, t: 2 }),
    ).not.toEqual(rootFor(c, CUIL));
  });
});

describe('ids that change', () => {
  const root = random(32);
  it('are fresh each epoch, unlinkable without the root, and different for different roots', () => {
    const e = epochOf(100);
    expect(dynamicId(root, e)).not.toEqual(dynamicId(root, e + 1));
    expect(dynamicId(root, e)).toEqual(dynamicId(root, e));
    expect(dynamicId(random(32), e)).not.toEqual(dynamicId(root, e));
    expect(epochOf(0)).toBe(0);
    expect(epochOf(EPOCH_DAYS)).toBe(1);
    expect(ledgerIdOf(newIdentity(random).pub)).toHaveLength(32);
  });
});

describe('registration and resolution by the network', () => {
  const key = newIdentity(random);
  const ledger = ledgerIdOf(key.pub);

  it('gives one certificate per root per ledger, refuses a second profile for the same person, and does not say which ledger', () => {
    const c = committee();
    const root = rootFor(c, CUIL);
    const r1 = c.nodes.map((n) =>
      n.register({ root, ledgerId: ledger, key: key.pub, evidence: 'ok' }),
    );
    expect(r1.every((x) => x.ok)).toBe(true);
    const other = newIdentity(random);
    const dup = c.nodes[0].register({
      root,
      ledgerId: ledgerIdOf(other.pub),
      key: other.pub,
      evidence: 'ok',
    });
    expect(dup).toEqual({ ok: false, reason: 'EXISTS' });
    // the same ledger can register again (another node, a retry)
    expect(c.nodes[0].register({ root, ledgerId: ledger, key: key.pub, evidence: 'ok' }).ok).toBe(
      true,
    );
  });

  it('refuses without the evidence its policy asks for', () => {
    const c = committee({ authorize: (ev) => ev === 'official build' });
    const root = rootFor(c, CUIL);
    expect(
      c.nodes[0].register({ root, ledgerId: ledger, key: key.pub, evidence: 'a modified app' }),
    ).toEqual({ ok: false, reason: 'NOT_AUTHORIZED' });
  });

  it('resolves a dynamic id to the profile for an accepted purpose, logs every try, and cannot be asked for no reason', () => {
    const c = committee({ authorizeResolve: (rq) => rq.purpose !== RESOLVE_PURPOSE.AUDIT });
    const root = rootFor(c, CUIL);
    c.nodes[0].register({ root, ledgerId: ledger, key: key.pub, evidence: 'ok' });
    const day = 700;
    const id = dynamicId(root, epochOf(day));
    const ok = c.nodes[0].resolve({
      id,
      epoch: epochOf(day),
      purpose: RESOLVE_PURPOSE.IMPERSONATION,
    });
    expect(ok).toMatchObject({ ok: true, root: toHex(root) });
    expect(c.nodes[0].resolve({ id, epoch: epochOf(day), purpose: RESOLVE_PURPOSE.AUDIT })).toEqual(
      { ok: false, reason: 'NOT_AUTHORIZED' },
    );
    expect(
      c.nodes[0].resolve({
        id: random(32),
        epoch: epochOf(day),
        purpose: RESOLVE_PURPOSE.SUSPENSION,
      }),
    ).toEqual({ ok: false, reason: 'UNKNOWN' });
    expect(c.nodes[0].log).toHaveLength(3); // the refusal and the miss are logged too
    // another epoch's id does not resolve with this epoch
    expect(
      c.nodes[0].resolve({ id, epoch: epochOf(day) + 1, purpose: RESOLVE_PURPOSE.SUSPENSION }).ok,
    ).toBe(false);
  });

  it('follows the identity keys of a profile, for reports and flags', () => {
    const c = committee();
    const root = rootFor(c, CUIL);
    c.nodes[0].register({ root, ledgerId: ledger, key: key.pub, evidence: 'ok' });
    const k2 = newIdentity(random);
    expect(c.nodes[0].addKey(ledger, k2.pub)).toBe(true);
    expect(c.nodes[0].rootOfKey(toHex(k2.pub))).toBe(toHex(root));
    expect(c.nodes[0].keysOfRoot(toHex(root))).toHaveLength(2);
    expect(c.nodes[0].rootOfKey('00'.repeat(32))).toBeNull();
    expect(c.nodes[0].addKey(random(32), k2.pub)).toBe(false);
  });

  it('puts a proof in the first entry of a ledger that any phone can check against the committee keys', () => {
    const c = committee();
    const root = rootFor(c, CUIL);
    const certs = c.nodes
      .slice(0, 3)
      .map((n) => n.register({ root, ledgerId: ledger, key: key.pub, evidence: 'ok' }));
    const proof = encodeGenesisProof(certs);
    const keys = new Map(c.nodes.map((n) => [n.share.index, n.identity.pub]));
    const policy = committeeGenesisPolicy({ committee: keys, t: 3 });
    expect(policy({ proof, profileId: ledger })).toBe(true);
    expect(policy({ proof, profileId: ledgerIdOf(newIdentity(random).pub) })).toBe(false); // somebody else's ledger
    expect(committeeGenesisPolicy({ committee: keys, t: 4 })({ proof, profileId: ledger })).toBe(
      false,
    );
    expect(
      policy({ proof: encodeGenesisProof([certs[0], certs[0], certs[0]]), profileId: ledger }),
    ).toBe(false); // one node three times
    expect(policy({ proof: new Uint8Array(3), profileId: ledger })).toBe(false);
  });
});
