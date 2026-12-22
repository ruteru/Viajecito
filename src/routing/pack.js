/**
 * The file a phone loads: one region's road graph. A small JSON header (names, counts, bounding box) and then each typed array, aligned
 * to 8 bytes. No compression (a phone has no zlib in JavaScript); the file is checked against a hash before it is used.
 */
import { hash } from '../p2p/crypto';
import { toHex } from '../p2p/bytes';

const MAGIC = 'VIAJECITO-ROADS1\n';
const ARRAYS = {
  nodeLat: Int32Array,
  nodeLng: Int32Array,
  nodeFlags: Uint8Array,
  edgeFrom: Uint32Array,
  edgeTo: Uint32Array,
  edgeLen: Float32Array,
  edgeClass: Uint8Array,
  edgeMaxspeed: Uint8Array,
  edgeFlags: Uint16Array,
  edgeName: Uint32Array,
  edgeBearOut: Uint8Array,
  edgeBearIn: Uint8Array,
  geomStart: Uint32Array,
  geomLat: Int32Array,
  geomLng: Int32Array,
  adjStart: Uint32Array,
  adj: Uint32Array,
  banned: Float64Array,
};
const pad8 = (n) => (8 - (n % 8)) % 8;

export function encodePack(g, meta = {}) {
  const header = {
    v: 1,
    names: g.names,
    bbox: g.bbox,
    meta,
    sections: Object.keys(ARRAYS).map((k) => ({ k, n: g[k].length })),
  };
  const head = new TextEncoder().encode(MAGIC + JSON.stringify(header));
  let size = 4 + head.length;
  size += pad8(size);
  for (const k of Object.keys(ARRAYS)) size += g[k].byteLength + pad8(g[k].byteLength);
  const out = new Uint8Array(size);
  new DataView(out.buffer).setUint32(0, head.length, true);
  out.set(head, 4);
  let at = 4 + head.length;
  at += pad8(at);
  for (const k of Object.keys(ARRAYS)) {
    out.set(new Uint8Array(g[k].buffer, g[k].byteOffset, g[k].byteLength), at);
    at += g[k].byteLength + pad8(g[k].byteLength);
  }
  return out;
}

export const packHash = (bytes) => toHex(hash(bytes));

/** @returns the graph, or throws 'BAD_PACK'. Pass `expectedHash` to refuse a file that is not the published one. */
export function decodePack(bytes, expectedHash = null) {
  if (expectedHash && packHash(bytes) !== expectedHash) throw new Error('PACK_HASH_MISMATCH');
  try {
    const hl = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getUint32(0, true);
    const text = new TextDecoder().decode(bytes.subarray(4, 4 + hl));
    if (!text.startsWith(MAGIC)) throw new Error('magic');
    const header = JSON.parse(text.slice(MAGIC.length));
    if (header.v !== 1) throw new Error('version');
    let at = 4 + hl;
    at += pad8(at);
    const g = { names: header.names, bbox: header.bbox, meta: header.meta ?? {} };
    for (const { k, n } of header.sections) {
      const T = ARRAYS[k];
      if (!T) throw new Error('section');
      const nbytes = n * T.BYTES_PER_ELEMENT;
      if (at + nbytes > bytes.byteLength) throw new Error('short');
      // copy: the source may not be aligned for this element size
      g[k] = new T(bytes.slice(at, at + nbytes).buffer);
      at += nbytes + pad8(nbytes);
    }
    const E = g.edgeFrom.length;
    if (g.adjStart.length !== g.nodeLat.length + 1 || g.geomStart.length !== E + 1)
      throw new Error('shape');
    return g;
  } catch (e) {
    if (e.message === 'PACK_HASH_MISMATCH') throw e;
    throw new Error('BAD_PACK');
  }
}
