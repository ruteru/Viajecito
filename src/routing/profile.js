/**
 * How each vehicle uses a road: which OSM ways it may drive, which way, how fast, and what a turn costs. Everything the two vehicles
 * disagree on lives here. The numbers are starting calibrations for city driving in Argentina (they are average speeds, not legal
 * limits) and are meant to be corrected with real trips.
 */
export const MODE = { CAR: 1, MOTO: 2 }; // same numbers as VEHICLE in src/pricing

/** Road classes kept in the graph (anything else is not drivable). */
export const HIGHWAY = {
  motorway: 1,
  motorway_link: 2,
  trunk: 3,
  trunk_link: 4,
  primary: 5,
  primary_link: 6,
  secondary: 7,
  secondary_link: 8,
  tertiary: 9,
  tertiary_link: 10,
  unclassified: 11,
  residential: 12,
  living_street: 13,
  service: 14,
};
export const FLAG = {
  ONEWAY_FWD: 1,
  ONEWAY_REV: 2,
  NO_CAR: 4,
  NO_MOTO: 8,
  ROUNDABOUT: 16,
};
export const NODE_FLAG = { BLOCKED: 1, SIGNAL: 2 };

// average speeds by class, km/h, when the way carries no maxspeed
const BASE_KMH = {
  1: 85,
  2: 50,
  3: 65,
  4: 40,
  5: 42,
  6: 32,
  7: 36,
  8: 28,
  9: 30,
  10: 24,
  11: 27,
  12: 23,
  13: 10,
  14: 14,
};
const MOTO_FACTOR = 1.1; // a motorbike filters through traffic in the city; not on fast roads or living streets
export const SIGNAL_SECONDS = 6;

const NO = new Set([
  'no',
  'private',
  'customers',
  'delivery',
  'agricultural',
  'forestry',
  'emergency',
  'military',
]);
const YES = new Set(['yes', 'true', '1']);

/** The most specific access tag wins: vehicle-specific, then motor_vehicle, vehicle, access. */
function allowed(tags, specific) {
  for (const k of [specific, 'motor_vehicle', 'vehicle', 'access']) {
    const v = tags[k];
    if (v != null) return !NO.has(v);
  }
  return true;
}

export function parseMaxspeed(v) {
  if (v == null) return 0;
  const m = /^(\d{1,3})(?:\s*(km\/h|mph))?$/.exec(String(v).trim());
  if (!m) return 0;
  const n = Number(m[1]) * (m[2] === 'mph' ? 1.609 : 1);
  return n >= 5 && n <= 140 ? Math.round(n) : 0;
}

/**
 * @param {Object<string,string>} tags the tags of an OSM way
 * @returns {{cls:number, flags:number, maxspeed:number, name:string}|null} null when no vehicle can use the way
 */
export function classifyWay(tags) {
  const cls = HIGHWAY[tags.highway];
  if (!cls) return null;
  if (tags.area === 'yes') return null;
  if (
    cls === 14 &&
    ['parking_aisle', 'driveway', 'drive-through', 'emergency_access'].includes(tags.service)
  )
    return null;
  let flags = 0;
  const car = allowed(tags, 'motorcar');
  const moto = allowed(tags, 'motorcycle');
  if (!car) flags |= FLAG.NO_CAR;
  if (!moto) flags |= FLAG.NO_MOTO;
  if (!car && !moto) return null;
  const roundabout = tags.junction === 'roundabout' || tags.junction === 'circular';
  if (roundabout) flags |= FLAG.ROUNDABOUT;
  const ow = tags.oneway;
  if (YES.has(ow)) flags |= FLAG.ONEWAY_FWD;
  else if (ow === '-1' || ow === 'reverse') flags |= FLAG.ONEWAY_REV;
  else if (ow !== 'no' && (roundabout || cls === 1 || cls === 2)) flags |= FLAG.ONEWAY_FWD;
  return {
    cls,
    flags,
    maxspeed: parseMaxspeed(tags.maxspeed),
    name: tags.name ?? tags.ref ?? '',
  };
}

/** Barriers that stop a motor vehicle unless they carry an access tag allowing it. */
const BLOCKING = new Set([
  'gate',
  'bollard',
  'block',
  'lift_gate',
  'chain',
  'jersey_barrier',
  'cycle_barrier',
  'swing_gate',
  'sump_buster',
]);
export function classifyNode(tags) {
  let f = 0;
  if (tags.highway === 'traffic_signals') f |= NODE_FLAG.SIGNAL;
  if (
    BLOCKING.has(tags.barrier) &&
    !YES.has(tags.motor_vehicle) &&
    tags.motor_vehicle !== 'destination' &&
    tags.access !== 'yes'
  )
    f |= NODE_FLAG.BLOCKED;
  return f;
}

/** Travel speed on an edge in km/h for a vehicle. */
export function speedKmh(cls, maxspeed, mode) {
  let v = maxspeed ? Math.max(5, Math.min(maxspeed * 0.8, 110)) : BASE_KMH[cls];
  if (mode === MODE.MOTO && cls >= 5 && cls <= 12) v = Math.min(v * MOTO_FACTOR, maxspeed || 99);
  return v;
}
/** The fastest speed the vehicle can have anywhere, for the search heuristic (it must never be below the real one). */
export const topSpeedKmh = (mode) => (mode === MODE.MOTO ? 110 : 110);

/**
 * Seconds a turn adds. `delta` is the change of heading in degrees, positive to the right. Traffic drives on the right, so a left turn crosses
 * traffic and costs more; a U-turn is allowed but expensive.
 */
export function turnSeconds(delta) {
  const a = Math.abs(delta);
  if (a < 20) return 0;
  if (a < 45) return 1.5;
  if (a < 120) return delta > 0 ? 5 : 10;
  if (a < 165) return delta > 0 ? 8 : 14;
  return 45;
}
