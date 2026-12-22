/**
 * The road router: A* over directed edges, with a cost for every turn, traffic lights, blocked barriers, one ways, vehicle access and the
 * turn restrictions of OpenStreetMap. It runs on the phone, on a road pack loaded from a file: no server is asked for a route, so nobody
 * outside the two phones learns where a trip goes.
 *
 * Considered and not used (see docs/ROUTING.md): Valhalla, GraphHopper, BRouter, OSRM (engines in C++ or Java, or servers), and the
 * JavaScript libraries ngraph.path and contraction-hierarchy-js (generic graphs, no turn costs or restrictions, no road semantics).
 */
import { MICRO, approxMeters, projectOnSegment, turnDelta } from './geo';
import { FLAG, MODE, NODE_FLAG, SIGNAL_SECONDS, speedKmh, turnSeconds } from './profile';
import {
  banKey,
  banSet,
  bearingIn,
  bearingOut,
  directedPoints,
  edgePoints,
  headOf,
  tailOf,
} from './graph';
import { buildSteps } from './instructions';

const CELL = 5000; // micro-degrees, about 500 m: the snapping grid

class MinHeap {
  constructor() {
    this.k = new Float64Array(1024);
    this.v = new Int32Array(1024);
    this.n = 0;
  }
  clear() {
    this.n = 0;
  }
  push(key, val) {
    if (this.n === this.k.length) {
      const k = new Float64Array(this.n * 2);
      const v = new Int32Array(this.n * 2);
      k.set(this.k);
      v.set(this.v);
      this.k = k;
      this.v = v;
    }
    let i = this.n++;
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (this.k[p] <= key) break;
      this.k[i] = this.k[p];
      this.v[i] = this.v[p];
      i = p;
    }
    this.k[i] = key;
    this.v[i] = val;
  }
  pop() {
    const topK = this.k[0];
    const topV = this.v[0];
    const key = this.k[--this.n];
    const val = this.v[this.n];
    let i = 0;
    for (;;) {
      let c = 2 * i + 1;
      if (c >= this.n) break;
      if (c + 1 < this.n && this.k[c + 1] < this.k[c]) c++;
      if (this.k[c] >= key) break;
      this.k[i] = this.k[c];
      this.v[i] = this.v[c];
      i = c;
    }
    this.k[i] = key;
    this.v[i] = val;
    this.popped = topK;
    return topV;
  }
}

export class Router {
  /** @param g a road graph (decodePack or buildGraph) */
  constructor(g) {
    this.g = g;
    this.E = g.edgeFrom.length;
    this.bans = banSet(g);
    this.secs = {};
    this.vmax = {};
    this.grid = null;
    this.cost = new Float64Array(2 * this.E);
    this.prev = new Int32Array(2 * this.E);
    this.stamp = new Uint32Array(2 * this.E);
    this.run = 0;
    this.seen = new Uint32Array(this.E);
    this.seenRun = 0;
    this.heap = new MinHeap();
  }

  /** Does a bounding box of the region contain this point (so a route can be asked at all)? */
  covers(lat, lng) {
    const [s, w, n, e] = this.g.bbox;
    const la = lat * MICRO;
    const lo = lng * MICRO;
    return la >= s && la <= n && lo >= w && lo <= e;
  }

  _modeData(mode) {
    if (!this.secs[mode]) {
      const g = this.g;
      const secs = new Float32Array(this.E);
      let vmax = 1;
      for (let e = 0; e < this.E; e++) {
        const v = speedKmh(g.edgeClass[e], g.edgeMaxspeed[e], mode);
        if (v > vmax) vmax = v;
        secs[e] = g.edgeLen[e] / (v / 3.6);
      }
      this.secs[mode] = secs;
      this.vmax[mode] = vmax / 3.6;
    }
    return this.secs[mode];
  }

  /** Can this vehicle drive the directed edge? */
  usable(d, mode) {
    const f = this.g.edgeFlags[d >> 1];
    if (mode === MODE.CAR ? f & FLAG.NO_CAR : f & FLAG.NO_MOTO) return false;
    return (d & 1) === 0 ? !(f & FLAG.ONEWAY_REV) : !(f & FLAG.ONEWAY_FWD);
  }

  /**
   * How many ways out of the end of `d` the vehicle could take, other than going back and other than `except`. With `ringOnly` the exits that
   * leave a roundabout.
   */
  exitsAt(node, d, mode, leaving = false, except = -1) {
    const g = this.g;
    let n = 0;
    for (let k = g.adjStart[node]; k < g.adjStart[node + 1]; k++) {
      const s = g.adj[k];
      if (s === except || s >> 1 === d >> 1 || !this.usable(s, mode)) continue;
      if (this.bans.has(banKey(g, d, s))) continue;
      if (leaving && g.edgeFlags[s >> 1] & FLAG.ROUNDABOUT) continue;
      n++;
    }
    return n;
  }

  // ---- snapping ---------------------------------------------------------------------------------------------------------

  _buildGrid() {
    const g = this.g;
    const keyOf = (lat, lng) =>
      Math.floor((lat + 90e6) / CELL) * 90000 + Math.floor((lng + 180e6) / CELL);
    const cellsOf = (e, visit) => {
      const pts = edgePoints(g, e);
      const mine = new Set();
      for (let i = 1; i < pts.length; i++) {
        const [a, b] = [pts[i - 1], pts[i]];
        const y0 = Math.floor((Math.min(a[0], b[0]) * MICRO + 90e6) / CELL);
        const y1 = Math.floor((Math.max(a[0], b[0]) * MICRO + 90e6) / CELL);
        const x0 = Math.floor((Math.min(a[1], b[1]) * MICRO + 180e6) / CELL);
        const x1 = Math.floor((Math.max(a[1], b[1]) * MICRO + 180e6) / CELL);
        for (let y = y0; y <= y1; y++)
          for (let x = x0; x <= x1; x++) {
            const k = y * 90000 + x;
            if (!mine.has(k)) {
              mine.add(k);
              visit(k);
            }
          }
      }
    };
    const counts = new Map();
    for (let e = 0; e < this.E; e++) cellsOf(e, (k) => counts.set(k, (counts.get(k) ?? 0) + 1));
    const start = new Map();
    let total = 0;
    for (const [k, c] of counts) {
      start.set(k, total);
      total += c;
    }
    const items = new Int32Array(total);
    const pos = new Map(start);
    for (let e = 0; e < this.E; e++)
      cellsOf(e, (k) => {
        const p = pos.get(k);
        items[p] = e;
        pos.set(k, p + 1);
      });
    this.grid = { counts, start, items, keyOf };
  }

  /**
   * The nearest road the vehicle can use.
   * @returns {{edge:number, t:number, lat:number, lng:number, dist:number}|null} t is the fraction along the edge (0 at its first node)
   */
  snap(lat, lng, mode, maxM = 300) {
    if (!this.grid) this._buildGrid();
    const { counts, start, items, keyOf } = this.grid;
    const g = this.g;
    const cy = Math.floor((lat * MICRO + 90e6) / CELL);
    const cx = Math.floor((lng * MICRO + 180e6) / CELL);
    this.seenRun++;
    let best = null;
    for (let y = cy - 1; y <= cy + 1; y++)
      for (let x = cx - 1; x <= cx + 1; x++) {
        const k = y * 90000 + x;
        const c = counts.get(k);
        if (!c) continue;
        const s = start.get(k);
        for (let i = s; i < s + c; i++) {
          const e = items[i];
          if (this.seen[e] === this.seenRun) continue;
          this.seen[e] = this.seenRun;
          if (!this.usable(2 * e, mode) && !this.usable(2 * e + 1, mode)) continue;
          const pts = edgePoints(g, e);
          let acc = 0;
          let total = 0;
          let bestHere = null;
          for (let q = 1; q < pts.length; q++) {
            const segLen = approxMeters(pts[q - 1][0], pts[q - 1][1], pts[q][0], pts[q][1]);
            const pr = projectOnSegment(
              lat,
              lng,
              pts[q - 1][0],
              pts[q - 1][1],
              pts[q][0],
              pts[q][1],
            );
            if (!bestHere || pr.dist < bestHere.dist)
              bestHere = { ...pr, along: acc + pr.t * segLen };
            acc += segLen;
            total = acc;
          }
          if (bestHere && bestHere.dist <= maxM && (!best || bestHere.dist < best.dist))
            best = {
              edge: e,
              t: total > 0 ? bestHere.along / total : 0,
              lat: bestHere.lat,
              lng: bestHere.lng,
              dist: bestHere.dist,
            };
        }
      }
    return best;
  }

  // ---- routing ----------------------------------------------------------------------------------------------------------

  /**
   * @param {{from:{lat:number,lng:number}, to:{lat:number,lng:number}, mode?:number}} q
   * @returns {{ok:true, distanceM:number, durationS:number, points:number[][], steps:object[], snapped:object}
   *   |{ok:false, error:'NO_ROAD_NEAR_START'|'NO_ROAD_NEAR_END'|'NO_ROUTE'|'TOO_LARGE'}}
   */
  route({ from, to, mode = MODE.CAR }, { maxSnapM = 300, maxStates = 6_000_000 } = {}) {
    const g = this.g;
    const secs = this._modeData(mode);
    const vmax = this.vmax[mode];
    const a = this.snap(from.lat, from.lng, mode, maxSnapM);
    if (!a) return { ok: false, error: 'NO_ROAD_NEAR_START' };
    const b = this.snap(to.lat, to.lng, mode, maxSnapM);
    if (!b) return { ok: false, error: 'NO_ROAD_NEAR_END' };

    const along = (d, t) => ((d & 1) === 0 ? t : 1 - t); // position along the directed edge
    const heur = (node) =>
      approxMeters(g.nodeLat[node] / MICRO, g.nodeLng[node] / MICRO, b.lat, b.lng) / vmax;
    const goal = new Map();
    for (const d of [2 * b.edge, 2 * b.edge + 1])
      if (this.usable(d, mode)) goal.set(d, along(d, b.t));

    let best = Infinity;
    let bestGoal = -1;
    let bestPrev = -1;
    // both on the same edge and the destination ahead
    for (const d of [2 * a.edge, 2 * a.edge + 1]) {
      if (!this.usable(d, mode) || a.edge !== b.edge) continue;
      const delta = along(d, b.t) - along(d, a.t);
      if (delta >= 0 && secs[a.edge] * delta < best) {
        best = secs[a.edge] * delta;
        bestGoal = d;
        bestPrev = -2; // direct
      }
    }

    this.run++;
    const { cost, prev, stamp, heap } = this;
    heap.clear();
    for (const d of [2 * a.edge, 2 * a.edge + 1]) {
      if (!this.usable(d, mode)) continue;
      const c = secs[a.edge] * (1 - along(d, a.t));
      cost[d] = c;
      prev[d] = -1;
      stamp[d] = this.run;
      heap.push(c + heur(headOf(g, d)), d);
    }
    let states = 0;
    while (heap.n > 0) {
      const d = heap.pop();
      const f = heap.popped;
      if (f >= best) break;
      const u = headOf(g, d);
      if (f > cost[d] + heur(u) + 1e-6) continue; // an older, worse entry
      if (++states > maxStates) return { ok: false, error: 'TOO_LARGE' };
      if (g.nodeFlags[u] & NODE_FLAG.BLOCKED) continue;
      const through = cost[d] + (g.nodeFlags[u] & NODE_FLAG.SIGNAL ? SIGNAL_SECONDS : 0);
      const inBearing = bearingIn(g, d);
      for (let k = g.adjStart[u]; k < g.adjStart[u + 1]; k++) {
        const nd = g.adj[k];
        if (!this.usable(nd, mode)) continue;
        if (this.bans.has(banKey(g, d, nd))) continue;
        const sameEdge = nd >> 1 === d >> 1;
        if (sameEdge && g.adjStart[u + 1] - g.adjStart[u] > 1) continue; // a U-turn on the spot, only at a dead end
        const entering = through + turnSeconds(turnDelta(inBearing, bearingOut(g, nd)));
        const e2 = nd >> 1;
        const gf = goal.get(nd);
        if (gf !== undefined) {
          const total = entering + secs[e2] * gf;
          if (total < best) {
            best = total;
            bestGoal = nd;
            bestPrev = d;
          }
        }
        const ng = entering + secs[e2];
        if (stamp[nd] !== this.run || ng < cost[nd]) {
          cost[nd] = ng;
          prev[nd] = d;
          stamp[nd] = this.run;
          heap.push(ng + heur(headOf(g, nd)), nd);
        }
      }
    }
    if (bestGoal < 0) return { ok: false, error: 'NO_ROUTE' };

    // the directed edges, in order
    const path = [bestGoal];
    if (bestPrev !== -2) {
      for (let d = bestPrev; d !== -1; d = prev[d]) path.push(d);
      path.reverse();
    }
    return this._assemble({ path, a, b, mode, secs, durationS: best });
  }

  _assemble({ path, a, b, mode, secs, durationS }) {
    const g = this.g;
    const along = (d, t) => ((d & 1) === 0 ? t : 1 - t);
    let f0 = along(path[0], a.t);
    let f1 = along(path[path.length - 1], b.t);
    // a start or an end exactly at an intersection leaves a zero length piece of the neighbouring street: drop it
    if (path.length > 1 && (1 - f0) * g.edgeLen[path[0] >> 1] < 2) {
      path = path.slice(1);
      f0 = 0;
    }
    if (path.length > 1 && f1 * g.edgeLen[path[path.length - 1] >> 1] < 2) {
      path = path.slice(0, -1);
      f1 = 1;
    }
    const K = path.length;
    const points = [];
    const startPoint = [];
    const edgeSec = [];
    for (let i = 0; i < K; i++) {
      const d = path[i];
      const lo = i === 0 ? f0 : 0;
      const hi = i === K - 1 ? f1 : 1;
      const seg = slice(directedPoints(g, d), lo, hi);
      startPoint.push(i === 0 ? 0 : points.length - 1);
      for (let q = i === 0 ? 0 : 1; q < seg.length; q++) points.push(seg[q]);
      let sec = secs[d >> 1] * Math.max(0, hi - lo);
      if (i > 0) {
        const u = tailOf(g, d);
        sec += turnSeconds(turnDelta(bearingIn(g, path[i - 1]), bearingOut(g, d)));
        if (g.nodeFlags[u] & NODE_FLAG.SIGNAL) sec += SIGNAL_SECONDS;
      }
      edgeSec.push(sec);
    }
    startPoint.push(points.length - 1);
    const cum = [0];
    for (let i = 1; i < points.length; i++)
      cum.push(
        cum[i - 1] + approxMeters(points[i - 1][0], points[i - 1][1], points[i][0], points[i][1]),
      );
    const steps = buildSteps({ g, router: this, mode, path, points, cum, startPoint, edgeSec });
    return {
      ok: true,
      distanceM: Math.round(cum[cum.length - 1]),
      durationS: Math.round(durationS),
      points,
      cum,
      steps,
      snapped: {
        from: { lat: a.lat, lng: a.lng, dist: Math.round(a.dist) },
        to: { lat: b.lat, lng: b.lng, dist: Math.round(b.dist) },
      },
    };
  }
}

/** The part of a polyline between two fractions of its length, with interpolated end points. */
export function slice(pts, f0, f1) {
  if (f1 < f0) [f0, f1] = [f1, f0];
  const seg = [];
  let total = 0;
  for (let i = 1; i < pts.length; i++) {
    const l = approxMeters(pts[i - 1][0], pts[i - 1][1], pts[i][0], pts[i][1]);
    seg.push(l);
    total += l;
  }
  if (total === 0) return [pts[0], pts[pts.length - 1]];
  const at = (f) => {
    let target = f * total;
    for (let i = 0; i < seg.length; i++) {
      if (target <= seg[i] || i === seg.length - 1) {
        const t = seg[i] === 0 ? 0 : Math.min(1, target / seg[i]);
        return {
          i,
          p: [
            pts[i][0] + t * (pts[i + 1][0] - pts[i][0]),
            pts[i][1] + t * (pts[i + 1][1] - pts[i][1]),
          ],
        };
      }
      target -= seg[i];
    }
    return null;
  };
  const s = at(f0);
  const e = at(f1);
  const out = [s.p];
  for (let i = s.i + 1; i <= e.i; i++) out.push(pts[i]);
  out.push(e.p);
  return out;
}
