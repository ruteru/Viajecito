/** @jest-environment node */
import fs from 'fs';
import os from 'os';
import path from 'path';
import zlib from 'zlib';
import { readPbf } from './build/pbf';
import { graphFromPbf } from './build/fromPbf';
import { MODE, Router } from './index';

// ---- a tiny protobuf and .osm.pbf writer, just enough to check the reader against the format's rules ------------------------
const varint = (n) => {
  const out = [];
  let v = n;
  while (v >= 128) {
    out.push((v % 128) | 128);
    v = Math.floor(v / 128);
  }
  out.push(v);
  return Buffer.from(out);
};
const zig = (n) => (n < 0 ? -2 * n - 1 : 2 * n);
const field = (num, wire, payload) => Buffer.concat([varint(num * 8 + wire), payload]);
const bytesField = (num, b) => field(num, 2, Buffer.concat([varint(b.length), b]));
const packed = (num, arr, signed) =>
  bytesField(num, Buffer.concat(arr.map((x) => varint(signed ? zig(x) : x))));
const delta = (arr) => arr.map((x, i) => x - (i ? arr[i - 1] : 0));

function block({ strings, groups }) {
  const st = Buffer.concat(strings.map((s) => bytesField(1, Buffer.from(s))));
  return Buffer.concat([
    bytesField(1, st),
    ...groups.map((g) => bytesField(2, g)),
    field(17, 0, varint(100)),
  ]);
}
function blob(type, raw) {
  const z = zlib.deflateSync(raw);
  const body = Buffer.concat([field(2, 0, varint(raw.length)), bytesField(3, z)]);
  const header = Buffer.concat([
    bytesField(1, Buffer.from(type)),
    field(3, 0, varint(body.length)),
  ]);
  const len = Buffer.alloc(4);
  len.writeUInt32BE(header.length);
  return Buffer.concat([len, header, body]);
}

/** Three nodes on a street (one with traffic lights), the street, and a restriction relation, with coordinates in nanodegrees / 100. */
function sample() {
  const strings = [
    '',
    'highway',
    'residential',
    'name',
    'Calle Prueba',
    'traffic_signals',
    'restriction',
    'no_left_turn',
    'type',
    'from',
    'to',
    'via',
  ];
  const lat = [-346_000_000, -346_000_000, -346_000_000].map((x) => x / 1); // 100 nanodegree units: -34.6 degrees
  const lng = [-584_000_000, -583_990_000, -583_980_000];
  const dense = Buffer.concat([
    packed(1, delta([101, 102, 103]), true),
    packed(8, delta(lat), true),
    packed(9, delta(lng), true),
    packed(10, [0, 1, 5, 0, 0], false), // node 102 has highway=traffic_signals; others none
  ]);
  const way = Buffer.concat([
    field(1, 0, varint(500)),
    packed(2, [1, 3], false),
    packed(3, [2, 4], false),
    packed(8, delta([101, 102, 103]), true),
  ]);
  const rel = Buffer.concat([
    field(1, 0, varint(900)),
    packed(2, [8, 6], false),
    packed(3, [6, 7], false),
    packed(8, [9, 11, 10], false),
    packed(9, delta([500, 102, 500]), true),
    packed(10, [1, 0, 1], false),
  ]);
  return Buffer.concat([
    blob('OSMHeader', Buffer.from('x')),
    blob(
      'OSMData',
      block({ strings, groups: [field(2, 2, Buffer.concat([varint(dense.length), dense]))] }),
    ),
    blob(
      'OSMData',
      block({ strings, groups: [field(3, 2, Buffer.concat([varint(way.length), way]))] }),
    ),
    blob(
      'OSMData',
      block({ strings, groups: [field(4, 2, Buffer.concat([varint(rel.length), rel]))] }),
    ),
  ]);
}

describe('the .osm.pbf reader', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'viajecito-pbf-'));
  const file = path.join(dir, 'x.osm.pbf');
  afterAll(() => fs.rmSync(dir, { recursive: true, force: true }));

  it('reads dense nodes with their tags, ways and relations, with coordinates in micro-degrees', () => {
    fs.writeFileSync(file, sample());
    const nodes = [];
    const ways = [];
    const rels = [];
    readPbf(file, {
      node: (id, lat, lng, tags) => nodes.push({ id, lat, lng, tags }),
      way: (id, refs, tags) => ways.push({ id, refs, tags }),
      relation: (id, tags, members) => rels.push({ id, tags, members }),
    });
    expect(nodes.map((n) => n.id)).toEqual([101, 102, 103]);
    expect(nodes[0]).toMatchObject({ lat: -34_600_000, lng: -58_400_000, tags: null });
    expect(nodes[1].tags).toEqual({ highway: 'traffic_signals' });
    expect(nodes[2].lng).toBe(-58_398_000);
    expect(ways).toEqual([
      { id: 500, refs: [101, 102, 103], tags: { highway: 'residential', name: 'Calle Prueba' } },
    ]);
    expect(rels[0].tags).toEqual({ type: 'restriction', restriction: 'no_left_turn' });
    expect(rels[0].members).toEqual([
      { type: 'way', ref: 500, role: 'from' },
      { type: 'node', ref: 102, role: 'via' },
      { type: 'way', ref: 500, role: 'to' },
    ]);
  });

  it('builds a graph for a bounding box, with the traffic light, and routes on it', () => {
    fs.writeFileSync(file, sample());
    const { graph, nodesRead } = graphFromPbf(file, { bbox: [-34.7, -58.5, -34.5, -58.3] });
    expect(nodesRead).toBe(3);
    expect(graph.stats.nodes).toBe(3); // the traffic light node is kept as an intersection
    expect(graph.stats.edges).toBe(2);
    const r = new Router(graph).route({
      from: { lat: -34.6, lng: -58.4 },
      to: { lat: -34.6, lng: -58.398 },
      mode: MODE.CAR,
    });
    expect(r.ok).toBe(true);
    expect(r.distanceM).toBeGreaterThan(170);
    expect(r.distanceM).toBeLessThan(190);
    // outside the box nothing is kept
    expect(graphFromPbf(file, { bbox: [10, 10, 11, 11] }).graph.stats.nodes).toBe(0);
  });

  // the real thing, locally only: VIAJECITO_OSM_PBF=path/to/argentina.osm.pbf npx jest src/routing/pbf
  const real = process.env.VIAJECITO_OSM_PBF;
  (real ? it : it.skip)('routes across central Buenos Aires on the real extract', () => {
    const { graph } = graphFromPbf(real, { bbox: [-34.66, -58.48, -34.55, -58.33] });
    const r = new Router(graph).route({
      from: { lat: -34.6037, lng: -58.3816 },
      to: { lat: -34.581, lng: -58.4208 },
      mode: MODE.CAR,
    });
    expect(r.ok).toBe(true);
    expect(r.distanceM).toBeGreaterThan(4500);
    expect(r.distanceM).toBeLessThan(7000);
  });
});
