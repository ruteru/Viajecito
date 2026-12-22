/** Compact binary helpers. Everything on the wire is built with these: no JSON, no field names. */

const enc = new TextEncoder();
const dec = new TextDecoder('utf-8');

export const utf8 = (s) => enc.encode(s);

export function concat(...parts) {
  let n = 0;
  for (const p of parts) n += p.length;
  const out = new Uint8Array(n);
  let o = 0;
  for (const p of parts) {
    out.set(p, o);
    o += p.length;
  }
  return out;
}

export const toHex = (b) => Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');

export function fromHex(h) {
  if (h.length % 2 !== 0 || /[^0-9a-f]/i.test(h)) throw new RangeError('bad hex');
  const out = new Uint8Array(h.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(h.substr(i * 2, 2), 16);
  return out;
}

/** Constant-time equality. */
export function equalBytes(a, b) {
  if (a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a[i] ^ b[i];
  return d === 0;
}

export class Writer {
  constructor() {
    this.b = [];
  }
  u8(n) {
    this.b.push(n & 0xff);
    return this;
  }
  u16(n) {
    return this.u8(n >>> 8).u8(n);
  }
  u32(n) {
    return this.u8(n >>> 24)
      .u8(n >>> 16)
      .u8(n >>> 8)
      .u8(n);
  }
  i32(n) {
    return this.u32(n | 0);
  }
  /** Unsigned 64-bit from a safe JS integer (token amounts in micro-units fit comfortably). */
  u64(n) {
    if (!Number.isSafeInteger(n) || n < 0) throw new RangeError('u64 range');
    return this.u32(Math.floor(n / 2 ** 32)).u32(n % 2 ** 32);
  }
  /** LEB128, 1 byte for values < 128. */
  varint(n) {
    if (!Number.isSafeInteger(n) || n < 0 || n > 0xffffffff) throw new RangeError('varint range');
    while (n >= 0x80) {
      this.b.push((n % 0x80) | 0x80);
      n = Math.floor(n / 0x80);
    }
    this.b.push(n);
    return this;
  }
  raw(bytes) {
    for (const x of bytes) this.b.push(x);
    return this;
  }
  blob(bytes) {
    return this.varint(bytes.length).raw(bytes);
  }
  str(s) {
    return this.blob(utf8(s));
  }
  finish() {
    return Uint8Array.from(this.b);
  }
}

/** Throws RangeError on any malformed/truncated input; callers treat that as "reject". */
export class Reader {
  constructor(buf) {
    this.buf = buf;
    this.i = 0;
  }
  get remaining() {
    return this.buf.length - this.i;
  }
  u8() {
    if (this.i >= this.buf.length) throw new RangeError('truncated');
    return this.buf[this.i++];
  }
  u16() {
    return (this.u8() << 8) | this.u8();
  }
  u32() {
    return ((this.u8() << 24) | (this.u8() << 16) | (this.u8() << 8) | this.u8()) >>> 0;
  }
  i32() {
    return this.u32() | 0;
  }
  u64() {
    const hi = this.u32();
    const n = hi * 2 ** 32 + this.u32();
    if (!Number.isSafeInteger(n)) throw new RangeError('u64 range');
    return n;
  }
  varint() {
    let n = 0;
    let mul = 1;
    for (let k = 0; k < 5; k++) {
      const b = this.u8();
      n += (b & 0x7f) * mul;
      if (!(b & 0x80)) {
        if (n > 0xffffffff) throw new RangeError('varint range');
        return n;
      }
      mul *= 0x80;
    }
    throw new RangeError('varint too long');
  }
  raw(n) {
    if (n < 0 || this.remaining < n) throw new RangeError('truncated');
    const out = this.buf.slice(this.i, this.i + n);
    this.i += n;
    return out;
  }
  rest() {
    return this.raw(this.remaining);
  }
  blob(max = 8192) {
    const n = this.varint();
    if (n > max) throw new RangeError('blob too large');
    return this.raw(n);
  }
  str(max = 256) {
    const s = dec.decode(this.blob(max));
    // Not every JS runtime supports a fatal decoder: reject invalid UTF-8 (U+FFFD) ourselves.
    if (s.includes('\uFFFD')) throw new RangeError('invalid utf-8');
    return s;
  }
  /** Reject trailing garbage. */
  end() {
    if (this.remaining !== 0) throw new RangeError('trailing bytes');
  }
}
