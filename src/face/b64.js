/** Fast base64 for large buffers (models, tensors) on an engine without a JIT: lookup tables and block conversions, no per character string appends. */
const CHARS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
const ENC = new Uint8Array(64);
const DEC = new Int16Array(128).fill(-1);
for (let i = 0; i < 64; i++) {
  ENC[i] = CHARS.charCodeAt(i);
  DEC[CHARS.charCodeAt(i)] = i;
}

export function bytesToB64(u8) {
  const n = u8.length;
  const outLen = Math.ceil(n / 3) * 4;
  const out = new Uint8Array(outLen);
  let o = 0;
  let i = 0;
  for (; i + 2 < n; i += 3) {
    const v = (u8[i] << 16) | (u8[i + 1] << 8) | u8[i + 2];
    out[o++] = ENC[(v >> 18) & 63];
    out[o++] = ENC[(v >> 12) & 63];
    out[o++] = ENC[(v >> 6) & 63];
    out[o++] = ENC[v & 63];
  }
  if (i < n) {
    const v = (u8[i] << 16) | ((i + 1 < n ? u8[i + 1] : 0) << 8);
    out[o++] = ENC[(v >> 18) & 63];
    out[o++] = ENC[(v >> 12) & 63];
    out[o++] = i + 1 < n ? ENC[(v >> 6) & 63] : 61;
    out[o++] = 61;
  }
  let s = '';
  for (let k = 0; k < outLen; k += 8192)
    s += String.fromCharCode.apply(null, out.subarray(k, Math.min(outLen, k + 8192)));
  return s;
}

export function b64ToBytes(str) {
  let len = str.length;
  while (len > 0 && str.charCodeAt(len - 1) === 61) len--;
  const out = new Uint8Array(Math.floor((len * 3) / 4));
  let o = 0;
  let acc = 0;
  let bits = 0;
  for (let i = 0; i < len; i++) {
    const c = str.charCodeAt(i);
    const v = c < 128 ? DEC[c] : -1;
    if (v < 0) continue;
    acc = (acc << 6) | v;
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      out[o++] = (acc >> bits) & 255;
    }
  }
  return out.subarray(0, o);
}

/** Float32 values from the bytes of a tensor the WebView sent (the buffer must start on a 4 byte boundary, which a fresh Uint8Array does). */
export function b64ToFloat32(str) {
  const b = b64ToBytes(str);
  const copy = new Uint8Array(b.length);
  copy.set(b);
  return new Float32Array(copy.buffer, 0, Math.floor(copy.length / 4));
}
