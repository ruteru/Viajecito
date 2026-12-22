/**
 * Where is the ID card in a camera picture, whatever the angle and the background? Edges, then the outline of the strongest group of edges
 * that is shaped like a card (a rectangle of about 85.6 x 54 mm). No model, a few thousand operations on a small copy of the picture, so it
 * can run on every frame.
 *
 * It gives the four corners (to crop the background away and to know if the whole card is in view) and the angle of the card (to turn the
 * picture so the card is upright, `rotation`). It does NOT know which way is up: the long side is horizontal after the turn, and the face
 * on the card tells up from down (FaceStep tries both). A card that is not found is not an error: the caller falls back to looking at the
 * whole picture at the four right angles.
 */
import { resizeRgb } from './image';

export const CARD_ASPECT = 85.6 / 54;
const ASPECT_TOLERANCE = [1.3, 2.0]; // a card seen a little from the side is still about this
const MIN_AREA = 0.06; // of the picture
const MIN_COVERAGE = 0.3; // of the outline that has edges on it: a white card on a light table has little edge on its far sides
const MIN_RECTANGULARITY = 0.72; // outline area / rectangle area
const JOIN = 3; // edge pixels this close are one thing: the printing of a card and its border belong together

function hull(points) {
  const p = points.slice().sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const cross = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const lower = [];
  for (const q of p) {
    while (lower.length >= 2 && cross(lower[lower.length - 2], lower[lower.length - 1], q) <= 0)
      lower.pop();
    lower.push(q);
  }
  const upper = [];
  for (let i = p.length - 1; i >= 0; i--) {
    const q = p[i];
    while (upper.length >= 2 && cross(upper[upper.length - 2], upper[upper.length - 1], q) <= 0)
      upper.pop();
    upper.push(q);
  }
  return lower.slice(0, -1).concat(upper.slice(0, -1));
}

const polygonArea = (h) => {
  let a = 0;
  for (let i = 0; i < h.length; i++) {
    const j = (i + 1) % h.length;
    a += h[i][0] * h[j][1] - h[j][0] * h[i][1];
  }
  return Math.abs(a) / 2;
};

/** The smallest rectangle around a convex outline (rotating calipers, trying every side as the direction). */
function minRect(h) {
  let best = null;
  for (let i = 0; i < h.length; i++) {
    const j = (i + 1) % h.length;
    const dx = h[j][0] - h[i][0];
    const dy = h[j][1] - h[i][1];
    const len = Math.hypot(dx, dy);
    if (!len) continue;
    const ux = dx / len;
    const uy = dy / len;
    let u0 = Infinity;
    let u1 = -Infinity;
    let v0 = Infinity;
    let v1 = -Infinity;
    for (const p of h) {
      const u = p[0] * ux + p[1] * uy;
      const v = -p[0] * uy + p[1] * ux;
      if (u < u0) u0 = u;
      if (u > u1) u1 = u;
      if (v < v0) v0 = v;
      if (v > v1) v1 = v;
    }
    const area = (u1 - u0) * (v1 - v0);
    if (!best || area < best.area) best = { area, ux, uy, u0, u1, v0, v1 };
  }
  return best;
}

/**
 * @param {Uint8Array} rgb @param {number} w @param {number} h
 * @returns {null | {corners:number[][], center:number[], long:number, short:number, angle:number, rotation:number, aspect:number,
 *                   areaFraction:number, coverage:number, rectangularity:number, complete:boolean, score:number}}
 *   corners and sizes are in the coordinates of the given picture; `rotation` is the turn (radians, rotate.js) that puts the long side horizontal
 */
export function findCard(rgb, w, h, { maxSide = 200 } = {}) {
  const small = resizeRgb(rgb, w, h, maxSide);
  const gw = small.width;
  const gh = small.height;
  const k = w / gw;
  const n = gw * gh;
  // the strongest change of colour in any channel: a white card on a light table still shows its edge in at least one
  // a 3 x 3 average first: the grain of a table or of the camera is not an edge
  const gray = new Float32Array(n * 3);
  for (let y = 0; y < gh; y++)
    for (let x = 0; x < gw; x++)
      for (let c = 0; c < 3; c++) {
        let sum = 0;
        let cnt = 0;
        for (let dy = -1; dy <= 1; dy++)
          for (let dx = -1; dx <= 1; dx++) {
            const xx = x + dx;
            const yy = y + dy;
            if (xx < 0 || yy < 0 || xx >= gw || yy >= gh) continue;
            sum += small.data[(yy * gw + xx) * 3 + c];
            cnt++;
          }
        gray[(y * gw + x) * 3 + c] = sum / cnt;
      }
  const mag = new Float32Array(n);
  for (let y = 1; y < gh - 1; y++)
    for (let x = 1; x < gw - 1; x++) {
      let best = 0;
      for (let c = 0; c < 3; c++) {
        const g = (xx, yy) => gray[(yy * gw + xx) * 3 + c];
        const sx =
          g(x + 1, y - 1) +
          2 * g(x + 1, y) +
          g(x + 1, y + 1) -
          g(x - 1, y - 1) -
          2 * g(x - 1, y) -
          g(x - 1, y + 1);
        const sy =
          g(x - 1, y + 1) +
          2 * g(x, y + 1) +
          g(x + 1, y + 1) -
          g(x - 1, y - 1) -
          2 * g(x, y - 1) -
          g(x + 1, y - 1);
        best = Math.max(best, Math.hypot(sx, sy));
      }
      mag[y * gw + x] = best;
    }
  const sorted = Float32Array.from(mag).sort();
  const t = Math.max(18, sorted[Math.floor(0.86 * n)]);
  const edge = new Uint8Array(n);
  for (let i = 0; i < n; i++) edge[i] = mag[i] > t ? 1 : 0;
  // join edge pixels that are one pixel apart
  const dil = new Uint8Array(n);
  for (let y = JOIN; y < gh - JOIN; y++)
    for (let x = JOIN; x < gw - JOIN; x++) {
      if (!edge[y * gw + x]) continue;
      for (let dy = -JOIN; dy <= JOIN; dy++)
        for (let dx = -JOIN; dx <= JOIN; dx++) dil[(y + dy) * gw + x + dx] = 1;
    }
  const label = new Int32Array(n);
  const groups = [];
  const stack = new Int32Array(n);
  for (let s = 0; s < n; s++) {
    if (!dil[s] || label[s]) continue;
    const id = groups.length + 1;
    const pts = [];
    let top = 0;
    stack[top++] = s;
    label[s] = id;
    while (top) {
      const p = stack[--top];
      if (edge[p]) pts.push([p % gw, (p / gw) | 0]);
      const x = p % gw;

      for (const q of [p - 1, p + 1, p - gw, p + gw]) {
        if (q < 0 || q >= n || !dil[q] || label[q]) continue;
        if ((q === p - 1 && x === 0) || (q === p + 1 && x === gw - 1)) continue;
        label[q] = id;
        stack[top++] = q;
      }
    }
    if (pts.length >= 60) groups.push(pts);
  }
  const hasEdge = (x, y) => {
    for (let dy = -3; dy <= 3; dy++)
      for (let dx = -3; dx <= 3; dx++) {
        const xx = Math.round(x) + dx;
        const yy = Math.round(y) + dy;
        if (xx >= 0 && yy >= 0 && xx < gw && yy < gh && edge[yy * gw + xx]) return true;
      }
    return false;
  };
  let best = null;
  for (const pts of groups) {
    const hl = hull(pts);
    if (hl.length < 3) continue;
    const r = minRect(hl);
    if (!r) continue;
    const a = r.u1 - r.u0;
    const b = r.v1 - r.v0;
    if (!a || !b) continue;
    const long = Math.max(a, b);
    const short = Math.min(a, b);
    const aspect = long / short;
    const areaFraction = (a * b) / n;
    if (
      aspect < ASPECT_TOLERANCE[0] ||
      aspect > ASPECT_TOLERANCE[1] ||
      areaFraction < MIN_AREA ||
      areaFraction > 1.2
    )
      continue;
    const rectangularity = polygonArea(hl) / (a * b);
    if (rectangularity < MIN_RECTANGULARITY) continue;
    const at = (u, v) => [r.ux * u - r.uy * v, r.uy * u + r.ux * v];
    const c4 = [at(r.u0, r.v0), at(r.u1, r.v0), at(r.u1, r.v1), at(r.u0, r.v1)];
    let hits = 0;
    let total = 0;
    for (let i = 0; i < 4; i++) {
      const p = c4[i];
      const q = c4[(i + 1) % 4];
      for (let s = 0; s <= 24; s++) {
        total++;
        if (hasEdge(p[0] + ((q[0] - p[0]) * s) / 24, p[1] + ((q[1] - p[1]) * s) / 24)) hits++;
      }
    }
    const coverage = hits / total;
    if (coverage < MIN_COVERAGE) continue;
    const score = coverage * rectangularity * Math.min(1, areaFraction / 0.25);
    if (best && best.score >= score) continue;
    // the direction of the long side, as an angle in (-90, 90] degrees
    let angle = a >= b ? Math.atan2(r.uy, r.ux) : Math.atan2(r.ux, -r.uy);
    while (angle > Math.PI / 2) angle -= Math.PI;
    while (angle <= -Math.PI / 2) angle += Math.PI;
    best = { score, c4, long, short, aspect, areaFraction, coverage, rectangularity, angle };
  }
  if (!best) return null;
  const corners = best.c4.map((p) => [p[0] * k, p[1] * k]);
  const m = 0.012 * Math.max(w, h);
  const complete = corners.every((p) => p[0] >= m && p[1] >= m && p[0] <= w - m && p[1] <= h - m);
  return {
    corners,
    center: [corners.reduce((s, p) => s + p[0], 0) / 4, corners.reduce((s, p) => s + p[1], 0) / 4],
    long: best.long * k,
    short: best.short * k,
    angle: best.angle,
    rotation: -best.angle,
    aspect: best.aspect,
    areaFraction: best.areaFraction,
    coverage: best.coverage,
    rectangularity: best.rectangularity,
    complete,
    score: best.score,
  };
}
