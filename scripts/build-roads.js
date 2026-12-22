#!/usr/bin/env node
/**
 * Builds a road pack (the file the app routes on) from an OpenStreetMap extract.
 *
 *   npm run build:roads -- --pbf argentina-latest.osm.pbf --bbox -34.75,-58.75,-34.45,-58.25 --region amba --out amba.roads
 *
 * bbox is south,west,north,east in degrees. Get extracts from https://download.geofabrik.de (Argentina is about 440 MB). The result's
 * SHA-256 is printed: that is the value to publish in the signed release registry so phones can check the file they load.
 * The data is (c) OpenStreetMap contributors, under the ODbL: the pack's header says so, and the app shows the attribution.
 */
const fs = require('fs');
const path = require('path');
const { graphFromPbf } = require('../src/routing/build/fromPbf');
const { encodePack, packHash } = require('../src/routing');

const arg = (k) => {
  const i = process.argv.indexOf(`--${k}`);
  return i > 0 ? process.argv[i + 1] : undefined;
};
const pbf = arg('pbf');
const bbox = (arg('bbox') ?? '').split(',').map(Number);
const out = arg('out');
if (!pbf || bbox.length !== 4 || bbox.some(Number.isNaN) || !out) {
  console.error('usage: build-roads.js --pbf FILE --bbox S,W,N,E --out FILE [--region NAME]');
  process.exit(2);
}
const t0 = Date.now();
const { graph, nodesRead, ways, restrictions: restrictionsInFile } = graphFromPbf(pbf, { bbox });
const bytes = encodePack(graph, {
  region: arg('region') ?? path.basename(out),
  bbox,
  source: path.basename(pbf),
  license: 'ODbL 1.0, (c) OpenStreetMap contributors',
  built: new Date().toISOString().slice(0, 10),
});
fs.writeFileSync(out, bytes);
console.log(
  JSON.stringify(
    {
      out,
      bytes: bytes.length,
      sha256: packHash(bytes),
      ...graph.stats,
      nodesInBox: nodesRead,
      waysInFile: ways,
      restrictionsInFile,
      seconds: Math.round((Date.now() - t0) / 1000),
    },
    null,
    2,
  ),
);
