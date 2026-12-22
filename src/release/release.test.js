import {
  CLASS,
  PLATFORM,
  REASON,
  ReleaseGuard,
  STATE,
  STATUS,
  NETWORK_ID,
  Admission,
  hopChallenge,
  refreshRegistry,
  isAllowedSource,
  verifySnapshot,
  assemble,
  decodeBody,
  chunkedStore,
  WARNING,
  warningKind,
  REJECT,
} from './index';
import {
  FakePlatform,
  makeEnv,
  makeSigners,
  makeSnapshot,
  random,
  release,
  sourceHashOf,
  T0,
  DAY,
  certDigest,
  kycFor,
  DRIVER_FIELDS,
} from '../p2p/testkit';
import { toHex } from '../p2p/bytes';
import {
  MemoryHub,
  MeshRouter,
  ViajecitoNode,
  newIdentity,
  verifyRecord,
  Writer,
  buildDeny,
} from '../p2p';

const contains = (hay, needle) => {
  outer: for (let i = 0; i + needle.length <= hay.length; i++) {
    for (let j = 0; j < needle.length; j++) if (hay[i + j] !== needle[j]) continue outer;
    return true;
  }
  return false;
};
const guardFor = (
  env,
  { versionCode = 1, label = `official-${versionCode}`, ingest = true, store } = {},
) => {
  const g = new ReleaseGuard({
    roots: env.genesisRoots,
    networkId: NETWORK_ID,
    build: { versionCode, hash: sourceHashOf(label) },
    nowSec: env.nowSec,
    store,
  });
  if (ingest) g.ingest(env.snap.bytes);
  return g;
};
const snapN = (env, opts) =>
  makeSnapshot({ signers: env.signers, threshold: 2, now: env.clock.t, ...opts });

describe('registry snapshot: quorum authority', () => {
  it('accepts a k-of-n quorum and nothing less', () => {
    const env = makeEnv();
    const roots = env.genesisRoots;
    const ctx = { networkId: NETWORK_ID, nowSec: env.clock.t };
    expect(verifySnapshot(env.snap.bytes, roots, ctx).ok).toBe(true);

    const one = snapN(env, { signWith: [env.signers[0]] });
    expect(verifySnapshot(one.bytes, roots, ctx)).toEqual({ ok: false, reason: 'QUORUM' });
  });

  it('ignores signatures by non-roots and counts a signer once', () => {
    const env = makeEnv();
    const strangers = makeSigners(5);
    const ctx = { networkId: NETWORK_ID, nowSec: env.clock.t };
    const fake = snapN(env, { signWith: strangers });
    expect(verifySnapshot(fake.bytes, env.genesisRoots, ctx).reason).toBe('QUORUM');

    const dup = snapN(env, { signWith: [env.signers[0], env.signers[0], strangers[0]] });
    expect(verifySnapshot(dup.bytes, env.genesisRoots, ctx).reason).toBe('QUORUM');
  });

  it('rejects any alteration of the signed content, other networks and expired registries', () => {
    const env = makeEnv();
    const ctx = { networkId: NETWORK_ID, nowSec: env.clock.t };
    const evil = Uint8Array.from(env.snap.bytes);
    evil[40] ^= 1;
    expect(verifySnapshot(evil, env.genesisRoots, ctx).ok).toBe(false);

    const other = snapN(env, { networkId: Uint8Array.of(1, 2, 3, 4) });
    expect(verifySnapshot(other.bytes, env.genesisRoots, ctx).reason).toBe('WRONG_NETWORK');

    env.clock.t += 31 * DAY;
    expect(
      verifySnapshot(env.snap.bytes, env.genesisRoots, {
        networkId: NETWORK_ID,
        nowSec: env.clock.t,
      }).reason,
    ).toBe('EXPIRED');
  });

  it('refuses weak or empty roots (no minority quorum, no unconfigured network)', () => {
    const env = makeEnv();
    const ctx = { networkId: NETWORK_ID, nowSec: env.clock.t };
    const hex = env.genesisRoots.signers;
    expect(verifySnapshot(env.snap.bytes, { threshold: 1, signers: hex }, ctx).reason).toBe(
      'NO_ROOTS',
    );
    expect(verifySnapshot(env.snap.bytes, { threshold: 0, signers: [] }, ctx).reason).toBe(
      'NO_ROOTS',
    );
    const weakNext = snapN(env, { nextRoots: { threshold: 1, signers: hex } });
    expect(verifySnapshot(weakNext.bytes, env.genesisRoots, ctx).reason).toBe('BAD_ROOTS');
  });

  it('round-trips and is deterministic regardless of release order', () => {
    const env = makeEnv();
    const a = snapN(env, { releases: [release(1), release(2)] });
    const b = snapN(env, { releases: [release(2), release(1)] });
    expect(toHex(a.body)).toBe(toHex(b.body));
    expect(decodeBody(a.body).releases.map((r) => r.versionCode)).toEqual([1, 2]);
  });
});

describe('release guard: what makes a build dangerous', () => {
  it('is blocked until it has verified a registry (fail closed)', () => {
    const env = makeEnv();
    const g = guardFor(env, { ingest: false });
    expect(g.status().state).toBe(STATE.NO_REGISTRY);
    expect(g.allowed()).toBe(false);
    expect(guardFor(env).status().state).toBe(STATE.OK);
  });

  it('unregistered hashes are dangerous, including a real version number with different code', () => {
    const env = makeEnv();
    expect(guardFor(env, { label: 'my-fork' }).status()).toMatchObject({
      state: STATE.DANGEROUS_BUILD,
      cls: CLASS.UNREGISTERED,
    });
    // versionCode 1 exists, but this is not the registered code for it: tampered
    expect(guardFor(env, { versionCode: 1, label: 'official-1-but-edited' }).status().state).toBe(
      STATE.DANGEROUS_BUILD,
    );
  });

  it('a "future" hash newer than the registry cannot be verified, so it cannot run', () => {
    const env = makeEnv();
    expect(guardFor(env, { versionCode: 9, label: 'official-9' }).status().state).toBe(
      STATE.UNVERIFIED_BUILD,
    );
  });

  it('revoked builds are dangerous and say why', () => {
    const env = makeEnv({
      snapshot: {
        releases: [
          release(1, 'official-1', { status: STATUS.REVOKED, reason: REASON.COMPROMISED }),
          release(2),
        ],
      },
    });
    expect(guardFor(env, { versionCode: 1 }).status()).toMatchObject({
      state: STATE.DANGEROUS_BUILD,
      cls: CLASS.REVOKED,
      reason: 'COMPROMISED',
    });
    expect(guardFor(env, { versionCode: 2 }).status().state).toBe(STATE.OK);
  });

  it('builds below the safe floor must update', () => {
    const env = makeEnv({ snapshot: { minSafe: 2, releases: [release(1), release(2)] } });
    expect(guardFor(env, { versionCode: 1 }).status()).toMatchObject({
      state: STATE.MUST_UPDATE,
      minSafe: 2,
      latest: 2,
    });
  });

  it('an expired registry blocks until refreshed', () => {
    const env = makeEnv();
    const g = guardFor(env);
    env.clock.t += 31 * DAY;
    expect(g.status().state).toBe(STATE.REGISTRY_STALE);
    expect(g.allowed()).toBe(false);
    g.ingest(snapN(env, { seq: 2 }).bytes);
    expect(g.allowed()).toBe(true);
  });

  it('cannot be rolled back to an older registry that predates a revocation', () => {
    const env = makeEnv({ snapshot: { releases: [release(1), release(2)] } });
    const g = guardFor(env, { versionCode: 1 });
    expect(g.allowed()).toBe(true);
    const revoked = snapN(env, {
      seq: 2,
      releases: [
        release(1, 'official-1', { status: STATUS.REVOKED, reason: REASON.VULNERABLE }),
        release(2),
      ],
    });
    expect(g.ingest(revoked.bytes).result).toBe('accepted');
    expect(g.allowed()).toBe(false);
    expect(g.ingest(env.snap.bytes).result).toBe('stale'); // replaying the old, validly signed one changes nothing
    expect(g.allowed()).toBe(false);
  });

  it('two different quorum-signed registries for one seq block the app until a higher seq', () => {
    const env = makeEnv({ snapshot: { releases: [release(1), release(2)] } });
    const g = guardFor(env);
    const a = snapN(env, { seq: 2, releases: [release(1), release(2)] });
    const b = snapN(env, { seq: 2, releases: [release(1)] });
    expect(g.ingest(a.bytes).result).toBe('accepted');
    expect(g.ingest(b.bytes).result).toBe('conflict');
    expect(g.status().state).toBe(STATE.REGISTRY_CONFLICT);
    expect(g.ingest(snapN(env, { seq: 3 }).bytes).result).toBe('accepted');
    expect(g.allowed()).toBe(true);
  });

  it('rotates signing keys through the registry itself, and forgets the old keys', () => {
    const env = makeEnv();
    const g = guardFor(env);
    const next = makeSigners(3);
    const nextRoots = { threshold: 2, signers: next.map((s) => toHex(s.pub)) };
    expect(g.ingest(snapN(env, { seq: 2, nextRoots }).bytes).result).toBe('accepted'); // signed by the OLD quorum
    expect(
      g.ingest(makeSnapshot({ signers: next, threshold: 2, now: env.clock.t, seq: 3 }).bytes)
        .result,
    ).toBe('accepted');
    expect(g.ingest(snapN(env, { seq: 4 }).bytes)).toMatchObject({
      result: 'rejected',
      reason: 'QUORUM',
    }); // old keys are dead
  });

  it('restores the last verified registry (and rotated roots) across restarts; corrupt storage means blocked', async () => {
    const mem = new Map();
    const store = { get: async (k) => mem.get(k) ?? null, set: async (k, v) => void mem.set(k, v) };
    const env = makeEnv();
    const g = guardFor(env, { store });
    const next = makeSigners(3);
    g.ingest(
      snapN(env, { seq: 2, nextRoots: { threshold: 2, signers: next.map((s) => toHex(s.pub)) } })
        .bytes,
    );

    const g2 = guardFor(env, { ingest: false, store });
    await g2.load();
    expect(g2.seq).toBe(2);
    expect(g2.allowed()).toBe(true);
    expect(g2.ingest(env.snap.bytes).result).toBe('rejected'); // genesis keys no longer authorised

    mem.set([...mem.keys()][0], '{not json');
    const g3 = guardFor(env, { ingest: false, store });
    await g3.load();
    expect(g3.status().state).toBe(STATE.NO_REGISTRY);
  });
});

describe('admission: proving a build', () => {
  const challenge = random(32);

  it('accepts an official build and binds the proof to its challenge', () => {
    const env = makeEnv();
    const a = env.admission();
    const b = env.admission();
    const proof = a.prove(challenge);
    expect(b.check(proof, challenge)).toMatchObject({ ok: true, attested: false });
    expect(b.check(proof, random(32)).reason).toBe('BAD_SIGNATURE'); // replay under another challenge
    const bad = Uint8Array.from(proof);
    bad[10] ^= 1;
    expect(b.check(bad, challenge).ok).toBe(false);
    expect(b.check(Uint8Array.of(1, 2, 3), challenge).reason).toBe('MALFORMED');
  });

  it('a proof relayed by a man in the middle fails: it is bound to both link addresses', () => {
    const env = makeEnv();
    const official = env.admission();
    const verifier = env.admission();
    const nonce = random(16);
    // The attacker M forwards A's challenge to an official peer O and relays O's answer back to A.
    const answerO = official.prove(hopChallenge(nonce, 'M', 'O')); // what O computes: verifier=M, prover=O
    expect(verifier.check(answerO, hopChallenge(nonce, 'A', 'M')).reason).toBe('BAD_SIGNATURE'); // what A expects: verifier=A, prover=M
  });

  it.each([
    ['an unregistered fork', { label: 'fork' }, 'UNREGISTERED'],
    [
      'a registered version number with edited code',
      { versionCode: 1, label: 'edited' },
      'UNREGISTERED',
    ],
    [
      'a build newer than our registry',
      { versionCode: 7, label: 'official-7', ingest: false },
      'UNVERIFIABLE',
    ],
  ])('rejects %s', (_n, spec, reason) => {
    const env = makeEnv();
    const peer = env.admission({ ...spec, ingest: spec.ingest ?? true });
    const me = env.admission();
    const r = me.check(peer.prove(challenge), challenge);
    expect(r).toMatchObject({ ok: false, reason });
  });

  it('rejects revoked and outdated builds', () => {
    const env = makeEnv({
      snapshot: {
        minSafe: 3,
        releases: [
          release(1, 'official-1', { status: STATUS.REVOKED, reason: REASON.MALICIOUS }),
          release(2),
          release(3),
        ],
      },
    });
    const me = env.admission({ versionCode: 3 });
    expect(me.check(env.admission({ versionCode: 1 }).prove(challenge), challenge).reason).toBe(
      'REVOKED',
    );
    // v2 is below the floor and so blocks itself; prove with a guard that has no registry to bypass its own check
    const old = env.admission({ versionCode: 2, ingest: false });
    expect(me.check(old.prove(challenge), challenge).reason).toBe('OUTDATED');
  });

  it('a blocked app admits nobody', () => {
    const env = makeEnv();
    const blocked = env.admission({ ingest: false });
    expect(blocked.check(env.admission().prove(challenge), challenge).reason).toBe('SELF_BLOCKED');
  });
});

describe('attestation: the only thing that stops a fork that LIES', () => {
  const challenge = random(32);
  const attackerCert = certDigest('attacker-key');

  it('without attestation a lying fork is indistinguishable (documented limit)', () => {
    const env = makeEnv();
    const liar = env.admission({ label: 'official-1' }); // claims the official hash; its real code is different
    expect(env.admission().check(liar.prove(challenge), challenge).ok).toBe(true);
  });

  it('with attestation required, a lying fork is refused', () => {
    const env = makeEnv();
    const me = env.admission({ requireAttestation: true });
    const official = env.admission({ attest: true });
    expect(me.check(official.prove(challenge), challenge)).toMatchObject({
      ok: true,
      attested: true,
    });

    const noEvidence = env.admission({ label: 'official-1' });
    expect(me.check(noEvidence.prove(challenge), challenge).reason).toBe('ATTESTATION_REQUIRED');

    // The platform honestly reports the fork's real signing key: not an official certificate.
    const signedByAttacker = env.admission({
      label: 'official-1',
      attest: true,
      cert: attackerCert,
    });
    expect(me.check(signedByAttacker.prove(challenge), challenge).reason).toBe('CERT_NOT_OFFICIAL');
  });

  it('evidence cannot be copied from an official install onto another one', () => {
    const env = makeEnv();
    const me = env.admission({ requireAttestation: true });
    const official = env.admission({ attest: true });
    const fork = env.admission({ label: 'official-1' });
    fork.setEvidence(official.evidence); // stolen evidence, but bound to the official install's session key
    expect(me.check(fork.prove(challenge), challenge).reason).toBe('ATTESTATION_INVALID');
  });

  it('the attested version must match the declared one, and an unverifiable attestation never passes', () => {
    const env = makeEnv({ snapshot: { releases: [release(1), release(2)] } });
    const me = env.admission({ requireAttestation: true });
    const liar = env.admission({ versionCode: 2, attest: true });
    liar.setEvidence(env.platform.attest({ challenge: liar.challengeForPlatform, versionCode: 1 })); // attested as v1, claims v2
    expect(me.check(liar.prove(challenge), challenge).reason).toBe('ATTESTATION_INVALID');

    const noVerifier = env.admission({ requireAttestation: true });
    noVerifier.attestationVerifier = null;
    expect(
      noVerifier.check(env.admission({ attest: true }).prove(challenge), challenge).reason,
    ).toBe('ATTESTATION_UNSUPPORTED');
  });

  it('a platform that is not the trusted root cannot vouch for anything', () => {
    const env = makeEnv();
    const me = env.admission({ requireAttestation: true });
    const rogue = env.admission();
    rogue.setEvidence(
      new FakePlatform().attest({ challenge: rogue.challengeForPlatform, versionCode: 1 }),
    );
    expect(me.check(rogue.prove(challenge), challenge).reason).toBe('ATTESTATION_INVALID');
  });
});

describe('the network refuses unconfirmed builds at the lowest level', () => {
  function net(edges, builds = {}, opts = {}) {
    const env = opts.env ?? makeEnv({ snapshot: opts.snapshot });
    const hub = new MemoryHub({ fullMesh: false });
    const routers = {};
    const names = [...new Set(edges.flatMap((e) => e.split('-')))];
    for (const n of names) {
      routers[n] = new MeshRouter({
        carrier: hub.join(n),
        nowSec: env.nowSec,
        admission: env.admission(builds[n] ?? {}),
      });
    }
    for (const e of edges) hub.connect(...e.split('-'));
    hub.flush();
    return { env, hub, routers };
  }

  it('an unregistered fork is ignored by everyone, and is told why', () => {
    const { hub, routers } = net(['A-F'], { F: { label: 'fork' } });
    expect(routers.F.guard.status().state).toBe(STATE.DANGEROUS_BUILD); // an honest fork blocks itself…
    // …and even a rogue fork that patches out its own check is refused by the peers:
    routers.F.guard.allowed = () => true;
    routers.F.admission.guard.allowed = () => true;
    routers.F._sendHello('A');
    hub.flush();
    expect(routers.A.admitted.has('F')).toBe(false);
    expect(routers.F.rejections.get('A')).toBe('UNREGISTERED');
    routers.F.carrier.send('A', Uint8Array.of(0x20, 4, 1, 2, 3));
    hub.flush();
    expect(routers.A.stats.notAdmitted).toBeGreaterThan(0);
  });

  it('a fork cannot sit in the middle of a path: nothing crosses it', () => {
    const env = makeEnv();
    const hub = new MemoryHub({ fullMesh: false });
    const r = {};
    for (const [n, spec] of [
      ['R', {}],
      ['F', { label: 'fork' }],
      ['D', {}],
    ]) {
      r[n] = new MeshRouter({
        carrier: hub.join(n),
        nowSec: env.nowSec,
        admission: env.admission(spec),
      });
    }
    r.F.admission.guard.allowed = () => true; // a rogue fork that ignores its own guard
    hub.connect('R', 'F');
    hub.connect('F', 'D');
    hub.flush();
    expect(r.R.neighbors()).toEqual([]);
    expect(r.D.neighbors()).toEqual([]);
  });

  it('a build with no registry yet heals itself from a neighbour, then joins', () => {
    const env = makeEnv();
    const hub = new MemoryHub({ fullMesh: false });
    const old = new MeshRouter({
      carrier: hub.join('A'),
      nowSec: env.nowSec,
      admission: env.admission(),
    });
    const fresh = new MeshRouter({
      carrier: hub.join('N'),
      nowSec: env.nowSec,
      admission: env.admission({ ingest: false }),
    });
    expect(fresh.guard.status().state).toBe(STATE.NO_REGISTRY);
    hub.connect('A', 'N');
    hub.flush();
    expect(fresh.guard.allowed()).toBe(true); // got the signed registry from the phone next to it
    expect(fresh.admitted.has('A')).toBe(true);
    expect(old.admitted.has('N')).toBe(true);
  });

  it('an outdated build learns it must update, and the network keeps ignoring it', () => {
    const env = makeEnv({ snapshot: { releases: [release(1), release(2)] } });
    const hub = new MemoryHub({ fullMesh: false });
    const current = new MeshRouter({
      carrier: hub.join('N'),
      nowSec: env.nowSec,
      admission: env.admission({ versionCode: 2 }),
    });
    const old = new MeshRouter({
      carrier: hub.join('P'),
      nowSec: env.nowSec,
      admission: env.admission({ versionCode: 1 }),
    });
    // N already holds a newer registry (floor raised to 2); P still holds seq 1
    current.guard.ingest(
      makeSnapshot({
        signers: env.signers,
        threshold: 2,
        now: env.clock.t,
        seq: 2,
        minSafe: 2,
        releases: [release(1), release(2)],
      }).bytes,
    );
    expect(old.guard.allowed()).toBe(true);
    hub.connect('N', 'P');
    hub.flush();
    expect(old.guard.status().state).toBe(STATE.MUST_UPDATE);
    expect(old.rejections.get('N')).toBe('OUTDATED');
    expect(current.admitted.has('P')).toBe(false);
    const oldId = newIdentity(random);
    expect(() =>
      new ViajecitoNode({
        ...kycFor(oldId),
        identity: oldId,
        carrier: old,
        random,
        nowSec: env.nowSec,
      }).requestRide({ lat: 0, lng: 0 }),
    ).toThrow(/BUILD_NOT_ADMITTED:MUST_UPDATE/);
  });

  it('a revoked build is cut off the moment the revocation propagates', () => {
    const env = makeEnv({ snapshot: { releases: [release(1), release(2)] } });
    const hub = new MemoryHub({ fullMesh: false });
    const mk = (n, v) =>
      new MeshRouter({
        carrier: hub.join(n),
        nowSec: env.nowSec,
        admission: env.admission({ versionCode: v }),
      });
    const A = mk('A', 2);
    const B = mk('B', 1);
    const C = mk('C', 2);
    hub.connect('A', 'B');
    hub.flush();
    expect(A.admitted.has('B')).toBe(true);
    C.guard.ingest(
      makeSnapshot({
        signers: env.signers,
        threshold: 2,
        now: env.clock.t,
        seq: 2,
        releases: [
          release(1, 'official-1', { status: STATUS.REVOKED, reason: REASON.VULNERABLE }),
          release(2),
        ],
      }).bytes,
    );
    hub.connect('A', 'C');
    hub.flush();
    expect(A.guard.seq).toBe(2);
    expect(A.admitted.has('B')).toBe(false); // evicted
    expect(B.guard.status()).toMatchObject({ state: STATE.DANGEROUS_BUILD, reason: 'VULNERABLE' }); // and B learned it from the gossip
    expect(B.neighbors()).toEqual([]);
  });

  it('forged registries from the network change nothing', () => {
    const { hub, routers } = net(['A-B']);
    const attacker = makeSigners(3);
    const forged = makeSnapshot({
      signers: attacker,
      threshold: 2,
      now: routers.A.nowSec(),
      seq: 99,
      releases: [release(1), release(66, 'evil')],
    });
    routers.B.carrier.send('A', Uint8Array.of(0x42, ...forged.bytes));
    hub.flush();
    expect(routers.A.guard.seq).toBe(1);
  });
});

describe('end-to-end admission survives a compromised relay', () => {
  const BA = { lat: -34.6037, lng: -58.3816 };
  const DEST = { lat: -34.5875, lng: -58.4305 };
  const CREDS = {
    name: 'Juan Pérez',
    plate: 'AB123CD',
    licenseClass: 'D1',
    vehicleType: 1,
    make: 'TOYOTA',
    model: 'COROLLA',
    licenseExpires: '2027-12-31',
    vtvExpires: '2027-12-31',
    insuranceExpires: '2027-12-31',
  };

  function setup({ driverSpec = {}, riderSpec = {}, relaySpec = {}, snapshot } = {}) {
    const env = makeEnv({ snapshot });
    const hub = new MemoryHub({ fullMesh: false });
    const mk = (n, spec) =>
      new MeshRouter({ carrier: hub.join(n), nowSec: env.nowSec, admission: env.admission(spec) });
    const R = mk('R', riderSpec);
    const A = mk('A', relaySpec);
    const D = mk('D', driverSpec);
    // A is a compromised relay that admits anybody
    A.admission.check = () => ({ ok: true, build: { versionCode: 1, platform: 1, hash: '00' } });
    // Rogue forks that ignore their OWN guard (the other side must still refuse them):
    for (const x of [R, D]) {
      x.guard.allowed = () => true;
      x.guard.status = () => ({ state: 'OK' });
    }
    hub.connect('R', 'A');
    hub.connect('A', 'D');
    hub.flush();
    const riderId = newIdentity(random);
    const rider = new ViajecitoNode({
      ...kycFor(riderId),
      identity: riderId,
      carrier: R,
      random,
      nowSec: env.nowSec,
    });
    const driverId = newIdentity(random);
    const driver = new ViajecitoNode({
      ...kycFor(driverId, { fields: DRIVER_FIELDS }),
      identity: driverId,
      carrier: D,
      random,
      nowSec: env.nowSec,
    });
    driver.onRideRequest = (h) => driver.offer(h, CREDS);
    const wire = [];
    hub.tap((b) => wire.push(b));
    const w = {
      env,
      hub,
      rider,
      driver,
      wire,
      offers: [],
      rejected: [],
      driverRejected: [],
      riderWarnings: [],
      driverWarnings: [],
    };
    rider.onOffer = (o) => w.offers.push(o);
    rider.onRejected = (r) => w.rejected.push(r);
    driver.onRejected = (r) => w.driverRejected.push(r);
    rider.onBuildWarning = (x) => w.riderWarnings.push(x);
    driver.onBuildWarning = (x) => w.driverWarnings.push(x);
    return w;
  }

  it('an official driver completes the trip and the record names the builds both ran', () => {
    const w = setup();
    w.rider.requestRide(BA);
    w.hub.flush();
    expect(w.offers.length).toBe(1);
    const s = w.rider.accept(w.offers[0], { pickup: BA, dropoff: DEST });
    w.hub.flush();
    const v = verifyRecord(s.exportRecord());
    expect(v.problems).toEqual([]);
    expect(v.builds.driver).toMatchObject({ versionCode: 1, attested: false });
    expect(v.builds.rider).toMatchObject({ versionCode: 1 });
  });

  it('an unregistered driver build is rejected by the rider even though the relay let it through', () => {
    const w = setup({ driverSpec: { label: 'driver-fork' } });
    w.rider.requestRide(BA);
    w.hub.flush();
    expect(w.offers).toEqual([]);
    expect(w.rejected).toEqual([
      expect.objectContaining({ role: 'driver', reason: 'UNREGISTERED' }),
    ]);
  });

  const hasType = (wire, t) => wire.some((b) => b[0] === t);

  it('a bad DRIVER build is refused automatically: the rider reveals nothing and the driver is warned', () => {
    const w = setup({ driverSpec: { label: 'driver-fork' } });
    w.rider.requestRide(BA);
    w.hub.flush();
    expect(hasType(w.wire, 0x04)).toBe(false); // the rider never even sent its own build proof
    expect(hasType(w.wire, 0x45)).toBe(true); // a signed DENY travelled back
    expect(w.driverWarnings).toEqual([
      expect.objectContaining({ kind: 'UNVERIFIED_APP', reason: 'UNREGISTERED', scope: 'peer' }),
    ]);
    expect(w.riderWarnings).toEqual([]); // the honest side is not alarmed
  });

  it('a bad RIDER build is refused automatically: the driver reveals nothing personal and the rider is warned', () => {
    const w = setup({ riderSpec: { label: 'rider-fork' } });
    w.rider.requestRide(BA);
    w.hub.flush();
    expect(w.driverRejected).toEqual([
      expect.objectContaining({ role: 'rider', reason: 'UNREGISTERED' }),
    ]);
    expect(hasType(w.wire, 0x05)).toBe(false); // credentials were never sent
    const enc = new TextEncoder();
    for (const secret of ['AB123CD', 'Juan']) {
      for (const f of w.wire) expect(contains(f, enc.encode(secret))).toBe(false);
    }
    expect(w.offers).toEqual([]);
    expect(w.driver.pendingOffers.size).toBe(0);
    expect(w.riderWarnings).toEqual([
      expect.objectContaining({ kind: 'UNVERIFIED_APP', reason: 'UNREGISTERED', scope: 'peer' }),
    ]);
    expect(w.driverWarnings).toEqual([]);
  });

  it('an outdated build is told to update (not accused of being malicious)', () => {
    const w = setup({
      snapshot: { minSafe: 2, releases: [release(1), release(2)] },
      riderSpec: { versionCode: 2 },
      relaySpec: { versionCode: 2 },
      driverSpec: { versionCode: 1 },
    });
    w.rider.requestRide(BA);
    w.hub.flush();
    expect(w.driverWarnings).toEqual([
      expect.objectContaining({ kind: 'UPDATE_REQUIRED', reason: 'OUTDATED' }),
    ]);
  });

  it("a DENY forged by a stranger is ignored; the real rider's DENY is honoured", () => {
    const w = setup();
    w.rider.requestRide(BA);
    w.hub.flush();
    const [id, pend] = [...w.driver.pendingOffers][0];
    const tag = pend.driverEph.pub.slice(0, 4);
    const tripId = pend.req.tripId;

    w.driver.handle(buildDeny(newIdentity(random), tripId, tag, REJECT.UNREGISTERED), 'A');
    expect(w.driver.pendingOffers.has(id)).toBe(true);
    expect(w.driverWarnings).toEqual([]);

    const riderKey = w.rider.myRequests.get(id).eph;
    w.driver.handle(buildDeny(riderKey, tripId, tag, REJECT.REVOKED), 'A');
    expect(w.driver.pendingOffers.has(id)).toBe(false);
    expect(w.driverWarnings).toEqual([
      expect.objectContaining({ kind: 'UNVERIFIED_APP', reason: 'REVOKED' }),
    ]);
  });

  it("reasons that are not the refused user's fault raise no warning", () => {
    expect(warningKind('UNREGISTERED')).toBe(WARNING.UNVERIFIED_APP);
    expect(warningKind('CERT_NOT_OFFICIAL')).toBe(WARNING.UNVERIFIED_APP);
    expect(warningKind('OUTDATED')).toBe(WARNING.UPDATE_REQUIRED);
    for (const r of ['SELF_BLOCKED', 'UNVERIFIABLE', 'ATTESTATION_UNSUPPORTED', 'nonsense']) {
      expect(warningKind(r)).toBe(WARNING.NONE);
    }
  });

  it('a neighbour that refuses our build at the hop level also triggers the warning', () => {
    const env = makeEnv();
    const hub = new MemoryHub({ fullMesh: false });
    const A = new MeshRouter({
      carrier: hub.join('A'),
      nowSec: env.nowSec,
      admission: env.admission(),
    });
    const F = new MeshRouter({
      carrier: hub.join('F'),
      nowSec: env.nowSec,
      admission: env.admission({ label: 'fork' }),
    });
    const fId = newIdentity(random);
    const fnode = new ViajecitoNode({
      ...kycFor(fId),
      identity: fId,
      carrier: F,
      random,
      nowSec: env.nowSec,
    });
    const warnings = [];
    fnode.onBuildWarning = (x) => warnings.push(x);
    hub.connect('A', 'F');
    hub.flush();
    expect(A.admitted.has('F')).toBe(false);
    expect(warnings).toEqual([
      expect.objectContaining({ kind: 'UNVERIFIED_APP', scope: 'neighbor' }),
    ]);
  });

  it('a blocked app cannot start, offer or accept anything', () => {
    const env = makeEnv();
    const hub = new MemoryHub();
    const nId = newIdentity(random);
    const n = new ViajecitoNode({
      ...kycFor(nId),
      identity: nId,
      carrier: hub.join('x'),
      random,
      nowSec: env.nowSec,
      admission: env.admission({ ingest: false }),
    });
    expect(() => n.requestRide(BA)).toThrow(/NO_REGISTRY/);
    expect(() => n.accept({}, {})).toThrow(/NO_REGISTRY/);
    expect(() => n.offer({}, CREDS)).toThrow(/NO_REGISTRY/);
    expect(() => new MeshRouter({ carrier: hub.join('y'), nowSec: env.nowSec })).toThrow(
      /requires build admission/,
    );
    expect(
      () => new ViajecitoNode({ identity: newIdentity(random), carrier: hub.join('z'), random }),
    ).toThrow(/requires build admission/);
    const kId = newIdentity(random);
    expect(
      () =>
        new ViajecitoNode({
          identity: kId,
          carrier: hub.join('k'),
          random,
          admission: env.admission(),
        }),
    ).toThrow(/requires a verified identity/);
  });
});

describe('fetching the registry from pinned hosts', () => {
  const ok = (bytes) => ({
    ok: true,
    arrayBuffer: async () =>
      bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength),
  });

  it('only talks to allow-listed https hosts', () => {
    expect(
      isAllowedSource('https://github.com/x/Viajecito/releases/latest/download/registry.bin'),
    ).toBe(true);
    expect(isAllowedSource('https://someone.github.io/Viajecito/registry.bin')).toBe(true);
    expect(isAllowedSource('http://github.com/x')).toBe(false);
    expect(isAllowedSource('https://evil.example/registry.bin')).toBe(false);
    expect(isAllowedSource('https://github.com.evil.example/x')).toBe(false);
    expect(isAllowedSource('not a url')).toBe(false);
  });

  it('verifies every mirror by signature, not by where it came from', async () => {
    const env = makeEnv();
    const g = guardFor(env, { ingest: false });
    const attacker = makeSigners(3);
    const forged = makeSnapshot({ signers: attacker, threshold: 2, now: env.clock.t, seq: 50 });
    const files = {
      'https://github.com/o/r/releases/latest/download/registry.bin': env.snap.bytes,
      'https://o.github.io/r/registry.bin': forged.bytes, // a hijacked mirror
      'https://evil.example/registry.bin': env.snap.bytes,
    };
    const res = await refreshRegistry({
      guard: g,
      urls: Object.keys(files),
      fetchFn: async (u) => ok(files[u]),
    });
    expect(res.map((r) => r.result)).toEqual(['accepted', 'rejected', 'rejected']);
    expect(res[1].reason).toBe('QUORUM');
    expect(res[2].reason).toBe('HOST_NOT_ALLOWED');
    expect(g.allowed()).toBe(true);
  });

  it('flags mirrors that disagree, survives outages and oversized answers', async () => {
    const env = makeEnv({ snapshot: { releases: [release(1), release(2)] } });
    const g = guardFor(env, { ingest: false });
    const a = snapN(env, { seq: 2, releases: [release(1), release(2)] });
    const b = snapN(env, { seq: 2, releases: [release(1)] });
    const urls = [
      'https://github.com/a',
      'https://x.github.io/b',
      'https://github.com/down',
      'https://github.com/huge',
    ];
    const files = { [urls[0]]: a.bytes, [urls[1]]: b.bytes, [urls[3]]: new Uint8Array(70_000) };
    const res = await refreshRegistry({
      guard: g,
      urls,
      fetchFn: async (u) => {
        if (!files[u]) throw new Error('down');
        return ok(files[u]);
      },
    });
    expect(res.map((r) => r.result)).toEqual(['accepted', 'conflict', 'unreachable', 'rejected']);
    expect(g.status().state).toBe(STATE.REGISTRY_CONFLICT);
  });
});

describe('chunked secure storage', () => {
  it('stores values larger than the keychain limit and never returns partial data', async () => {
    const mem = new Map();
    const base = { get: async (k) => mem.get(k) ?? null, set: async (k, v) => void mem.set(k, v) };
    const s = chunkedStore(base);
    const big = 'ab'.repeat(5000);
    await s.set('k', big);
    expect(await s.get('k')).toBe(big);
    expect([...mem.values()].every((v) => v.length <= 1500)).toBe(true);

    mem.delete('k.2'); // a lost chunk (e.g. app killed mid-write)
    expect(await s.get('k')).toBeNull();
    expect(await s.get('missing')).toBeNull();
  });
});
