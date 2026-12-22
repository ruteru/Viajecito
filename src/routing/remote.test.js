/** @jest-environment node */
import { approxMeters } from './geo';
import { ROUTE_SERVERS, createRoutingService, fetchRoute, fromOsrm, Navigator } from './index';

const A = { lat: -34.6037, lng: -58.3816 };
const B = { lat: -34.6037, lng: -58.4305 }; // west along the same latitude
const C = { lat: -34.5875, lng: -58.4305 }; // then north
const d = (p, q) => approxMeters(p.lat, p.lng, q.lat, q.lng);
const ll = (p) => [p.lng, p.lat];

/** What an OSRM compatible server answers for A to C: depart west on Calle Sur, turn right (north) on Avenida Norte, arrive. */
export const osrmAnswer = () => ({
  code: 'Ok',
  routes: [
    {
      distance: d(A, B) + d(B, C),
      duration: 300,
      geometry: { type: 'LineString', coordinates: [ll(A), ll(B), ll(C)] },
      legs: [
        {
          steps: [
            {
              name: 'Calle Sur',
              distance: d(A, B),
              duration: 180,
              maneuver: { type: 'depart', modifier: 'left', bearing_after: 270, location: ll(A) },
            },
            {
              name: 'Avenida Norte',
              distance: d(B, C),
              duration: 120,
              maneuver: { type: 'turn', modifier: 'right', location: ll(B) },
            },
            {
              name: 'Avenida Norte',
              distance: 0,
              duration: 0,
              maneuver: { type: 'arrive', location: ll(C) },
            },
          ],
        },
      ],
    },
  ],
});
const ok = (body) => async () => ({ ok: true, status: 200, json: async () => body });

describe('routes from an OSRM compatible server', () => {
  it('turns the answer into the router shape, with manoeuvres, distance and time', () => {
    const r = fromOsrm(osrmAnswer());
    expect(r).toMatchObject({ ok: true, source: 'SERVER', durationS: 300 });
    expect(r.points[0][0]).toBeCloseTo(A.lat, 5);
    expect(r.points).toHaveLength(3);
    expect(r.cum[2]).toBeCloseTo(d(A, B) + d(B, C), 0);
    expect(r.steps.map((s) => s.type)).toEqual(['depart', 'turn', 'arrive']);
    expect(r.steps[0]).toMatchObject({ name: 'Calle Sur', bearing: 270, startM: 0 });
    expect(r.steps[1]).toMatchObject({ modifier: 'right', name: 'Avenida Norte' });
    expect(r.steps[1].startM).toBe(Math.round(d(A, B)));
    // the navigator works on it like on a route of the phone's own router
    const nav = new Navigator(r);
    const s = nav.update({ lat: A.lat, lng: A.lng });
    expect(s.status).toBe('ON_ROUTE');
    expect(s.next.type).toBe('turn');
    expect(s.distanceToNextM).toBeGreaterThan(3000);
  });

  it('knows roundabouts (the way out is part of the same step), new names and refuses answers with no route', () => {
    const body = osrmAnswer();
    body.routes[0].legs[0].steps.splice(
      1,
      0,
      {
        name: '',
        distance: 40,
        duration: 8,
        maneuver: { type: 'roundabout', modifier: 'right', exit: 2, location: ll(B) },
      },
      {
        name: 'Calle Este',
        distance: 100,
        duration: 12,
        maneuver: { type: 'exit roundabout', modifier: 'right', location: ll(B) },
      },
      {
        name: 'Calle Este',
        distance: 10,
        duration: 2,
        maneuver: { type: 'new name', modifier: 'straight', location: ll(B) },
      },
    );
    const r = fromOsrm(body);
    expect(r.steps.map((s) => s.type)).toEqual([
      'depart',
      'roundabout',
      'continue',
      'turn',
      'arrive',
    ]);
    expect(r.steps[1]).toMatchObject({ exit: 2, name: 'Calle Este', distanceM: 140 });
    expect(fromOsrm({ code: 'NoRoute' })).toBeNull();
    expect(fromOsrm({ code: 'Ok', routes: [] })).toBeNull();
    expect(
      fromOsrm({
        code: 'Ok',
        routes: [{ geometry: { coordinates: [[1, 2]] }, legs: [{ steps: [] }] }],
      }),
    ).toBeNull();
  });

  it('tries the next server when one fails, and says when there is none or no road route', async () => {
    const calls = [];
    const fetchFn = async (url) => {
      calls.push(url);
      if (url.startsWith(ROUTE_SERVERS[0])) throw new Error('offline');
      return { ok: true, json: async () => osrmAnswer() };
    };
    const r = await fetchRoute({ fetchFn, from: A, to: C });
    expect(r.ok).toBe(true);
    expect(calls).toHaveLength(2);
    expect(calls[0]).toContain(
      `${A.lng.toFixed(6)},${A.lat.toFixed(6)};${C.lng.toFixed(6)},${C.lat.toFixed(6)}`,
    ); // longitude first, as OSRM wants
    expect(
      await fetchRoute({
        fetchFn: async () => {
          throw new Error('x');
        },
        from: A,
        to: C,
      }),
    ).toEqual({ ok: false, error: 'UNREACHABLE' });
    expect(
      await fetchRoute({ fetchFn: async () => ({ ok: false, status: 429 }), from: A, to: C }),
    ).toEqual({ ok: false, error: 'UNREACHABLE' });
    expect(await fetchRoute({ fetchFn: ok({ code: 'NoRoute' }), from: A, to: C })).toEqual({
      ok: false,
      error: 'NO_ROUTE',
    });
  });
});

describe('the routing service with a server', () => {
  it('asks once per trip, keeps the answer, and only when the person allows online routes', async () => {
    let calls = 0;
    let allowed = true;
    const svc = createRoutingService({
      fetchFn: async () => (calls++, { ok: true, json: async () => osrmAnswer() }),
      online: () => allowed,
    });
    expect(svc.available(A.lat, A.lng)).toBe(true);
    expect(svc.routeNow({ from: A, to: C })).toBeNull(); // nothing yet
    const [a, b] = await Promise.all([svc.plan({ from: A, to: C }), svc.plan({ from: A, to: C })]); // two screens asking the same
    expect(a.ok && b.ok).toBe(true);
    expect(calls).toBe(1);
    expect(svc.routeNow({ from: A, to: C }).ok).toBe(true);
    await svc.plan({ from: A, to: C });
    expect(calls).toBe(1);
    allowed = false;
    expect(svc.available(A.lat, A.lng)).toBe(false);
    expect(await svc.plan({ from: C, to: A })).toEqual({ ok: false, error: 'NO_PACK' }); // not asked: the person turned it off
    expect(calls).toBe(1);
  });
});
