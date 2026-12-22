/**
 * What the app uses to route: it finds the road pack that covers a place, loads it (from the phone, or downloads it once and checks it
 * against the hash pinned in the manifest) and answers routes from memory. The phone's file system and network are passed in, so tests
 * and the app use the same code.
 */
import { decodePack, packHash } from './pack';
import { Router } from './router';
import { MODE } from './profile';
import { ROUTE_SERVERS, fetchRoute } from './remote';

/**
 * @param {{manifest:{region:string, bbox:number[], sha256:string, bytes:number, urls:string[]}[],
 *   files:{read:(name:string)=>Promise<Uint8Array|null>, write:(name:string, bytes:Uint8Array)=>Promise<void>},
 *   fetchBytes:(url:string)=>Promise<Uint8Array>}} o
 * The manifest is part of the app (so it is covered by the signed release): a mirror in `urls` is never trusted, only the hash is.
 */
export function createRoutingService({
  manifest = [],
  files = null,
  fetchBytes = null,
  fetchFn = null,
  servers = ROUTE_SERVERS,
  online: onlineFn = () => true,
}) {
  let online = onlineFn;
  const routers = new Map(); // region -> Router
  const status = new Map(); // region -> 'LOADING' | 'READY' | 'DOWNLOADING' | 'FAILED'
  const cache = new Map(); // a question -> the answer from a server (kept for the session: the same trip is asked many times)
  const inflight = new Map();
  const inBox = (e, lat, lng) =>
    lat >= e.bbox[0] && lat <= e.bbox[2] && lng >= e.bbox[1] && lng <= e.bbox[3];
  const entryFor = (lat, lng) => manifest.find((e) => inBox(e, lat, lng)) ?? null;
  const keyOf = (from, to) =>
    `${from.lat.toFixed(5)},${from.lng.toFixed(5)}>${to.lat.toFixed(5)},${to.lng.toFixed(5)}`;

  const local = ({ from, to, vehicle }) => {
    const e = entryFor(from.lat, from.lng);
    const r = e && routers.get(e.region);
    if (!r) return null;
    if (!inBox(e, to.lat, to.lng)) return null; // leaves the pack: a server (or the straight line) answers
    const out = r.route({ from, to, mode: vehicle });
    return out.ok ? { ...out, source: 'PACK' } : out;
  };

  return {
    /** The app tells the service how to ask the person's setting (it changes while the app runs). */
    setOnline(fn) {
      online = fn;
    },
    /** The routers that are loaded, for a screen that wants to say "map of X ready". */
    regions: () => [...routers.keys()],
    status: (lat, lng) => {
      const e = entryFor(lat, lng);
      return e ? (status.get(e.region) ?? 'IDLE') : 'NO_PACK';
    },
    /**
     * Keeps a road pack of the area on the phone as a CACHE, with no screen and no question: the first time the app is opened somewhere
     * with a pack in the manifest it is fetched in the background (checked against the pinned hash), and from then on routes are answered
     * on the phone, without telling any server. Never throws. @returns {Promise<'READY'|'NO_PACK'|'FAILED'>}
     */
    async ensure(lat, lng) {
      const e = entryFor(lat, lng);
      if (!e || !files || !fetchBytes) return 'NO_PACK';
      if (routers.has(e.region)) return 'READY';
      const name = `${e.region}-${e.sha256.slice(0, 12)}.roads`;
      try {
        status.set(e.region, 'LOADING');
        let bytes = await files.read(name);
        if (bytes && packHash(bytes) !== e.sha256) bytes = null; // a damaged or replaced file is the same as none
        if (!bytes) {
          status.set(e.region, 'DOWNLOADING');
          for (const url of e.urls ?? []) {
            try {
              const got = await fetchBytes(url);
              if (got.length === e.bytes && packHash(got) === e.sha256) {
                bytes = got;
                break;
              }
            } catch {
              /* try the next mirror */
            }
          }
          if (!bytes) throw new Error('NO_VALID_COPY');
          await files.write(name, bytes);
        }
        routers.set(e.region, new Router(decodePack(bytes, e.sha256)));
        status.set(e.region, 'READY');
        return 'READY';
      } catch {
        status.set(e.region, 'FAILED');
        return 'FAILED';
      }
    },
    /** True when a pack is loaded for this place (routes are then answered at once, from memory). */
    ready(lat, lng) {
      const e = entryFor(lat, lng);
      return !!e && routers.has(e.region);
    },
    /** Can a route be asked for at all (a pack, or a server and the person's consent)? */
    available(lat, lng) {
      return this.ready(lat, lng) || (!!fetchFn && online());
    },
    /**
     * An answer that needs no waiting: from the pack on the phone or from what a server already said. null when there is none (yet).
     * @param {{from:{lat:number,lng:number}, to:{lat:number,lng:number}, vehicle?:number}} q
     */
    routeNow({ from, to, vehicle = MODE.CAR }) {
      const l = local({ from, to, vehicle });
      if (l?.ok) return l;
      return cache.get(keyOf(from, to)) ?? null;
    },
    /** Is a server being asked this right now? */
    pending({ from, to }) {
      return inflight.has(keyOf(from, to));
    },
    /**
     * The route, from the pack if there is one, else from a server over the phone's internet (once per question: the answer is kept).
     * @returns {Promise<object>} a route, or {ok:false, error}
     */
    async plan({ from, to, vehicle = MODE.CAR }) {
      const now = this.routeNow({ from, to, vehicle });
      if (now) return now;
      if (!fetchFn || !online()) return { ok: false, error: 'NO_PACK' };
      const key = keyOf(from, to);
      if (!inflight.has(key)) {
        const p = fetchRoute({ fetchFn, servers, from, to })
          .then((r) => {
            if (r.ok) {
              if (cache.size > 40) cache.clear();
              cache.set(key, r);
            }
            return r;
          })
          .finally(() => inflight.delete(key));
        inflight.set(key, p);
      }
      return inflight.get(key);
    },
    /** Only the answer of the pack on the phone (no server). */
    route(q) {
      const l = local({ ...q, vehicle: q.vehicle ?? MODE.CAR });
      return (
        l ?? { ok: false, error: entryFor(q.from.lat, q.from.lng) ? 'OUT_OF_REGION' : 'NO_PACK' }
      );
    },
  };
}
