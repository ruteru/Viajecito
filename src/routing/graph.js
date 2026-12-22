/**
 * Reading a road graph: directed edges, their geometry and bearings. A directed edge `d` is `2e` (from the edge's first node to its last) or
 * `2e + 1` (the other way). The same helpers serve the router, the instruction builder and the tests.
 */
import { MICRO } from './geo';

export const edgeOf = (d) => d >> 1;
export const tailOf = (g, d) => ((d & 1) === 0 ? g.edgeFrom[d >> 1] : g.edgeTo[d >> 1]);
export const headOf = (g, d) => ((d & 1) === 0 ? g.edgeTo[d >> 1] : g.edgeFrom[d >> 1]);
const fromByte = (b) => (b * 360) / 256;
/** Heading, degrees, when leaving the tail of the directed edge. */
export const bearingOut = (g, d) =>
  (d & 1) === 0 ? fromByte(g.edgeBearOut[d >> 1]) : (fromByte(g.edgeBearIn[d >> 1]) + 180) % 360;
/** Heading, degrees, when arriving at its head. */
export const bearingIn = (g, d) =>
  (d & 1) === 0 ? fromByte(g.edgeBearIn[d >> 1]) : (fromByte(g.edgeBearOut[d >> 1]) + 180) % 360;
export const nodePoint = (g, i) => [g.nodeLat[i] / MICRO, g.nodeLng[i] / MICRO];

/** All the points of an edge, in its forward direction, as [lat, lng] in degrees. */
export function edgePoints(g, e) {
  const out = [nodePoint(g, g.edgeFrom[e])];
  for (let k = g.geomStart[e]; k < g.geomStart[e + 1]; k++)
    out.push([g.geomLat[k] / MICRO, g.geomLng[k] / MICRO]);
  out.push(nodePoint(g, g.edgeTo[e]));
  return out;
}
export const directedPoints = (g, d) =>
  d & 1 ? edgePoints(g, d >> 1).reverse() : edgePoints(g, d >> 1);
export const nameOf = (g, d) => g.names[g.edgeName[d >> 1]];

/** Is the key `from -> to` (two directed edges) a forbidden turn? Needs the Set made by `banSet`. */
export const banSet = (g) => new Set(g.banned);
export const banKey = (g, from, to) => from * (2 * g.edgeFrom.length) + to;
