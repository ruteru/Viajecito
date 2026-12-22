/** A .osm.pbf extract of a bounding box to a road graph, in one pass and with typed arrays (a country file has millions of nodes). */
import { readPbf } from './pbf';
import { buildGraph } from './buildGraph';
import { classifyNode, classifyWay } from '../profile';

const WAY_TAGS = [
  'highway',
  'name',
  'ref',
  'oneway',
  'junction',
  'maxspeed',
  'access',
  'vehicle',
  'motor_vehicle',
  'motorcar',
  'motorcycle',
  'area',
  'service',
];
const NODE_TAGS = ['highway', 'barrier', 'access', 'motor_vehicle'];
const pick = (tags, keys) => {
  const o = {};
  for (const k of keys) if (tags[k] != null) o[k] = tags[k];
  return o;
};

/**
 * @param {string} file
 * @param {{bbox:[number,number,number,number]}} o  [south, west, north, east] in degrees
 */
export function graphFromPbf(file, { bbox }) {
  const [s, w, n, e] = bbox.map((x) => Math.round(x * 1e6));
  let cap = 1 << 20;
  let ids = new Float64Array(cap);
  let lats = new Int32Array(cap);
  let lngs = new Int32Array(cap);
  let count = 0;
  let sorted = true;
  const nodeTags = new Map();
  const ways = [];
  const restrictions = [];

  readPbf(file, {
    node(id, lat, lng, tags) {
      if (lat < s || lat > n || lng < w || lng > e) return;
      if (count === cap) {
        cap *= 2;
        const a = new Float64Array(cap);
        const b = new Int32Array(cap);
        const c = new Int32Array(cap);
        a.set(ids);
        b.set(lats);
        c.set(lngs);
        [ids, lats, lngs] = [a, b, c];
      }
      if (count && id < ids[count - 1]) sorted = false;
      ids[count] = id;
      lats[count] = lat;
      lngs[count] = lng;
      count++;
      if (tags && classifyNode(tags)) nodeTags.set(id, pick(tags, NODE_TAGS));
    },
    way(id, refs, tags) {
      if (!tags.highway || !classifyWay(tags)) return;
      ways.push({ id, nodes: refs, tags: pick(tags, WAY_TAGS) });
    },
    relation(id, tags, members) {
      if (tags.type !== 'restriction' || !tags.restriction) return;
      const from = members.find((m) => m.type === 'way' && m.role === 'from');
      const to = members.find((m) => m.type === 'way' && m.role === 'to');
      const via = members.find((m) => m.type === 'node' && m.role === 'via');
      if (!from || !to || !via) return; // via a way is not supported
      if (/motorcycle/.test(tags.except ?? '') && /motorcar/.test(tags.except ?? '')) return;
      restrictions.push({
        fromWay: from.ref,
        viaNode: via.ref,
        toWay: to.ref,
        kind: tags.restriction,
        except: tags.except,
      });
    },
  });

  if (!sorted) {
    const order = Array.from({ length: count }, (_, i) => i).sort((a, b) => ids[a] - ids[b]);
    ids = Float64Array.from(order, (i) => ids[i]);
    lats = Int32Array.from(order, (i) => lats[i]);
    lngs = Int32Array.from(order, (i) => lngs[i]);
  }
  const coords = (id) => {
    let lo = 0;
    let hi = count - 1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      if (ids[mid] < id) lo = mid + 1;
      else if (ids[mid] > id) hi = mid - 1;
      else return { lat: lats[mid], lng: lngs[mid] };
    }
    return null;
  };
  return {
    graph: buildGraph({ coords, ways, nodeTags, restrictions }),
    nodesRead: count,
    ways: ways.length,
    restrictions: restrictions.length,
  };
}
