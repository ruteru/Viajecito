const EARTH_RADIUS_M = 6_371_000;
const toRad = (d) => (d * Math.PI) / 180;
export function haversineMeters(a, b) {
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * EARTH_RADIUS_M * Math.asin(Math.sqrt(h));
}
/** Shortest distance from point p to the segment a-b (local equirectangular approximation; fine at city scale). */
export function distanceToSegmentMeters(p, a, b) {
  const lat0 = toRad((a.lat + b.lat) / 2);
  const x = (q) => toRad(q.lng) * Math.cos(lat0) * EARTH_RADIUS_M;
  const y = (q) => toRad(q.lat) * EARTH_RADIUS_M;
  const [px, py, ax, ay, bx, by] = [x(p), y(p), x(a), y(a), x(b), y(b)];
  const dx = bx - ax;
  const dy = by - ay;
  const len2 = dx * dx + dy * dy;
  const t = len2 === 0 ? 0 : Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / len2));
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
}
export function distanceToRouteMeters(p, route) {
  if (route.length === 0) return Infinity;
  if (route.length === 1) return haversineMeters(p, route[0]);
  let best = Infinity;
  for (let i = 0; i < route.length - 1; i++) {
    best = Math.min(best, distanceToSegmentMeters(p, route[i], route[i + 1]));
  }
  return best;
}
