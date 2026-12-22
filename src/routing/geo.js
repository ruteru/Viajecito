/** Small geometry helpers for the router. Coordinates are degrees, or micro-degrees (1e-6 degree, about 0.11 m) when stored in typed arrays. */
export const MICRO = 1e6;
const R = 6_371_000;
const rad = (d) => (d * Math.PI) / 180;
const deg = (r) => (r * 180) / Math.PI;

export const toMicro = (d) => Math.round(d * MICRO);

/** Equirectangular distance in metres: exact enough below a few tens of km and much cheaper than haversine in the search loop. */
export function approxMeters(lat1, lng1, lat2, lng2) {
  const x = rad(lng2 - lng1) * Math.cos(rad((lat1 + lat2) / 2));
  const y = rad(lat2 - lat1);
  return R * Math.hypot(x, y);
}

export function haversine(lat1, lng1, lat2, lng2) {
  const dLat = rad(lat2 - lat1);
  const dLng = rad(lng2 - lng1);
  const h =
    Math.sin(dLat / 2) ** 2 + Math.cos(rad(lat1)) * Math.cos(rad(lat2)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

/** Initial bearing from point 1 to point 2, degrees clockwise from north, 0..360. */
export function bearing(lat1, lng1, lat2, lng2) {
  const dLng = rad(lng2 - lng1);
  const y = Math.sin(dLng) * Math.cos(rad(lat2));
  const x =
    Math.cos(rad(lat1)) * Math.sin(rad(lat2)) -
    Math.sin(rad(lat1)) * Math.cos(rad(lat2)) * Math.cos(dLng);
  return (deg(Math.atan2(y, x)) + 360) % 360;
}

/** Signed difference of two bearings in (-180, 180]; positive is a turn to the right. */
export const turnDelta = (from, to) => {
  let d = ((((to - from) % 360) + 540) % 360) - 180;
  if (d === -180) d = 180;
  return d;
};

/**
 * Nearest point of segment a-b to p, in a local plane around p.
 * @returns {{t:number, dist:number, lat:number, lng:number}} t in [0,1] along the segment, dist in metres
 */
export function projectOnSegment(pLat, pLng, aLat, aLng, bLat, bLng) {
  const k = Math.cos(rad(pLat));
  const ax = (aLng - pLng) * k;
  const ay = aLat - pLat;
  const bx = (bLng - pLng) * k;
  const by = bLat - pLat;
  const dx = bx - ax;
  const dy = by - ay;
  const len2 = dx * dx + dy * dy;
  const t = len2 === 0 ? 0 : Math.max(0, Math.min(1, -(ax * dx + ay * dy) / len2));
  const qx = ax + t * dx;
  const qy = ay + t * dy;
  return {
    t,
    dist: rad(Math.hypot(qx, qy)) * R,
    lat: aLat + t * (bLat - aLat),
    lng: aLng + t * (bLng - aLng),
  };
}
