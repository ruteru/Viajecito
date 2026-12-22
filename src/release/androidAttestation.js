/**
 * Verifies an Android Key Attestation: the phone's secure hardware signs a statement that a key was made inside it, for THIS challenge, by THIS
 * app (package and signing certificate), on a device whose bootloader is locked and whose system booted verified. That is the defence against a
 * modified app, a rooted phone, an emulator or a hooked camera that lies about the build it runs: none of them can obtain such a chain for our
 * challenge, and a chain from an honest phone is bound to the challenge and cannot be replayed.
 *
 * The chain must end in a Google attestation root that is PINNED here by key. Everything else is read from the leaf certificate's extension
 * (OID 1.3.6.1.4.1.11129.2.1.17). Revocation (Google publishes a list of compromised keys) is not checked: that needs the network.
 * Verification code only; the phone side that produces the chain is the native module in modules/viajecito-attestation.
 *
 * Evidence format: u8 count, then per certificate u16 length and its DER, leaf first.
 */
import { p256, p384 } from '@noble/curves/nist.js';
import { sha256, sha384, sha512 } from '@noble/hashes/sha2.js';
import { equalBytes, toHex } from '../p2p/bytes';
import { TAG, bigint, bits, bool, children, expect, int, oid, readTlv, time } from './der';

const OID = {
  rsa: '1.2.840.113549.1.1.1',
  ec: '1.2.840.10045.2.1',
  p256: '1.2.840.10045.3.1.7',
  p384: '1.3.132.0.34',
  sha256Rsa: '1.2.840.113549.1.1.11',
  sha384Rsa: '1.2.840.113549.1.1.12',
  sha512Rsa: '1.2.840.113549.1.1.13',
  ecdsa256: '1.2.840.10045.4.3.2',
  ecdsa384: '1.2.840.10045.4.3.3',
  ecdsa512: '1.2.840.10045.4.3.4',
  keyDescription: '1.3.6.1.4.1.11129.2.1.17',
};
const HASH = { sha256, sha384, sha512 };
const SIG = {
  [OID.sha256Rsa]: { kind: 'rsa', hash: 'sha256' },
  [OID.sha384Rsa]: { kind: 'rsa', hash: 'sha384' },
  [OID.sha512Rsa]: { kind: 'rsa', hash: 'sha512' },
  [OID.ecdsa256]: { kind: 'ec', hash: 'sha256' },
  [OID.ecdsa384]: { kind: 'ec', hash: 'sha384' },
  [OID.ecdsa512]: { kind: 'ec', hash: 'sha512' },
};
const DIGEST_INFO = {
  sha256: '3031300d060960864801650304020105000420',
  sha384: '3041300d060960864801650304020205000430',
  sha512: '3051300d060960864801650304020305000440',
};

/** Authorization list tags we read. */
const T = {
  purpose: 1,
  origin: 702,
  rootOfTrust: 704,
  osVersion: 705,
  osPatchLevel: 706,
  appId: 709,
};

// ---- certificates --------------------------------------------------------------------------------------------------------

export function parseCertificate(der) {
  const cert = expect(readTlv(der, 0), TAG.SEQUENCE);
  const [tbs, sigAlg, sigVal] = children(cert);
  expect(tbs, TAG.SEQUENCE);
  const f = children(tbs);
  let i = 0;
  if (f[0].cls === 2 && f[0].tag === 0) i++; // [0] version
  const serial = f[i++];
  const tbsSigAlg = f[i++];
  const issuer = f[i++];
  const validity = children(expect(f[i++], TAG.SEQUENCE));
  const subject = f[i++];
  const spki = expect(f[i++], TAG.SEQUENCE);
  let ext = null;
  for (; i < f.length; i++) if (f[i].cls === 2 && f[i].tag === 3) ext = children(f[i])[0];
  const extensions = {};
  if (ext)
    for (const e of children(ext)) {
      const parts = children(e);
      extensions[oid(parts[0])] = parts[parts.length - 1].value;
    }
  const alg = children(expect(sigAlg, TAG.SEQUENCE));
  const innerAlg = children(expect(tbsSigAlg, TAG.SEQUENCE));
  const sigOid = oid(alg[0]);
  if (sigOid !== oid(innerAlg[0])) throw new RangeError('certificate: signature algorithms differ');
  return {
    tbs: tbs.raw,
    sigOid,
    signature: bits(sigVal),
    issuer: issuer.raw,
    subject: subject.raw,
    spki: spki.raw,
    notBefore: time(validity[0]),
    notAfter: time(validity[1]),
    extensions,
    serial: toHex(serial.value),
  };
}

function publicKey(spkiRaw) {
  const [algId, key] = children(readTlv(spkiRaw, 0));
  const a = children(algId);
  const type = oid(a[0]);
  if (type === OID.ec) {
    const curve = oid(a[1]);
    if (curve !== OID.p256 && curve !== OID.p384) throw new RangeError('unsupported curve');
    return { type: 'ec', curve: curve === OID.p256 ? p256 : p384, point: bits(key) };
  }
  if (type === OID.rsa) {
    const [n, e] = children(readTlv(bits(key), 0));
    return {
      type: 'rsa',
      n: bigint(n),
      e: bigint(e),
      size: Math.ceil(bigint(n).toString(16).length / 2),
    };
  }
  throw new RangeError('unsupported key type');
}

const modPow = (b, e, m) => {
  let r = 1n;
  b %= m;
  while (e > 0n) {
    if (e & 1n) r = (r * b) % m;
    b = (b * b) % m;
    e >>= 1n;
  }
  return r;
};

/** Does `cert` carry a valid signature by the key in `issuerSpki`? */
export function signedBy(cert, issuerSpki) {
  const alg = SIG[cert.sigOid];
  if (!alg) return false;
  const key = publicKey(issuerSpki);
  const digest = HASH[alg.hash](cert.tbs);
  try {
    if (alg.kind === 'ec') {
      if (key.type !== 'ec') return false;
      return key.curve.verify(cert.signature, digest, key.point, {
        prehash: false,
        lowS: false,
        format: 'der',
      });
    }
    if (key.type !== 'rsa' || cert.signature.length !== key.size) return false;
    let s = 0n;
    for (const b of cert.signature) s = (s << 8n) | BigInt(b);
    if (s >= key.n) return false;
    const em = modPow(s, key.e, key.n)
      .toString(16)
      .padStart(key.size * 2, '0');
    const t = DIGEST_INFO[alg.hash] + toHex(digest);
    const pad = 'ff'.repeat(key.size - 3 - t.length / 2);
    return em === `0001${pad}00${t}`;
  } catch {
    return false;
  }
}

// ---- the attestation record -------------------------------------------------------------------------------------------------

function authList(seq) {
  const out = {};
  for (const item of children(seq)) if (item.cls === 2) out[item.tag] = children(item)[0] ?? null;
  return out;
}

/** The KeyDescription in the leaf's extension. */
export function parseKeyDescription(extValue) {
  const f = children(expect(readTlv(extValue, 0), TAG.SEQUENCE));
  const sw = authList(f[6]);
  const hw = authList(f[7]);
  const rot = hw[T.rootOfTrust] ? children(hw[T.rootOfTrust]) : null;
  let app = null;
  if (sw[T.appId] || hw[T.appId]) {
    const [pkgs, digests] = children(readTlv((sw[T.appId] ?? hw[T.appId]).value, 0));
    app = {
      packages: children(pkgs).map((p) => {
        const [name, version] = children(p);
        return { name: new TextDecoder().decode(name.value), version: Number(bigint(version)) };
      }),
      signatureDigests: children(digests).map((d) => d.value),
    };
  }
  return {
    attestationVersion: int(f[0]),
    attestationSecurityLevel: int(f[1]),
    keyMintSecurityLevel: int(f[3]),
    challenge: f[4].value,
    origin: hw[T.origin] ? int(hw[T.origin]) : null,
    purposes: hw[T.purpose] ? children(hw[T.purpose]).map(int) : [],
    rootOfTrust: rot && {
      verifiedBootKey: rot[0].value,
      deviceLocked: bool(rot[1]),
      verifiedBootState: int(rot[2]), // 0 verified, 1 self signed, 2 unverified, 3 failed
    },
    app,
  };
}

// ---- evidence encoding ------------------------------------------------------------------------------------------------------

export function encodeChain(ders) {
  const out = [Uint8Array.of(ders.length)];
  for (const d of ders) out.push(Uint8Array.of(d.length >> 8, d.length & 255), d);
  const all = new Uint8Array(out.reduce((n, p) => n + p.length, 0));
  let o = 0;
  for (const p of out) {
    all.set(p, o);
    o += p.length;
  }
  return all;
}
export function decodeChain(bytes) {
  const n = bytes[0];
  const out = [];
  let p = 1;
  for (let i = 0; i < n; i++) {
    const len = (bytes[p] << 8) | bytes[p + 1];
    p += 2;
    if (p + len > bytes.length) throw new RangeError('chain truncated');
    out.push(bytes.subarray(p, p + len));
    p += len;
  }
  if (p !== bytes.length) throw new RangeError('trailing bytes');
  return out;
}

// ---- the verifier -----------------------------------------------------------------------------------------------------------------

/**
 * @param {{packageName:string, rootSpkiSha256:string[], nowSec:()=>number, minSecurityLevel?:number}} o
 *   `rootSpkiSha256`: hex SHA-256 of the SubjectPublicKeyInfo of every root to accept (see googleRoots.js)
 * @returns an object with `verify({platform, evidence, challenge})` as Admission expects
 */
export function androidAttestationVerifier({
  packageName,
  rootSpkiSha256,
  nowSec,
  minSecurityLevel = 1,
}) {
  const roots = new Set(rootSpkiSha256);
  const fail = (reason) => ({ ok: false, reason });
  return {
    verify({ evidence, challenge }) {
      try {
        const ders = decodeChain(evidence);
        if (ders.length < 2 || ders.length > 6) return fail('CHAIN_LENGTH');
        const certs = ders.map(parseCertificate);
        const now = nowSec();
        const last = certs.length - 1;
        for (let i = 0; i < certs.length; i++) {
          if (i < last && (now < certs[i].notBefore || now > certs[i].notAfter))
            return fail('CERT_EXPIRED'); // the root is pinned by key, its dates do not matter
          if (i < last && !signedBy(certs[i], certs[i + 1].spki)) return fail('BAD_SIGNATURE');
        }
        if (
          !equalBytes(certs[last].issuer, certs[last].subject) ||
          !signedBy(certs[last], certs[last].spki)
        )
          return fail('NOT_A_ROOT');
        if (!roots.has(toHex(sha256(certs[last].spki)))) return fail('UNKNOWN_ROOT');

        const ext = certs[0].extensions[OID.keyDescription];
        if (!ext) return fail('NO_ATTESTATION');
        const kd = parseKeyDescription(ext);
        if (!equalBytes(kd.challenge, challenge)) return fail('WRONG_CHALLENGE');
        if (
          kd.attestationSecurityLevel < minSecurityLevel ||
          kd.keyMintSecurityLevel < minSecurityLevel
        )
          return fail('NOT_IN_HARDWARE');
        if (kd.origin !== 0) return fail('KEY_NOT_GENERATED_HERE');
        const rot = kd.rootOfTrust;
        if (!rot || !rot.deviceLocked || rot.verifiedBootState !== 0)
          return fail('BOOT_NOT_VERIFIED');
        if (!kd.app || kd.app.signatureDigests.length !== 1) return fail('APP_SIGNATURE');
        const pkg = kd.app.packages.find((p) => p.name === packageName);
        if (!pkg) return fail('WRONG_PACKAGE');
        return {
          ok: true,
          signingCertSha256: kd.app.signatureDigests[0],
          versionCode: pkg.version,
        };
      } catch (e) {
        return fail(`MALFORMED:${e.message}`);
      }
    },
  };
}
