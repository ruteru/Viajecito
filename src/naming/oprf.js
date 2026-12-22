/**
 * A threshold, verifiable oblivious pseudorandom function over ristretto255 (a prime order group): the building block that lets "the network"
 * compute something that no user can.
 *
 *   root = H( input , K * HashToGroup(input) )          K is a secret NOBODY holds whole
 *
 * K is split with Shamir secret sharing among n naming nodes; any t of them can answer, fewer learn nothing. A client BLINDS its input (the
 * nodes never see the CUIL), each node multiplies the blinded point by its share, the client combines t answers with Lagrange coefficients and
 * unblinds. The result is the same for the same CUIL on every device, nobody can compute it offline (so nobody can precompute a table of
 * CUIL to id, or check a guess against a published id), and each guess costs an online query that the nodes can ration.
 *
 * Each answer carries a Chaum-Pedersen proof that it used the share the node published, so a faulty or malicious node is caught.
 *
 * KEY GENERATION. `dealShares` is a TRUSTED DEALER, for tests and development only: whoever runs it knows K. A real network generates K with a
 * distributed key generation ceremony (no party ever sees K), like the release key ceremony in docs/RELEASES.md. Not implemented.
 */
import { ristretto255, ristretto255_hasher } from '@noble/curves/ed25519.js';
import { sha256 } from '@noble/hashes/sha2.js';
import { concat, utf8 } from '../p2p/bytes';

const Point = ristretto255.Point;
const Fn = Point.Fn;
const q = Fn.ORDER;
const DOM_INPUT = utf8('viajecito/oprf/input/v1');
const DOM_OUT = utf8('viajecito/oprf/output/v1');
const DOM_DLEQ = utf8('viajecito/oprf/dleq/v1');

const bytesToScalar = (b) => {
  let x = 0n;
  for (const v of b) x = (x << 8n) | BigInt(v);
  return x % q;
};
export const scalarToBytes = (x) => {
  const out = new Uint8Array(32);
  let v = x;
  for (let i = 31; i >= 0; i--) {
    out[i] = Number(v & 255n);
    v >>= 8n;
  }
  return out;
};
const randomScalar = (random) => {
  for (;;) {
    const s = bytesToScalar(random(64)); // 64 bytes reduced: the bias is negligible
    if (s !== 0n) return s;
  }
};
const hashToGroup = (input) =>
  ristretto255_hasher.hashToCurve(concat(DOM_INPUT, input), {
    DST: 'viajecito-oprf-ristretto255-v1',
  });
const hashScalar = (...parts) => bytesToScalar(sha256(concat(DOM_DLEQ, ...parts)));

// ---- shares -------------------------------------------------------------------------------------------------------------------------

/** Shamir: a random polynomial of degree t-1 with K as constant term; the share of node i (1..n) is the polynomial at i. TRUSTED DEALER: see above. */
export function dealShares(t, n, random) {
  if (!(t >= 1 && t <= n)) throw new RangeError('bad threshold');
  const coeff = Array.from({ length: t }, () => randomScalar(random));
  const shares = [];
  for (let i = 1; i <= n; i++) {
    let y = 0n;
    for (let j = t - 1; j >= 0; j--) y = Fn.add(Fn.mul(y, BigInt(i)), coeff[j]);
    shares.push({ index: i, secret: y, pub: Point.BASE.multiply(y) });
  }
  return { t, n, shares, masterPublic: Point.BASE.multiply(coeff[0]) };
}

/** The coefficients that recombine shares at `indices` into the value at 0. */
export function lagrange(indices) {
  return indices.map((i) => {
    let num = 1n;
    let den = 1n;
    for (const j of indices) {
      if (j === i) continue;
      num = Fn.mul(num, BigInt(j));
      den = Fn.mul(den, Fn.sub(BigInt(j), BigInt(i)));
    }
    return Fn.mul(num, Fn.inv(den));
  });
}

// ---- client side ------------------------------------------------------------------------------------------------------------------------

/** @returns {{blinded:Uint8Array, r:bigint}} the point to send to the nodes and the secret to unblind with */
export function blind(input, random) {
  const r = randomScalar(random);
  return { blinded: hashToGroup(input).multiply(r).toBytes(), r };
}

/** The node's answer: its share applied to the blinded point, with a proof that the same share is behind its published public share. */
export function evaluateShare(share, blindedBytes, random) {
  const B = Point.fromBytes(blindedBytes);
  const Y = B.multiply(share.secret);
  const w = randomScalar(random);
  const A1 = Point.BASE.multiply(w);
  const A2 = B.multiply(w);
  const c = hashScalar(
    Point.BASE.toBytes(),
    B.toBytes(),
    share.pub.toBytes(),
    Y.toBytes(),
    A1.toBytes(),
    A2.toBytes(),
  );
  const s = Fn.add(w, Fn.mul(c, share.secret));
  return {
    index: share.index,
    y: Y.toBytes(),
    proof: { c: scalarToBytes(c), s: scalarToBytes(s) },
  };
}

/** Did this node really apply the share whose public part is `pub`? */
export function verifyShare(pub, blindedBytes, answer) {
  try {
    const B = Point.fromBytes(blindedBytes);
    const Y = Point.fromBytes(answer.y);
    const c = bytesToScalar(answer.proof.c);
    const s = bytesToScalar(answer.proof.s);
    const A1 = Point.BASE.multiply(s).add(pub.multiply(Fn.neg(c)));
    const A2 = B.multiply(s).add(Y.multiply(Fn.neg(c)));
    return (
      hashScalar(
        Point.BASE.toBytes(),
        B.toBytes(),
        pub.toBytes(),
        Y.toBytes(),
        A1.toBytes(),
        A2.toBytes(),
      ) === c
    );
  } catch {
    return false;
  }
}

/**
 * Combine at least t verified answers and unblind. `publicShares` maps node index to its public share (published in the signed registry).
 * @returns {Uint8Array} 32 bytes: the same for the same input on every device
 */
export function finalize({ input, r, blinded, answers, publicShares, t }) {
  const good = answers.filter(
    (a) => publicShares.has(a.index) && verifyShare(publicShares.get(a.index), blinded, a),
  );
  const distinct = [...new Map(good.map((a) => [a.index, a])).values()];
  if (distinct.length < t) throw new Error('NOT_ENOUGH_VALID_ANSWERS');
  const use = distinct.slice(0, t);
  const lam = lagrange(use.map((a) => a.index));
  let Y = Point.ZERO;
  use.forEach((a, k) => {
    Y = Y.add(Point.fromBytes(a.y).multiply(lam[k]));
  });
  const Z = Y.multiply(Fn.inv(r));
  return sha256(concat(DOM_OUT, input, Z.toBytes()));
}

export const publicShareOf = (bytes) => Point.fromBytes(bytes);
export const publicShareBytes = (share) => share.pub.toBytes();
