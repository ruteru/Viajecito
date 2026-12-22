/**
 * OSM data to a compact road graph (build time, on a computer; the phone only reads the result).
 *
 * The graph is edge based: a vertex of the search is a directed edge, so turn costs and turn restrictions are exact. Roads are cut at
 * intersections; the shape between two intersections stays inside the edge as geometry. Everything is typed arrays so a region of a
 * few hundred thousand intersections stays in the tens of megabytes.
 */
import { MICRO, bearing, haversine, turnDelta } from '../geo';
import { NODE_FLAG, classifyNode, classifyWay } from '../profile';

const toByte = (deg) => Math.round(((deg % 360) / 360) * 256) & 255;

/**
 * @param {{
 *   coords:(id:number)=>({lat:number,lng:number}|null),   micro-degrees
 *   ways:{id:number,nodes:number[],tags:Object<string,string>}[],
 *   nodeTags?:Map<number,Object<string,string>>,          only nodes that carry tags
 *   restrictions?:{fromWay:number,viaNode:number,toWay:number,kind:string,except?:string}[],
 * }} osm
 */
export function buildGraph({ coords, ways, nodeTags = new Map(), restrictions = [] }) {
  // 1. keep the drivable ways, cut where a node has no coordinates (the region's border)
  const kept = [];
  const uses = new Map();
  const bump = (id, n = 1) => uses.set(id, (uses.get(id) ?? 0) + n);
  for (const w of ways) {
    const c = classifyWay(w.tags);
    if (!c) continue;
    let run = [];
    const flush = () => {
      if (run.length >= 2) {
        kept.push({ id: w.id, c, nodes: run });
        run.forEach((id, i) => bump(id, i === 0 || i === run.length - 1 ? 2 : 1));
      }
      run = [];
    };
    for (const id of w.nodes) {
      if (coords(id)) run.push(id);
      else flush();
    }
    flush();
  }

  // 2. intersections, plus nodes that matter on their own (a barrier, a traffic light)
  const special = new Map();
  for (const [id, tags] of nodeTags) {
    const f = classifyNode(tags);
    if (f && uses.has(id)) special.set(id, f);
  }
  const index = new Map();
  const nodeLat = [];
  const nodeLng = [];
  const nodeFlags = [];
  const nodeOf = (id) => {
    let i = index.get(id);
    if (i === undefined) {
      i = nodeLat.length;
      index.set(id, i);
      const c = coords(id);
      nodeLat.push(c.lat);
      nodeLng.push(c.lng);
      nodeFlags.push(special.get(id) ?? 0);
    }
    return i;
  };

  // 3. cut ways into edges
  const names = [''];
  const nameIds = new Map([['', 0]]);
  const nameId = (s) => {
    let i = nameIds.get(s);
    if (i === undefined) {
      i = names.length;
      names.push(s);
      nameIds.set(s, i);
    }
    return i;
  };
  const eFrom = [];
  const eTo = [];
  const eLen = [];
  const eCls = [];
  const eMax = [];
  const eFlags = [];
  const eName = [];
  const eBearOut = [];
  const eBearIn = [];
  const eWay = [];
  const geomStart = [0];
  const geomLat = [];
  const geomLng = [];
  const edgesOfWay = new Map();

  for (const w of kept) {
    let startIdx = 0;
    for (let i = 1; i < w.nodes.length; i++) {
      const id = w.nodes[i];
      const junction = (uses.get(id) ?? 0) >= 2 || special.has(id) || i === w.nodes.length - 1;
      if (!junction) continue;
      const pts = w.nodes.slice(startIdx, i + 1).map((n) => coords(n));
      let len = 0;
      for (let k = 1; k < pts.length; k++)
        len += haversine(
          pts[k - 1].lat / MICRO,
          pts[k - 1].lng / MICRO,
          pts[k].lat / MICRO,
          pts[k].lng / MICRO,
        );
      const from = nodeOf(w.nodes[startIdx]);
      const to = nodeOf(id);
      startIdx = i;
      if (len < 0.5 || (from === to && pts.length < 4)) continue; // a zero length edge or a loop that goes nowhere
      const e = eFrom.length;
      eFrom.push(from);
      eTo.push(to);
      eLen.push(len);
      eCls.push(w.c.cls);
      eMax.push(w.c.maxspeed);
      eFlags.push(w.c.flags);
      eName.push(nameId(w.c.name));
      eWay.push(w.id);
      for (let k = 1; k < pts.length - 1; k++) {
        geomLat.push(pts[k].lat);
        geomLng.push(pts[k].lng);
      }
      geomStart.push(geomLat.length);
      const p0 = pts[0];
      const p1 = pts[1];
      const pn = pts[pts.length - 1];
      const pm = pts[pts.length - 2];
      eBearOut.push(
        toByte(bearing(p0.lat / MICRO, p0.lng / MICRO, p1.lat / MICRO, p1.lng / MICRO)),
      );
      eBearIn.push(toByte(bearing(pm.lat / MICRO, pm.lng / MICRO, pn.lat / MICRO, pn.lng / MICRO)));
      if (!edgesOfWay.has(w.id)) edgesOfWay.set(w.id, []);
      edgesOfWay.get(w.id).push(e);
    }
  }
  const E = eFrom.length;
  const N = nodeLat.length;

  // 4. adjacency: directed edge d = 2e (from to) and 2e + 1 (to from), listed at their tail
  const deg = new Uint32Array(N + 1);
  for (let e = 0; e < E; e++) {
    deg[eFrom[e]]++;
    deg[eTo[e]]++;
  }
  const adjStart = new Uint32Array(N + 1);
  for (let i = 0; i < N; i++) adjStart[i + 1] = adjStart[i] + deg[i];
  const fill = adjStart.slice(0, N);
  const adj = new Uint32Array(adjStart[N]);
  for (let e = 0; e < E; e++) {
    adj[fill[eFrom[e]]++] = 2 * e;
    adj[fill[eTo[e]]++] = 2 * e + 1;
  }

  // 5. turn restrictions (via a node only): "no" forbids one turn, "only" forbids every other turn at that node
  const tail = (d) => ((d & 1) === 0 ? eFrom[d >> 1] : eTo[d >> 1]);
  const head = (d) => ((d & 1) === 0 ? eTo[d >> 1] : eFrom[d >> 1]);
  const banned = new Set();
  const bOut = (d) =>
    (d & 1) === 0 ? (eBearOut[d >> 1] * 360) / 256 : ((eBearIn[d >> 1] * 360) / 256 + 180) % 360;
  const bIn = (d) =>
    (d & 1) === 0 ? (eBearIn[d >> 1] * 360) / 256 : ((eBearOut[d >> 1] * 360) / 256 + 180) % 360;
  let usedRestrictions = 0;
  for (const r of restrictions) {
    const via = index.get(r.viaNode);
    const fromEdges = edgesOfWay.get(r.fromWay);
    const toEdges = edgesOfWay.get(r.toWay);
    if (via === undefined || !fromEdges || !toEdges) continue;
    const ins = [];
    for (const e of fromEdges) for (const d of [2 * e, 2 * e + 1]) if (head(d) === via) ins.push(d);
    const outs = [];
    for (const e of toEdges) for (const d of [2 * e, 2 * e + 1]) if (tail(d) === via) outs.push(d);
    if (!ins.length || !outs.length) continue;
    // a way that goes through the via node (instead of ending there) has two sides: the kind of turn picks the right ones
    const kindMatches = (f, t) => {
      const delta = turnDelta(bIn(f), bOut(t));
      const k = r.kind.replace(/^(no|only)_/, '');
      if (k === 'left_turn') return delta < -20 && delta > -165;
      if (k === 'right_turn') return delta > 20 && delta < 165;
      if (k === 'straight_on') return Math.abs(delta) < 30;
      if (k === 'u_turn') return Math.abs(delta) >= 165;
      return false;
    };
    let used = false;
    for (const f of ins) {
      if (r.kind.startsWith('no_')) {
        for (const t of outs)
          if (kindMatches(f, t)) {
            banned.add(f * (2 * E) + t);
            used = true;
          }
      } else if (r.kind.startsWith('only_')) {
        const target = outs.filter((t) => kindMatches(f, t));
        if (!target.length) continue;
        used = true;
        for (let k = adjStart[via]; k < adjStart[via + 1]; k++) {
          const t = adj[k];
          if (!target.includes(t) && t >> 1 !== f >> 1) banned.add(f * (2 * E) + t);
        }
      }
    }
    if (used) usedRestrictions++;
  }

  let s = Infinity;
  let w = Infinity;
  let n = -Infinity;
  let ee = -Infinity;
  for (let i = 0; i < N; i++) {
    s = Math.min(s, nodeLat[i]);
    n = Math.max(n, nodeLat[i]);
    w = Math.min(w, nodeLng[i]);
    ee = Math.max(ee, nodeLng[i]);
  }
  return {
    nodeLat: Int32Array.from(nodeLat),
    nodeLng: Int32Array.from(nodeLng),
    nodeFlags: Uint8Array.from(nodeFlags),
    edgeFrom: Uint32Array.from(eFrom),
    edgeTo: Uint32Array.from(eTo),
    edgeLen: Float32Array.from(eLen),
    edgeClass: Uint8Array.from(eCls),
    edgeMaxspeed: Uint8Array.from(eMax),
    edgeFlags: Uint16Array.from(eFlags),
    edgeName: Uint32Array.from(eName),
    edgeBearOut: Uint8Array.from(eBearOut),
    edgeBearIn: Uint8Array.from(eBearIn),
    geomStart: Uint32Array.from(geomStart),
    geomLat: Int32Array.from(geomLat),
    geomLng: Int32Array.from(geomLng),
    adjStart,
    adj,
    banned: Float64Array.from([...banned].sort((a, b) => a - b)),
    names,
    bbox: N ? [s, w, n, ee] : [0, 0, 0, 0],
    stats: {
      nodes: N,
      edges: E,
      restrictions: usedRestrictions,
      blocked: nodeFlags.filter((f) => f & NODE_FLAG.BLOCKED).length,
    },
  };
}
