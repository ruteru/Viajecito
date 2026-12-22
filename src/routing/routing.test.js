/** @jest-environment node */
import { buildGraph } from './build/buildGraph';
import {
  MICRO,
  MODE,
  Navigator,
  Router,
  decodePack,
  encodePack,
  packHash,
  classifyWay,
  modifierOf,
  turnDelta,
} from './index';

// ---- a synthetic city: 6 x 6 intersections, 100 m apart ----------------------------------------------------------------------
const LAT0 = -34_600_000;
const LNG0 = -58_400_000;
const DLAT = 900; // 100 m
const DLNG = 1093; // 100 m at this latitude
const id = (r, c) => r * 100 + c + 1;
const at = (r, c) => ({ lat: (LAT0 - r * DLAT) / MICRO, lng: (LNG0 + c * DLNG) / MICRO });

function city({
  rowTags = {},
  colTags = {},
  extraWays = [],
  nodeTags = new Map(),
  restrictions = [],
  splitRow2 = true,
} = {}) {
  const coords = new Map();
  for (let r = 0; r < 6; r++)
    for (let c = 0; c < 6; c++)
      coords.set(id(r, c), { lat: LAT0 - r * DLAT, lng: LNG0 + c * DLNG });
  const ways = [];
  for (let r = 0; r < 6; r++) {
    const tags = { highway: 'residential', name: `Calle ${r}`, ...(rowTags[r] ?? {}) };
    if (r === 2 && splitRow2) {
      ways.push({ id: 1020, nodes: [0, 1, 2, 3].map((c) => id(r, c)), tags });
      ways.push({ id: 1021, nodes: [3, 4, 5].map((c) => id(r, c)), tags });
    } else ways.push({ id: 1000 + r, nodes: [0, 1, 2, 3, 4, 5].map((c) => id(r, c)), tags });
  }
  for (let c = 0; c < 6; c++)
    ways.push({
      id: 2000 + c,
      nodes: [0, 1, 2, 3, 4, 5].map((r) => id(r, c)),
      tags: { highway: 'residential', name: `Avenida ${c}`, ...(colTags[c] ?? {}) },
    });
  for (const w of extraWays) {
    for (const n of w.nodes) if (w.coordsFor?.[n]) coords.set(n, w.coordsFor[n]);
    ways.push(w);
  }
  return buildGraph({ coords: (i) => coords.get(i) ?? null, ways, nodeTags, restrictions });
}
const run = (g, from, to, mode = MODE.CAR) => new Router(g).route({ from, to, mode });
const mid = (r, c, dr = 0, dc = 0) => at(r + dr, c + dc);

describe('the road graph', () => {
  it('cuts the roads at the intersections and counts what it keeps', () => {
    const g = city();
    expect(g.stats.nodes).toBe(36);
    expect(g.stats.edges).toBe(6 * 5 + 6 * 5); // 60 blocks (row 2 is two ways, split at an intersection that exists anyway)
    expect(g.edgeFrom.length).toBe(g.stats.edges);
  });

  it('reads access, one ways and roundabouts from the tags', () => {
    expect(classifyWay({ highway: 'footway' })).toBeNull();
    expect(classifyWay({ highway: 'residential', access: 'private' })).toBeNull();
    expect(
      classifyWay({ highway: 'residential', access: 'private', motor_vehicle: 'yes' }),
    ).not.toBeNull();
    expect(classifyWay({ highway: 'service', service: 'parking_aisle' })).toBeNull();
    expect(
      classifyWay({ highway: 'residential', motor_vehicle: 'no', motorcycle: 'yes' }).flags & 4,
    ).toBe(4); // no car
    expect(classifyWay({ highway: 'motorway' }).flags & 1).toBe(1); // a motorway is one way
    expect(classifyWay({ highway: 'residential', junction: 'roundabout' }).flags & 17).toBe(17);
    expect(classifyWay({ highway: 'residential', oneway: '-1' }).flags & 2).toBe(2);
    expect(classifyWay({ highway: 'residential', maxspeed: '40 km/h' }).maxspeed).toBe(40);
    expect(classifyWay({ highway: 'residential', maxspeed: 'signals' }).maxspeed).toBe(0);
  });
});

describe('finding a route', () => {
  it('goes straight along a street, from the middle of a block, and counts the distance', () => {
    const g = city();
    const r = run(g, mid(0, 0, 0, 0.5), mid(0, 4, 0, 0.5));
    expect(r.ok).toBe(true);
    expect(r.distanceM).toBeGreaterThan(395);
    expect(r.distanceM).toBeLessThan(405);
    expect(r.durationS).toBeGreaterThan(0);
    expect(r.points[0][0]).toBeCloseTo(at(0, 0).lat, 4);
    expect(r.steps[0]).toMatchObject({ type: 'depart', name: 'Calle 0' });
    expect(r.steps[r.steps.length - 1].type).toBe('arrive');
  });

  it('takes the shortest way around a corner and says where to turn', () => {
    const g = city();
    const r = run(g, at(0, 0), at(3, 3));
    expect(r.ok).toBe(true);
    expect(r.distanceM).toBeGreaterThan(595);
    expect(r.distanceM).toBeLessThan(610);
    const turns = r.steps.filter((s) => s.type === 'turn');
    expect(turns).toHaveLength(1);
    expect(['right', 'left']).toContain(turns[0].modifier);
    // step distances add up to the route
    expect(r.steps.reduce((n, s) => n + s.distanceM, 0)).toBeGreaterThan(r.distanceM - 3);
  });

  it('turns left or right according to the heading', () => {
    const g = city();
    // heading east along Calle 0 and then south: that is a right turn (south of east)
    const south = run(g, at(0, 0), at(0, 3));
    const east = run(g, at(0, 0), at(3, 0));
    expect(east.steps[0].bearing).toBeGreaterThan(170);
    expect(east.steps[0].bearing).toBeLessThan(190);
    expect(south.steps[0].bearing).toBeGreaterThan(80);
    expect(south.steps[0].bearing).toBeLessThan(100);
    const turn = run(g, at(0, 0), at(3, 3)).steps.find((s) => s.type === 'turn');
    expect(turn.name).toMatch(/^(Calle 0|Avenida 0|Calle 3|Avenida 3)$/);
    expect(modifierOf(turnDelta(90, 180))).toBe('right');
    expect(modifierOf(turnDelta(90, 0))).toBe('left');
    expect(modifierOf(turnDelta(90, 100))).toBe('straight');
    expect(modifierOf(turnDelta(90, 270))).toBe('uturn');
  });

  it('respects one way streets (it goes around)', () => {
    const open = city();
    const oneWay = city({ colTags: { 2: { oneway: 'yes' } } }); // Avenida 2 runs north to south
    const down = run(oneWay, at(0, 2), at(5, 2));
    expect(down.distanceM).toBeLessThan(505);
    const up = run(oneWay, at(5, 2), at(0, 2)); // against it: around the block
    expect(up.ok).toBe(true);
    expect(up.distanceM).toBeGreaterThan(run(open, at(5, 2), at(0, 2)).distanceM + 150);
  });

  it('respects a forbidden turn, and only_ restrictions', () => {
    // Avenida 2 runs south only, so the quick way from (2,2) to (1,3) is east and then north (a left turn at (2,3))
    const base = { colTags: { 2: { oneway: 'yes' } } };
    const direct = run(city(base), at(2, 2), at(1, 3));
    expect(direct.distanceM).toBeLessThan(210);
    const noLeft = city({
      ...base,
      restrictions: [{ fromWay: 1020, viaNode: id(2, 3), toWay: 2003, kind: 'no_left_turn' }],
    });
    expect(run(noLeft, at(2, 2), at(1, 3)).distanceM).toBeGreaterThan(direct.distanceM + 100);
    // the same turn the other way round is still allowed (the restriction is for the way in)
    expect(run(noLeft, at(1, 3), at(2, 2)).ok).toBe(true);
    const onlyStraight = city({
      ...base,
      restrictions: [{ fromWay: 1020, viaNode: id(2, 3), toWay: 1021, kind: 'only_straight_on' }],
    });
    expect(run(onlyStraight, at(2, 2), at(1, 3)).distanceM).toBeGreaterThan(direct.distanceM + 100);
    expect(onlyStraight.stats.restrictions).toBe(1);
    expect(noLeft.stats.restrictions).toBe(1);
  });

  it('does not go through a closed barrier, and avoids it when there is another way', () => {
    const tags = new Map([[id(0, 2), { barrier: 'bollard' }]]);
    const g = city({ nodeTags: tags });
    expect(g.stats.blocked).toBe(1);
    const r = run(g, at(0, 0), at(0, 4));
    expect(r.ok).toBe(true);
    expect(r.distanceM).toBeGreaterThan(550); // around the block
  });

  it('keeps cars off a way closed to them but lets a motorbike use it, and the motorbike is faster in the city', () => {
    const g = city({ rowTags: { 0: { motor_vehicle: 'no', motorcycle: 'yes' } } });
    const car = run(g, at(0, 0), at(0, 5), MODE.CAR);
    const moto = run(g, at(0, 0), at(0, 5), MODE.MOTO);
    expect(car.distanceM).toBeGreaterThan(moto.distanceM + 150);
    const open = city();
    expect(run(open, at(0, 0), at(5, 5), MODE.MOTO).durationS).toBeLessThan(
      run(open, at(0, 0), at(5, 5), MODE.CAR).durationS,
    );
  });

  it('prefers a faster road when it is not much longer, and counts the lights', () => {
    const slow = run(city(), at(0, 0), at(5, 5)).durationS;
    const fast = run(
      city({ rowTags: { 0: { highway: 'primary', maxspeed: '60' } } }),
      at(0, 0),
      at(5, 5),
    ).durationS;
    expect(fast).toBeLessThan(slow);
    const lights = new Map([[id(0, 2), { highway: 'traffic_signals' }]]);
    expect(run(city({ nodeTags: lights }), at(0, 0), at(0, 4)).durationS).toBeGreaterThan(
      run(city(), at(0, 0), at(0, 4)).durationS + 4,
    );
  });

  it('says plainly when there is no road near, no way to get there, or the region is wrong', () => {
    const g = city();
    const island = city({
      extraWays: [
        {
          id: 9000,
          nodes: [9001, 9002],
          tags: { highway: 'residential', name: 'Isla' },
          coordsFor: {
            9001: { lat: LAT0 + 20000, lng: LNG0 },
            9002: { lat: LAT0 + 20900, lng: LNG0 },
          },
        },
      ],
    });
    expect(run(g, { lat: -33, lng: -58 }, at(0, 0))).toEqual({
      ok: false,
      error: 'NO_ROAD_NEAR_START',
    });
    expect(run(g, at(0, 0), { lat: -33, lng: -58 })).toEqual({
      ok: false,
      error: 'NO_ROAD_NEAR_END',
    });
    expect(run(island, at(0, 0), { lat: (LAT0 + 20450) / MICRO, lng: LNG0 / MICRO })).toEqual({
      ok: false,
      error: 'NO_ROUTE',
    });
    expect(new Router(g).covers(at(2, 2).lat, at(2, 2).lng)).toBe(true);
    expect(new Router(g).covers(-30, -58)).toBe(false);
  });

  it('reports the exit to take at a roundabout', () => {
    // a ring (counterclockwise, as traffic drives on the right) with four spokes, west, south, east and north
    const c = { lat: LAT0, lng: LNG0 };
    const P = (dLat, dLng) => ({ lat: c.lat + dLat, lng: c.lng + dLng });
    const coords = new Map([
      [1, P(0, 328)], // ring east
      [2, P(270, 0)], // ring north
      [3, P(0, -328)], // ring west
      [4, P(-270, 0)], // ring south
      [11, P(0, 1400)],
      [12, P(1200, 0)],
      [13, P(0, -1400)],
      [14, P(-1200, 0)],
    ]);
    const ways = [
      { id: 1, nodes: [1, 2, 3, 4, 1], tags: { highway: 'residential', junction: 'roundabout' } },
      { id: 2, nodes: [11, 1], tags: { highway: 'residential', name: 'Calle Este' } },
      { id: 3, nodes: [12, 2], tags: { highway: 'residential', name: 'Calle Norte' } },
      { id: 4, nodes: [13, 3], tags: { highway: 'residential', name: 'Calle Oeste' } },
      { id: 5, nodes: [14, 4], tags: { highway: 'residential', name: 'Calle Sur' } },
    ];
    const g = buildGraph({ coords: (i) => coords.get(i) ?? null, ways });
    const pt = (i) => ({ lat: coords.get(i).lat / MICRO, lng: coords.get(i).lng / MICRO });
    const exitOf = (to) => run(g, pt(13), pt(to)).steps.find((s) => s.type === 'roundabout');
    expect(exitOf(14)).toMatchObject({ exit: 1, name: 'Calle Sur' });
    expect(exitOf(11)).toMatchObject({ exit: 2, name: 'Calle Este' });
    expect(exitOf(12)).toMatchObject({ exit: 3, name: 'Calle Norte' });
  });
});

describe('the road pack', () => {
  it('round trips through bytes and gives the same routes, and refuses another file or a damaged one', () => {
    const g = city({
      restrictions: [{ fromWay: 1020, viaNode: id(2, 3), toWay: 2003, kind: 'no_left_turn' }],
    });
    const bytes = encodePack(g, { region: 'test' });
    const hash = packHash(bytes);
    const back = decodePack(bytes, hash);
    expect(back.meta.region).toBe('test');
    expect(back.names).toEqual(g.names);
    const a = run(g, at(0, 0), at(4, 4));
    const b = run(back, at(0, 0), at(4, 4));
    expect(b.distanceM).toBe(a.distanceM);
    expect(b.steps.map((s) => s.type)).toEqual(a.steps.map((s) => s.type));
    expect(() => decodePack(bytes, '00'.repeat(32))).toThrow('PACK_HASH_MISMATCH');
    expect(() => decodePack(bytes.slice(0, 200))).toThrow('BAD_PACK');
    expect(() => decodePack(new Uint8Array(64))).toThrow('BAD_PACK');
    // a byte offset that is not aligned still decodes (the file may come from anywhere in a larger buffer)
    const shifted = new Uint8Array(bytes.length + 3);
    shifted.set(bytes, 3);
    expect(decodePack(shifted.subarray(3)).edgeFrom.length).toBe(g.edgeFrom.length);
  });
});

describe('following a route', () => {
  const g = city();
  const route = run(g, at(0, 0), at(3, 3));
  const walk = (nav, fractions) =>
    fractions.map((f) => {
      const i = Math.min(route.points.length - 1, Math.floor(f * (route.points.length - 1)));
      return nav.update({ lat: route.points[i][0], lng: route.points[i][1] });
    });

  it('tracks progress, the next manoeuvre and what remains, then arrives', () => {
    const nav = new Navigator(route);
    const s0 = nav.update({ lat: route.points[0][0], lng: route.points[0][1] });
    expect(s0.status).toBe('ON_ROUTE');
    expect(s0.progressM).toBe(0);
    expect(s0.remainingM).toBe(route.distanceM);
    expect(s0.next.type).toBe('turn');
    expect(s0.distanceToNextM).toBeGreaterThan(250);
    const states = walk(nav, [0.25, 0.5, 0.75, 1]);
    expect(states.map((s) => s.progressM)).toEqual(
      [...states.map((s) => s.progressM)].sort((a, b) => a - b),
    );
    expect(states[1].step.type).toBe('turn'); // past the corner
    expect(states[3].status).toBe('ARRIVED');
    expect(states[3].remainingM).toBeLessThan(31);
    expect(states[1].remainingS).toBeLessThan(s0.remainingS);
  });

  it('notices when the driver leaves the route, but not for one noisy fix', () => {
    const nav = new Navigator(route, { offRouteFixes: 3 });
    nav.update({ lat: route.points[0][0], lng: route.points[0][1] });
    const away = { lat: at(5, 0).lat, lng: at(5, 0).lng };
    expect(nav.update(away).status).toBe('ON_ROUTE');
    expect(nav.update(away).status).toBe('ON_ROUTE');
    expect(nav.update(away).status).toBe('OFF_ROUTE');
    expect(nav.update({ lat: route.points[1][0], lng: route.points[1][1] }).status).toBe(
      'ON_ROUTE',
    ); // back on it
  });

  it('can be asked again from where the vehicle is (a reroute)', () => {
    const r2 = run(g, at(5, 0), at(3, 3));
    expect(r2.ok).toBe(true);
    expect(new Navigator(r2).update(at(5, 0)).remainingM).toBe(r2.distanceM);
  });
});
