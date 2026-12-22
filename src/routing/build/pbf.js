/**
 * A reader for OpenStreetMap .osm.pbf files (the format of the Geofabrik extracts). Build time only, in Node: it uses zlib and the file
 * system. The protobuf messages are decoded by hand (about 150 lines) instead of pulling in a library: only a handful of fields are needed.
 * Format: https://wiki.openstreetmap.org/wiki/PBF_Format
 */
import fs from 'fs';
import zlib from 'zlib';

class Buf {
  constructor(b, pos = 0, end = b.length) {
    this.b = b;
    this.pos = pos;
    this.end = end;
  }
  varint() {
    let r = 0;
    let mul = 1;
    for (;;) {
      const x = this.b[this.pos++];
      r += (x & 0x7f) * mul;
      if (x < 0x80) return r;
      mul *= 128;
    }
  }
  svarint() {
    const v = this.varint();
    return v % 2 === 1 ? -(v + 1) / 2 : v / 2;
  }
  bytes() {
    const n = this.varint();
    const s = this.pos;
    this.pos += n;
    return this.b.subarray(s, s + n);
  }
  /** Calls `fn(field, wireType, reader)` for each field; the callback must consume the value (or call skip). */
  each(fn) {
    while (this.pos < this.end) {
      const key = this.varint();
      const field = Math.floor(key / 8);
      const wire = key % 8;
      const before = this.pos;
      fn(field, wire, this);
      if (this.pos === before) this.skip(wire);
    }
  }
  skip(wire) {
    if (wire === 0) this.varint();
    else if (wire === 2) this.bytes();
    else if (wire === 1) this.pos += 8;
    else if (wire === 5) this.pos += 4;
    else throw new Error('bad wire type');
  }
  packed(kind) {
    const sub = this.bytes();
    const r = new Buf(sub);
    const out = [];
    while (r.pos < r.end) out.push(kind === 's' ? r.svarint() : r.varint());
    return out;
  }
}
const readBytes = (fd, n, at) => {
  const b = Buffer.allocUnsafe(n);
  let got = 0;
  while (got < n) {
    const r = fs.readSync(fd, b, got, n - got, at + got);
    if (r === 0) throw new Error('unexpected end of file');
    got += r;
  }
  return b;
};

function decodeBlock(raw, h) {
  const strings = [];
  const groups = [];
  let granularity = 100;
  let latOff = 0;
  let lonOff = 0;
  new Buf(raw).each((f, w, r) => {
    if (f === 1)
      new Buf(r.bytes()).each((f2, w2, r2) =>
        f2 === 1 ? strings.push(Buffer.from(r2.bytes()).toString('utf8')) : r2.skip(w2),
      );
    else if (f === 2) groups.push(r.bytes());
    else if (f === 17) granularity = r.varint();
    else if (f === 19) latOff = r.varint();
    else if (f === 20) lonOff = r.varint();
    else r.skip(w);
  });
  const micro = (v, off) => Math.round((off + granularity * v) / 1000); // nanodegrees to micro-degrees
  const tagsOf = (keys, vals) => {
    const t = {};
    for (let i = 0; i < keys.length; i++) t[strings[keys[i]]] = strings[vals[i]];
    return t;
  };
  for (const gb of groups) {
    new Buf(gb).each((f, w, r) => {
      if (f === 2) {
        // dense nodes
        let ids = [];
        let lats = [];
        let lons = [];
        let kv = [];
        new Buf(r.bytes()).each((f2, w2, r2) => {
          if (f2 === 1) ids = r2.packed('s');
          else if (f2 === 8) lats = r2.packed('s');
          else if (f2 === 9) lons = r2.packed('s');
          else if (f2 === 10) kv = r2.packed('u');
          else r2.skip(w2);
        });
        let id = 0;
        let la = 0;
        let lo = 0;
        let k = 0;
        for (let i = 0; i < ids.length; i++) {
          id += ids[i];
          la += lats[i];
          lo += lons[i];
          let tags = null;
          while (kv.length && kv[k] !== 0 && k < kv.length) {
            tags ??= {};
            tags[strings[kv[k]]] = strings[kv[k + 1]];
            k += 2;
          }
          if (kv.length) k++; // the 0 that ends this node's tags
          h.node?.(id, micro(la, latOff), micro(lo, lonOff), tags);
        }
      } else if (f === 1) {
        let id = 0;
        let la = 0;
        let lo = 0;
        let keys = [];
        let vals = [];
        new Buf(r.bytes()).each((f2, w2, r2) => {
          if (f2 === 1) id = r2.svarint();
          else if (f2 === 2) keys = r2.packed('u');
          else if (f2 === 3) vals = r2.packed('u');
          else if (f2 === 8) la = r2.svarint();
          else if (f2 === 9) lo = r2.svarint();
          else r2.skip(w2);
        });
        h.node?.(id, micro(la, latOff), micro(lo, lonOff), keys.length ? tagsOf(keys, vals) : null);
      } else if (f === 3 && h.way) {
        let id = 0;
        let keys = [];
        let vals = [];
        let refs = [];
        new Buf(r.bytes()).each((f2, w2, r2) => {
          if (f2 === 1) id = r2.varint();
          else if (f2 === 2) keys = r2.packed('u');
          else if (f2 === 3) vals = r2.packed('u');
          else if (f2 === 8) refs = r2.packed('s');
          else r2.skip(w2);
        });
        let acc = 0;
        h.way(
          id,
          refs.map((d) => (acc += d)),
          tagsOf(keys, vals),
        );
      } else if (f === 4 && h.relation) {
        let id = 0;
        let keys = [];
        let vals = [];
        let roles = [];
        let mem = [];
        let types = [];
        new Buf(r.bytes()).each((f2, w2, r2) => {
          if (f2 === 1) id = r2.varint();
          else if (f2 === 2) keys = r2.packed('u');
          else if (f2 === 3) vals = r2.packed('u');
          else if (f2 === 8) roles = r2.packed('u');
          else if (f2 === 9) mem = r2.packed('s');
          else if (f2 === 10) types = r2.packed('u');
          else r2.skip(w2);
        });
        let acc = 0;
        h.relation(
          id,
          tagsOf(keys, vals),
          mem.map((d, i) => ({
            type: ['node', 'way', 'relation'][types[i]],
            ref: (acc += d),
            role: strings[roles[i]],
          })),
        );
      } else r.skip(w);
    });
  }
}

/**
 * @param {string} file path of a .osm.pbf
 * @param {{node?:(id:number,lat:number,lng:number,tags:object|null)=>void, way?:(id:number,refs:number[],tags:object)=>void,
 *   relation?:(id:number,tags:object,members:{type:string,ref:number,role:string}[])=>void}} handlers lat and lng in micro-degrees
 */
export function readPbf(file, handlers) {
  const fd = fs.openSync(file, 'r');
  try {
    const size = fs.fstatSync(fd).size;
    let at = 0;
    while (at < size) {
      const hl = readBytes(fd, 4, at).readUInt32BE(0);
      at += 4;
      let type = '';
      let datasize = 0;
      new Buf(readBytes(fd, hl, at)).each((f, w, r) => {
        if (f === 1) type = Buffer.from(r.bytes()).toString();
        else if (f === 3) datasize = r.varint();
        else r.skip(w);
      });
      at += hl;
      const blob = readBytes(fd, datasize, at);
      at += datasize;
      if (type !== 'OSMData') continue;
      let raw = null;
      let zdata = null;
      new Buf(blob).each((f, w, r) => {
        if (f === 1) raw = r.bytes();
        else if (f === 3) zdata = r.bytes();
        else r.skip(w);
      });
      decodeBlock(zdata ? zlib.inflateSync(zdata) : raw, handlers);
    }
  } finally {
    fs.closeSync(fd);
  }
}
