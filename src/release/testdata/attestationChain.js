/** Test only: builds Android Key Attestation chains with a root of our own, to exercise every policy of the verifier. */
import { p256 } from '@noble/curves/nist.js';
import { sha256 } from '@noble/hashes/sha2.js';

const cat = (...p) => {
  const a = new Uint8Array(p.reduce((n, x) => n + x.length, 0));
  let o = 0;
  for (const x of p) {
    a.set(x, o);
    o += x.length;
  }
  return a;
};
const len = (n) => (n < 128 ? [n] : n < 256 ? [0x81, n] : [0x82, n >> 8, n & 255]);
const tlv = (tag, content) => cat(Uint8Array.from([tag, ...len(content.length)]), content);
const seq = (...p) => tlv(0x30, cat(...p));
const set = (...p) => tlv(0x31, cat(...p));
const octet = (b) => tlv(0x04, b);
const int = (n) => {
  const bytes = [];
  let x = n;
  do {
    bytes.unshift(x & 255);
    x = Math.floor(x / 256);
  } while (x > 0);
  if (bytes[0] & 0x80) bytes.unshift(0);
  return tlv(0x02, Uint8Array.from(bytes));
};
const enumerated = (n) => tlv(0x0a, Uint8Array.of(n));
const bool = (v) => tlv(0x01, Uint8Array.of(v ? 0xff : 0));
const utf8 = (s) => tlv(0x0c, new TextEncoder().encode(s));
const bitstr = (b) => tlv(0x03, cat(Uint8Array.of(0), b));
const utc = (sec) =>
  tlv(
    0x17,
    new TextEncoder().encode(
      `${new Date(sec * 1000).toISOString().slice(2, 19).replace(/[-:T]/g, '')}Z`,
    ),
  );
const oidEnc = (s) => {
  const p = s.split('.').map(Number);
  const out = [p[0] * 40 + p[1]];
  for (const n of p.slice(2)) {
    const chunk = [n & 127];
    for (let x = n >> 7; x > 0; x >>= 7) chunk.unshift((x & 127) | 128);
    out.push(...chunk);
  }
  return tlv(0x06, Uint8Array.from(out));
};
/** A context tagged EXPLICIT element, tag numbers above 30 use the long form. */
const ctx = (n, content) => {
  const head = n < 31 ? [0xa0 | n] : [0xbf, ...(n >= 128 ? [(n >> 7) | 128, n & 127] : [n])];
  return cat(Uint8Array.from(head), Uint8Array.from(len(content.length)), content);
};
const name = (cn) => seq(set(seq(oidEnc('2.5.4.3'), utf8(cn))));
const spkiOf = (pub) =>
  seq(seq(oidEnc('1.2.840.10045.2.1'), oidEnc('1.2.840.10045.3.1.7')), bitstr(pub));

function certificate({ subject, issuer, pub, signKey, notBefore, notAfter, ext }) {
  const tbs = seq(
    ctx(0, int(2)),
    int(1234),
    seq(oidEnc('1.2.840.10045.4.3.2')),
    name(issuer),
    seq(utc(notBefore), utc(notAfter)),
    name(subject),
    spkiOf(pub),
    ...(ext ? [ctx(3, seq(seq(oidEnc('1.3.6.1.4.1.11129.2.1.17'), octet(ext))))] : []),
  );
  const sig = p256.sign(sha256(tbs), signKey, { prehash: false, lowS: false, format: 'der' });
  return seq(tbs, seq(oidEnc('1.2.840.10045.4.3.2')), bitstr(sig));
}

const key = (seedByte) => {
  const priv = new Uint8Array(32).fill(seedByte);
  return { priv, pub: p256.getPublicKey(priv, false) };
};
export const ROOT_KEY = key(7);
export const rootSpkiSha256 = () =>
  [...sha256(spkiOf(ROOT_KEY.pub))].map((b) => b.toString(16).padStart(2, '0')).join('');

/** @returns {Uint8Array[]} leaf, intermediate, root (DER) */
export function buildChain({
  challenge,
  packageName = 'org.viajecito.app',
  versionCode = 7,
  signerDigest = sha256(new TextEncoder().encode('official signing certificate')),
  extraDigests = [],
  securityLevel = 1,
  locked = true,
  bootState = 0,
  origin = 0,
  now = 1_800_000_000,
  tamper = false,
  noExtension = false,
}) {
  const appId = seq(
    set(seq(octet(new TextEncoder().encode(packageName)), int(versionCode))),
    set(octet(signerDigest), ...extraDigests.map(octet)),
  );
  const rootOfTrust = seq(
    octet(new Uint8Array(32).fill(9)),
    bool(locked),
    enumerated(bootState),
    octet(new Uint8Array(32).fill(3)),
  );
  const software = seq(ctx(709, octet(appId)));
  const hardware = seq(ctx(1, set(int(2))), ctx(702, int(origin)), ctx(704, rootOfTrust));
  const kd = seq(
    int(4),
    enumerated(securityLevel),
    int(100),
    enumerated(securityLevel),
    octet(challenge),
    octet(new Uint8Array(0)),
    software,
    hardware,
  );
  const mid = key(8);
  const leafKey = key(9);
  const yr = 365 * 24 * 3600;
  const root = certificate({
    subject: 'Test Root',
    issuer: 'Test Root',
    pub: ROOT_KEY.pub,
    signKey: ROOT_KEY.priv,
    notBefore: now - 10 * yr,
    notAfter: now + 10 * yr,
  });
  const inter = certificate({
    subject: 'Test Intermediate',
    issuer: 'Test Root',
    pub: mid.pub,
    signKey: ROOT_KEY.priv,
    notBefore: now - 5 * yr,
    notAfter: now + 5 * yr,
  });
  const leaf = certificate({
    subject: 'Android Keystore Key',
    issuer: 'Test Intermediate',
    pub: leafKey.pub,
    signKey: mid.priv,
    notBefore: now - yr,
    notAfter: now + yr,
    ext: noExtension ? null : kd,
  });
  if (tamper) leaf[leaf.length - 20] ^= 1; // flips a bit inside the signature
  return [leaf, inter, root];
}
