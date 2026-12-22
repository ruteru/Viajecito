/** A small, strict ASN.1 DER reader: only what is needed to read X.509 certificates and Android key attestations. No BER, no indefinite lengths. */
export const CLASS = { UNIVERSAL: 0, APPLICATION: 1, CONTEXT: 2, PRIVATE: 3 };
export const TAG = {
  BOOLEAN: 1,
  INTEGER: 2,
  BIT_STRING: 3,
  OCTET_STRING: 4,
  OID: 6,
  ENUMERATED: 10,
  UTF8: 12,
  SEQUENCE: 16,
  SET: 17,
  UTC_TIME: 23,
  GENERALIZED_TIME: 24,
};

/**
 * Read one TLV at `off` inside `buf`. `value` is the content, `raw` the whole element (header included, as signed in a certificate).
 * @returns {{cls:number, constructed:boolean, tag:number, start:number, end:number, raw:Uint8Array, value:Uint8Array, buf:Uint8Array}}
 */
export function readTlv(buf, off = 0, limit = buf.length) {
  if (off >= limit) throw new RangeError('DER: truncated');
  let p = off;
  const first = buf[p++];
  const cls = first >> 6;
  const constructed = (first & 0x20) !== 0;
  let tag = first & 0x1f;
  if (tag === 0x1f) {
    tag = 0;
    for (let i = 0; ; i++) {
      if (p >= limit || i > 4) throw new RangeError('DER: bad tag');
      const b = buf[p++];
      tag = tag * 128 + (b & 0x7f);
      if (!(b & 0x80)) break;
    }
  }
  if (p >= limit) throw new RangeError('DER: truncated');
  let len = buf[p++];
  if (len & 0x80) {
    const n = len & 0x7f;
    if (n === 0 || n > 4) throw new RangeError('DER: bad length');
    len = 0;
    for (let i = 0; i < n; i++) {
      if (p >= limit) throw new RangeError('DER: truncated');
      len = len * 256 + buf[p++];
    }
  }
  const end = p + len;
  if (end > limit) throw new RangeError('DER: length beyond data');
  return {
    cls,
    constructed,
    tag,
    start: p,
    end,
    raw: buf.subarray(off, end),
    value: buf.subarray(p, end),
    buf,
  };
}

/** The TLVs inside a constructed element. */
export function children(tlv) {
  const out = [];
  let p = tlv.start;
  while (p < tlv.end) {
    const c = readTlv(tlv.buf, p, tlv.end);
    out.push(c);
    p = c.end;
  }
  return out;
}

export const expect = (tlv, tag, cls = CLASS.UNIVERSAL) => {
  if (!tlv || tlv.tag !== tag || tlv.cls !== cls) throw new RangeError(`DER: expected tag ${tag}`);
  return tlv;
};

export function oid(tlv) {
  expect(tlv, TAG.OID);
  const v = tlv.value;
  const parts = [Math.floor(v[0] / 40), v[0] % 40];
  let n = 0;
  for (let i = 1; i < v.length; i++) {
    n = n * 128 + (v[i] & 0x7f);
    if (!(v[i] & 0x80)) {
      parts.push(n);
      n = 0;
    }
  }
  return parts.join('.');
}

/** A non negative INTEGER as a BigInt. */
export function bigint(tlv) {
  expect(tlv, TAG.INTEGER);
  let x = 0n;
  for (const b of tlv.value) x = (x << 8n) | BigInt(b);
  return x;
}
export const int = (tlv) =>
  Number(bigint(tlv.tag === TAG.ENUMERATED ? { ...tlv, tag: TAG.INTEGER } : tlv));

export const bool = (tlv) => {
  expect(tlv, TAG.BOOLEAN);
  return tlv.value[0] !== 0;
};

/** A BIT STRING with no unused bits, as its bytes. */
export function bits(tlv) {
  expect(tlv, TAG.BIT_STRING);
  if (tlv.value[0] !== 0) throw new RangeError('DER: unused bits');
  return tlv.value.subarray(1);
}

/** UTCTime or GeneralizedTime as seconds since the epoch. */
export function time(tlv) {
  const s = new TextDecoder().decode(tlv.value);
  let m;
  if (tlv.tag === TAG.UTC_TIME && (m = /^(\d\d)(\d\d)(\d\d)(\d\d)(\d\d)(\d\d)?Z$/.exec(s))) {
    const yy = Number(m[1]);
    return Date.UTC(yy >= 50 ? 1900 + yy : 2000 + yy, m[2] - 1, m[3], m[4], m[5], m[6] ?? 0) / 1000;
  }
  if (tlv.tag === TAG.GENERALIZED_TIME && (m = /^(\d{4})(\d\d)(\d\d)(\d\d)(\d\d)(\d\d)Z$/.exec(s)))
    return Date.UTC(m[1], m[2] - 1, m[3], m[4], m[5], m[6]) / 1000;
  throw new RangeError('DER: bad time');
}
