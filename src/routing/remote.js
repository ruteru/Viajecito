/**
 * Routes from an OSRM compatible server over the phone's internet (the public servers run by the OpenStreetMap community, or any other the
 * community lists). The answer is turned into the same shape the on-phone router gives (points, steps, distance, duration), so the controller
 * and the screens do not care where a route came from.
 *
 * What the server learns: the two points of the route and the phone's IP address. That is the price of not keeping a road file on the phone,
 * and it is why the on-phone router (a downloaded pack, used as a cache) is preferred when it exists. See docs/ROUTING.md.
 * The public servers are for light use: a real deployment needs servers of its own, which is why this is a list, tried in order.
 */
import { approxMeters } from './geo';

export const ROUTE_SERVERS = [
  'https://routing.openstreetmap.de/routed-car/route/v1/driving',
  'https://router.project-osrm.org/route/v1/driving',
];

// OSRM manoeuvre types we turn into one of ours: depart, turn, continue, roundabout, arrive
const TURN_TYPES = new Set(['turn', 'end of road', 'fork', 'on ramp', 'off ramp', 'merge', 'ramp']);
const CONTINUE_TYPES = new Set(['new name', 'continue', 'notification']);

/** @returns the route in the router's shape, or null when the answer has no route */
export function fromOsrm(body) {
  const route = body?.code === 'Ok' ? body.routes?.[0] : null;
  if (!route?.geometry?.coordinates?.length) return null;
  const points = route.geometry.coordinates.map(([lng, lat]) => [lat, lng]);
  const cum = [0];
  for (let i = 1; i < points.length; i++)
    cum.push(
      cum[i - 1] + approxMeters(points[i - 1][0], points[i - 1][1], points[i][0], points[i][1]),
    );
  const steps = [];
  let startM = 0;
  for (const s of route.legs.flatMap((l) => l.steps ?? [])) {
    const m = s.maneuver ?? {};
    const at = [m.location?.[1], m.location?.[0]];
    if (m.type === 'exit roundabout' || m.type === 'exit rotary') {
      // the way out of a roundabout belongs to the step that announced it
      const last = steps[steps.length - 1];
      if (last) {
        last.distanceM += Math.round(s.distance);
        last.durationS += Math.round(s.duration);
        if (!last.name) last.name = s.name ?? '';
      }
      startM += s.distance;
      continue;
    }
    let type;
    if (m.type === 'depart' || m.type === 'arrive') type = m.type;
    else if (m.type === 'roundabout' || m.type === 'rotary' || m.type === 'roundabout turn')
      type = 'roundabout';
    else if (CONTINUE_TYPES.has(m.type) || (m.modifier === 'straight' && !TURN_TYPES.has(m.type)))
      type = 'continue';
    else if (TURN_TYPES.has(m.type)) type = m.modifier === 'straight' ? 'continue' : 'turn';
    else type = 'turn';
    steps.push({
      type,
      modifier: type === 'depart' || type === 'arrive' ? null : (m.modifier ?? 'straight'),
      name: s.name ?? '',
      ...(type === 'depart' ? { bearing: m.bearing_after ?? 0 } : {}),
      ...(type === 'roundabout' ? { exit: m.exit ?? 1 } : {}),
      startM: Math.round(startM),
      distanceM: Math.round(s.distance),
      durationS: Math.round(s.duration),
      at,
    });
    startM += s.distance;
  }
  if (!steps.length || steps[steps.length - 1].type !== 'arrive') return null;
  return {
    ok: true,
    distanceM: Math.round(route.distance),
    durationS: Math.round(route.duration),
    points,
    cum,
    steps,
    source: 'SERVER',
  };
}

/**
 * @param {{fetchFn:(url:string, init?:object)=>Promise<{ok:boolean, status:number, json:()=>Promise<any>}>, servers?:string[],
 *   from:{lat:number,lng:number}, to:{lat:number,lng:number}, timeoutMs?:number}} o
 * @returns {Promise<object>} a route, or {ok:false, error:'NO_ROUTE'|'UNREACHABLE'}
 */
export async function fetchRoute({ fetchFn, servers = ROUTE_SERVERS, from, to, timeoutMs = 8000 }) {
  const path = `${from.lng.toFixed(6)},${from.lat.toFixed(6)};${to.lng.toFixed(6)},${to.lat.toFixed(6)}?overview=full&geometries=geojson&steps=true`;
  let refused = false;
  for (const base of servers) {
    const ctl = typeof AbortController === 'function' ? new AbortController() : null;
    const timer = ctl ? setTimeout(() => ctl.abort(), timeoutMs) : null;
    try {
      const res = await fetchFn(`${base}/${path}`, ctl ? { signal: ctl.signal } : undefined);
      if (!res.ok) continue;
      const body = await res.json();
      if (body?.code === 'NoRoute' || body?.code === 'NoSegment') {
        refused = true; // the server answered: there is no road route (try nobody else)
        break;
      }
      const r = fromOsrm(body);
      if (r) return r;
    } catch {
      /* the next server */
    } finally {
      if (timer) clearTimeout(timer);
    }
  }
  return { ok: false, error: refused ? 'NO_ROUTE' : 'UNREACHABLE' };
}
