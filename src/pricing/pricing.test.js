/** @jest-environment node */
import { randomBytes } from 'crypto';
import fs from 'fs';
import { newIdentity } from '../p2p/crypto';
import { isoToDays } from '../p2p/codec';
import {
  SURTIDOR_URL,
  buildFuelIndex,
  compactFuelIndex,
  discoverSurtidorUrl,
  fetchFuelIndex,
  localFuelPrice,
} from './fuel';
import {
  VEHICLE,
  VEHICLES,
  estimatePrice,
  fuelCostPerKm,
  roundTo,
  routeKm,
  runningCostPerKm,
} from './estimate';
import { OFFER_LIMITS, checkOffer, judgeOffer, nudge, offerRange } from './offer';
import {
  MarketBook,
  decodeSample,
  encodeSample,
  newSample,
  ratioOf,
  signSample,
  verifySample,
} from './market';
import { regionOf } from './geo';
import { createPricingService } from './service';

const random = (n) => new Uint8Array(randomBytes(n));
const TODAY = isoToDays('2026-12-22');

// ---- fuel ---------------------------------------------------------------------------------------------------------------------------
const HEADER =
  'indice_tiempo,idempresa,cuit,empresa,direccion,localidad,provincia,region,idproducto,producto,idtipohorario,tipohorario,precio,fecha_vigencia,idempresabandera,empresabandera,latitud,longitud,geojson';
const SUPER = 'Nafta (s\u00faper) entre 92 y 95 Ron';
const row = ({
  name = 'EESS',
  product = SUPER,
  sched = 2,
  price,
  date = '2026-12-01',
  brand = 'YPF',
  lat = -34.6,
  lng = -58.4,
  province = 'CAPITAL FEDERAL',
}) =>
  `2026-12,1,30-1-1,${name},Calle 1,CIUDAD,${province},PAMPEANA,1,${product},${sched},Diurno,${price},${date} 10:00:00,1,${brand},${lat},${lng},"{""type"":""Point"",""coordinates"":[${lng},${lat}]}"`;
const csv = (rows) => `\ufeff${HEADER}\n${rows.join('\n')}\n`;

describe('fuel prices from the public dataset', () => {
  it('reads daytime prices of the products it knows, handles quoted names and drops garbage', () => {
    const idx = buildFuelIndex(
      csv([
        row({ price: 2200 }),
        row({ price: 2200, sched: 3 }), // night: ignored
        row({ price: 2300, product: 'Gas Oil Grado 2' }),
        row({ price: 2000, product: 'Nafta (premium) de m\u00e1s de 95 Ron' }), // not tracked
        row({ price: 0 }),
        row({ price: 2250, name: '"ESTACION ""EL PINO"", S.A."' }),
        row({ price: 2250, date: 'not a date' }),
      ]),
      TODAY,
    );
    expect(idx.SUPER).toHaveLength(2);
    expect(idx.GASOIL).toHaveLength(1);
    expect(idx.SUPER[0].slice(0, 3)).toEqual([-34.6, -58.4, 2200]);
    expect(() => buildFuelIndex('a,b,c\n1,2,3', TODAY)).toThrow('UNEXPECTED_FORMAT');
  });

  const many = (n, price, o = {}) =>
    Array.from({ length: n }, (_, i) =>
      row({ price: price + i, lat: -34.6 + i * 0.001, lng: -58.4, ...o }),
    );

  it('uses the stations around the person, prefers the reference brand when there are enough, and ignores old prices', () => {
    const idx = buildFuelIndex(
      csv([
        ...many(6, 2200, { brand: 'YPF' }),
        ...many(6, 2400, { brand: 'SHELL' }),
        ...many(10, 1100, { date: '2025-06-01' }),
      ]),
      TODAY,
    );
    const p = localFuelPrice(idx, { lat: -34.6, lng: -58.4, today: TODAY });
    expect(p).toMatchObject({ scope: 'RADIUS', brand: 'YPF', stale: false });
    expect(p.price).toBeGreaterThanOrEqual(2200);
    expect(p.price).toBeLessThan(2210); // the 1100 of last year did not drag it down
    const noYpf = localFuelPrice(
      buildFuelIndex(csv([...many(6, 2400, { brand: 'SHELL' })]), TODAY),
      { lat: -34.6, lng: -58.4, today: TODAY },
    );
    expect(noYpf.brand).toBe('ALL');
  });

  it('widens to the province, then the country, and says so; and flags prices that are all old', () => {
    const idx = buildFuelIndex(
      csv([
        ...many(6, 2300, { province: 'CORDOBA', lat: -31.4, lng: -64.2 }),
        ...many(6, 2100, { province: 'SALTA', lat: -24.8, lng: -65.4 }),
      ]),
      TODAY,
    );
    expect(
      localFuelPrice(idx, { lat: -31.5, lng: -64.3, today: TODAY, radiusKm: 1 }),
    ).toMatchObject({ scope: 'PROVINCE' });
    expect(
      localFuelPrice(idx, { lat: -50, lng: -70, today: TODAY, radiusKm: 1, minStations: 5 }).scope,
    ).toBe('PROVINCE'); // the nearest station's province
    const sparse = buildFuelIndex(
      csv(many(2, 2300, { province: 'CORDOBA', lat: -31.4, lng: -64.2 })),
      TODAY,
    );
    expect(localFuelPrice(sparse, { lat: -31.4, lng: -64.2, today: TODAY })).toMatchObject({
      scope: 'STALE',
      stale: true,
    });
    const old = buildFuelIndex(csv(many(8, 1200, { date: '2025-03-01' })), TODAY);
    expect(localFuelPrice(old, { lat: -34.6, lng: -58.4, today: TODAY })).toMatchObject({
      stale: true,
    });
    expect(localFuelPrice({ SUPER: [] }, { lat: 0, lng: 0, today: TODAY })).toBeNull();
  });

  it('throws away a mistyped price far from everything else', () => {
    const idx = buildFuelIndex(
      csv([
        ...many(7, 2200),
        row({ price: 220000, lat: -34.6005 }),
        row({ price: 22, lat: -34.6006 }),
      ]),
      TODAY,
    );
    const p = localFuelPrice(idx, { lat: -34.6, lng: -58.4, today: TODAY });
    expect(p.price).toBeLessThan(2300);
    expect(p.price).toBeGreaterThan(2150);
  });

  it("only talks to the state's open data host, and finds the current file through the catalogue", async () => {
    await expect(
      fetchFuelIndex(
        async () => ({ ok: true, text: async () => csv([row({ price: 2200 })]) }),
        TODAY,
        'https://evil.example/x.csv',
      ),
    ).rejects.toThrow('HOST_NOT_ALLOWED');
    const idx = await fetchFuelIndex(
      async (u) =>
        u === SURTIDOR_URL
          ? { ok: true, text: async () => csv([row({ price: 2200 })]) }
          : { ok: false, status: 404 },
      TODAY,
    );
    expect(idx.SUPER).toHaveLength(1);
    const fresh =
      'https://datos.energia.gob.ar/dataset/x/resource/y/download/precios_en_surtidor_999.csv';
    const cat = async () => ({
      json: async () => ({
        result: {
          resources: [
            {
              format: 'CSV',
              name: 'Precios Historicos',
              url: 'https://datos.energia.gob.ar/h.csv',
            },
            { format: 'CSV', name: 'Precios en Surtidor', url: fresh },
          ],
        },
      }),
    });
    expect(await discoverSurtidorUrl(cat)).toBe(fresh);
    const elsewhere = async () => ({
      json: async () => ({
        result: { resources: [{ format: 'CSV', name: 'x', url: 'https://evil.example/a.csv' }] },
      }),
    });
    expect(await discoverSurtidorUrl(elsewhere)).toBe(SURTIDOR_URL);
    expect(
      await discoverSurtidorUrl(async () => {
        throw new Error('offline');
      }),
    ).toBe(SURTIDOR_URL);
  });

  const real = process.env.VIAJECITO_FUEL_CSV;
  (real ? it : it.skip)(
    'works on the real file (local only): a plausible price in Buenos Aires and in Cordoba',
    () => {
      const idx = buildFuelIndex(fs.readFileSync(real, 'utf8'), TODAY);
      const ba = localFuelPrice(idx, { lat: -34.6037, lng: -58.3816, today: TODAY });
      const cba = localFuelPrice(idx, { lat: -31.4201, lng: -64.1888, today: TODAY });
      expect(ba.price).toBeGreaterThan(1500);
      expect(ba.price).toBeLessThan(3500);
      expect(cba.price).toBeGreaterThan(1500);
      console.log('real data', JSON.stringify({ ba, cba }));
    },
  );
});

// ---- estimate -----------------------------------------------------------------------------------------------------------------------
const BA = { lat: -34.6037, lng: -58.3816 };
const FAR = { lat: -34.5, lng: -58.5 };
const fuel = (price) => ({ price, scope: 'RADIUS', n: 12, ageDays: 20, stale: false });

describe('the price index', () => {
  it('follows the distance and the fuel price, and the motorbike costs less than the car for the same trip', () => {
    const car = estimatePrice({ vehicle: VEHICLE.CAR, pickup: BA, dropoff: FAR, fuel: fuel(2239) });
    const moto = estimatePrice({
      vehicle: VEHICLE.MOTO,
      pickup: BA,
      dropoff: FAR,
      fuel: fuel(2239),
    });
    expect(car.price % 100).toBe(0);
    expect(moto.price).toBeLessThan(car.price);
    expect(car.distanceKm).toBeCloseTo(routeKm(BA, FAR), 0);
    const dearer = estimatePrice({
      vehicle: VEHICLE.CAR,
      pickup: BA,
      dropoff: FAR,
      fuel: fuel(4478),
    });
    expect(dearer.price / car.price).toBeGreaterThan(1.98);
    expect(dearer.price / car.price).toBeLessThan(2.02);
    const farther = estimatePrice({
      vehicle: VEHICLE.CAR,
      pickup: BA,
      dropoff: { lat: -34.2, lng: -58.9 },
      fuel: fuel(2239),
    });
    expect(farther.price).toBeGreaterThan(car.price * 2);
    expect(car).toMatchObject({ ratioSource: 'DEFAULT', samples: 0 });
  });

  it('has a minimum distance, a cap, and a running cost floor below the price', () => {
    const tiny = estimatePrice({
      vehicle: VEHICLE.CAR,
      pickup: BA,
      dropoff: { lat: BA.lat + 0.0001, lng: BA.lng },
      fuel: fuel(2239),
    });
    expect(tiny.distanceKm).toBe(VEHICLES[VEHICLE.CAR].minKm);
    const huge = estimatePrice({
      vehicle: VEHICLE.CAR,
      pickup: BA,
      dropoff: { lat: -54, lng: -68 },
      fuel: fuel(2239),
    });
    expect(huge.distanceKm).toBe(150);
    expect(tiny.floor).toBeLessThan(tiny.price);
    expect(tiny.floor).toBeGreaterThan(0);
    expect(tiny.low).toBeLessThan(tiny.price);
    expect(tiny.high).toBeGreaterThan(tiny.price);
  });

  it('is pulled toward what other users pay as samples accumulate, without ignoring the fuel', () => {
    const base = estimatePrice({
      vehicle: VEHICLE.CAR,
      pickup: BA,
      dropoff: FAR,
      fuel: fuel(2239),
    });
    const few = estimatePrice({
      vehicle: VEHICLE.CAR,
      pickup: BA,
      dropoff: FAR,
      fuel: fuel(2239),
      market: { ratio: 10, n: 8 },
    });
    const many = estimatePrice({
      vehicle: VEHICLE.CAR,
      pickup: BA,
      dropoff: FAR,
      fuel: fuel(2239),
      market: { ratio: 10, n: 80 },
    });
    expect(few.price).toBeGreaterThan(base.price);
    expect(few.ratioSource).toBe('BLEND');
    expect(many.price).toBeGreaterThan(few.price);
    expect(many.ratioSource).toBe('MARKET');
    expect(many.ratio).toBeLessThan(10);
  });

  it('refuses what it cannot price', () => {
    expect(() =>
      estimatePrice({ vehicle: 9, pickup: BA, dropoff: FAR, fuel: fuel(2000) }),
    ).toThrow();
    expect(() =>
      estimatePrice({ vehicle: VEHICLE.CAR, pickup: BA, dropoff: FAR, fuel: null }),
    ).toThrow();
    expect(roundTo(5349)).toBe(5300);
    expect(runningCostPerKm(VEHICLE.CAR, 2000)).toBeCloseTo(fuelCostPerKm(VEHICLE.CAR, 2000) * 2);
  });
});

// ---- offers ----------------------------------------------------------------------------------------------------------------------------
describe('"Pone tu precio"', () => {
  const est = estimatePrice({ vehicle: VEHICLE.CAR, pickup: BA, dropoff: FAR, fuel: fuel(2239) });
  const range = offerRange(est);

  it('allows a bounded variation around the base price and never below what the trip costs to run', () => {
    expect(range.min).toBeGreaterThanOrEqual(
      Math.ceil((est.price * OFFER_LIMITS.minFactor) / 100) * 100,
    );
    expect(range.max).toBeLessThanOrEqual(est.price * OFFER_LIMITS.maxFactor);
    expect(range.min).toBeGreaterThanOrEqual(est.floor);
    // when the trip is cheap to run but the factor would go under the running cost, the cost wins
    const tight = offerRange({ price: 3000, floor: 2900 });
    expect(tight.min).toBe(2900);
  });

  it('accepts, rounds and clamps what the person types, in any way people write pesos', () => {
    expect(checkOffer(est.price, range)).toMatchObject({ ok: true, price: est.price });
    expect(checkOffer('53.200', { ...range, min: 1, max: 99999999 }).price).toBe(53200);
    expect(checkOffer('$ 5.349,50', { ...range, min: 1, max: 99999999 }).price).toBe(5300);
    expect(checkOffer(1000, range)).toMatchObject({
      ok: false,
      reason: 'TOO_LOW',
      price: range.min,
    });
    expect(checkOffer(est.price * 5, range)).toMatchObject({
      ok: false,
      reason: 'TOO_HIGH',
      price: range.max,
    });
    expect(checkOffer('abc', range)).toMatchObject({ ok: false, reason: 'NOT_A_NUMBER' });
    expect(checkOffer(-5, range).reason).toBe('NOT_A_NUMBER');
  });

  it('moves 100 pesos at a time with the buttons and stops at the limits', () => {
    expect(nudge(range.base, 1, range)).toBe(range.base + 100);
    expect(nudge(range.base, -1, range)).toBe(range.base - 100);
    expect(nudge(range.min, -1, range)).toBe(range.min);
    expect(nudge(range.max, 1, range)).toBe(range.max);
  });

  it('tells the driver how an offer compares with the index', () => {
    expect(judgeOffer(9000, 10000)).toEqual({ pct: -10, label: 'LOW' });
    expect(judgeOffer(10300, 10000).label).toBe('FAIR');
    expect(judgeOffer(12000, 10000)).toEqual({ pct: 20, label: 'HIGH' });
  });
});

// ---- the market ---------------------------------------------------------------------------------------------------------------------
describe('what other users pay', () => {
  const region = regionOf(BA);
  const sampleOf = (
    price,
    {
      km = 10,
      day = TODAY - 5,
      vehicle = VEHICLE.CAR,
      fuelP = 2239,
      rg = region,
      a = newIdentity(random),
      b = newIdentity(random),
    } = {},
  ) =>
    signSample(
      signSample(
        newSample({ tripId: random(8), day, region: rg, vehicle, km, price, fuel: fuelP }),
        a,
      ),
      b,
    );
  const perKm = (ratio) => ratio * fuelCostPerKm(VEHICLE.CAR, 2239);

  it('needs both parties, survives encoding, and breaks if anything is changed', () => {
    const s = sampleOf(20000);
    expect(verifySample(s)).toBe(true);
    const back = decodeSample(encodeSample(s));
    expect(back).toMatchObject({ km: 10, price: 20000, vehicle: VEHICLE.CAR });
    expect(verifySample(back)).toBe(true);
    expect(verifySample({ ...s, price: 21000 })).toBe(false);
    const solo = signSample(
      newSample({
        tripId: random(8),
        day: TODAY,
        region,
        vehicle: 1,
        km: 5,
        price: 9000,
        fuel: 2239,
      }),
      newIdentity(random),
    );
    expect(verifySample(solo)).toBe(false);
    const same = newIdentity(random);
    expect(
      verifySample(
        signSample(
          signSample(
            newSample({
              tripId: random(8),
              day: TODAY,
              region,
              vehicle: 1,
              km: 5,
              price: 9000,
              fuel: 2239,
            }),
            same,
          ),
          same,
        ),
      ),
    ).toBe(false);
    expect(decodeSample(new Uint8Array(7))).toBeNull();
  });

  it('gives nothing until enough different people have contributed, then the median ratio', () => {
    const book = new MarketBook();
    for (let i = 0; i < 3; i++) book.add(sampleOf(10 * perKm(7)));
    expect(book.ratioFor({ region, vehicle: VEHICLE.CAR, today: TODAY })).toBeNull(); // 6 keys: not enough
    for (let i = 0; i < 3; i++) book.add(sampleOf(10 * perKm(7)));
    const r = book.ratioFor({ region, vehicle: VEHICLE.CAR, today: TODAY });
    expect(r.ratio).toBeCloseTo(7, 1);
    expect(r).toMatchObject({ scope: 'REGION', n: 6 });
    expect(book.ratioFor({ region, vehicle: VEHICLE.MOTO, today: TODAY })).toBeNull();
  });

  it('is not moved by a few absurd samples, and stops one key from filling the book', () => {
    const book = new MarketBook();
    for (let i = 0; i < 20; i++) book.add(sampleOf(10 * perKm(6.5 + (i % 5) * 0.2)));
    for (let i = 0; i < 4; i++) book.add(sampleOf(10 * perKm(28))); // 4 of 24 at an extreme ratio
    const r = book.ratioFor({ region, vehicle: VEHICLE.CAR, today: TODAY });
    expect(r.ratio).toBeLessThan(7.5);
    const spam = newIdentity(random);
    const b2 = new MarketBook();
    let refused = 0;
    for (let i = 0; i < 6; i++) if (!b2.add(sampleOf(10 * perKm(7), { a: spam })).ok) refused++;
    expect(refused).toBe(3); // three a week per key
  });

  it('refuses what cannot be true: duplicates, absurd ratios, another fuel price than the reader sees, no standing', () => {
    const book = new MarketBook();
    const s = sampleOf(10 * perKm(7));
    expect(book.add(s).ok).toBe(true);
    expect(book.add(s)).toEqual({ ok: false, reason: 'DUPLICATE' });
    expect(book.add(sampleOf(10 * perKm(0.5)))).toEqual({ ok: false, reason: 'IMPLAUSIBLE' });
    expect(book.add(sampleOf(10 * perKm(60)))).toEqual({ ok: false, reason: 'IMPLAUSIBLE' });
    expect(book.add(sampleOf(10 * perKm(7), { fuelP: 1000 }), { localFuel: 2239 })).toEqual({
      ok: false,
      reason: 'FUEL_MISMATCH',
    });
    expect(book.add(sampleOf(10 * perKm(7)), { weightOf: () => 0 })).toEqual({
      ok: false,
      reason: 'NO_STANDING',
    });
    expect(book.add({ ...sampleOf(20000), price: 1 })).toEqual({ ok: false, reason: 'INVALID' });
  });

  it('forgets old trips, keeps regions apart and uses the whole country when a region is thin', () => {
    const book = new MarketBook();
    for (let i = 0; i < 9; i++) book.add(sampleOf(10 * perKm(9), { rg: '0,0', day: TODAY - 100 })); // too old
    expect(book.ratioFor({ region: '0,0', vehicle: VEHICLE.CAR, today: TODAY })).toBeNull();
    for (let i = 0; i < 9; i++) book.add(sampleOf(10 * perKm(8), { rg: 'elsewhere' }));
    expect(book.ratioFor({ region, vehicle: VEHICLE.CAR, today: TODAY })).toMatchObject({
      scope: 'COUNTRY',
    });
    expect(ratioOf(sampleOf(10 * perKm(8)))).toBeCloseTo(8, 1);
  });
});

// ---- the service the app uses ----------------------------------------------------------------------------------------------------------
describe('the pricing service', () => {
  const rows = (n, price, o = {}) =>
    Array.from({ length: n }, (_, i) =>
      row({ price: price + i, lat: -34.6 + i * 0.001, lng: -58.4, ...o }),
    );
  const FILE = csv([...rows(8, 2200), ...rows(6, 1000, { date: '2024-01-01' })]);
  const memory = () => {
    const m = new Map();
    return { m, get: async (k) => m.get(k) ?? null, set: async (k, v) => void m.set(k, v) };
  };
  const bigStore = () => {
    const m = memory();
    return { ...m, get: async (k) => m.m.get(k) ?? null, set: async (k, v) => void m.m.set(k, v) };
  };
  const fetcher = (calls) => async (url) => {
    calls.push(url);
    if (String(url).includes('/api/')) return { json: async () => ({ result: { resources: [] } }) };
    return { ok: true, text: async () => FILE };
  };
  const NOW = Date.UTC(2026, 11, 22) / 1000;

  it('keeps only what the index needs and the same functions still work on it', () => {
    const full = buildFuelIndex(FILE, TODAY);
    const small = compactFuelIndex(full, TODAY);
    expect(small.SUPER.length).toBeLessThan(full.SUPER.length + 1);
    expect(small.GASOIL).toBeUndefined();
    expect(JSON.stringify(small).length).toBeLessThan(2000);
    const p = localFuelPrice(JSON.parse(JSON.stringify(small)), {
      lat: -34.6,
      lng: -58.4,
      today: TODAY,
    });
    expect(p).toMatchObject({ scope: 'RADIUS', stale: false });
  });

  it('downloads once, keeps a copy, answers from memory and does not download again within a week', async () => {
    const store = bigStore();
    const calls = [];
    const svc = createPricingService({
      fetchFn: fetcher(calls),
      bigStore: store,
      nowSec: () => NOW,
    });
    expect(svc.fuelAt({ lat: -34.6, lng: -58.4 })).toBeNull(); // nothing yet: the app prices nothing, it does not guess
    expect(await svc.refresh()).toBe('FRESH');
    expect(svc.fuelAt({ lat: -34.6, lng: -58.4 }).price).toBeGreaterThan(2000);
    const n = calls.length;
    expect(await svc.refresh()).toBe('FRESH');
    expect(calls.length).toBe(n);
    // a new start reads the copy on the phone, with no network at all
    const offline = createPricingService({
      fetchFn: async () => {
        throw new Error('offline');
      },
      bigStore: store,
      nowSec: () => NOW + 86_400,
    });
    expect(await offline.refresh()).toBe('CACHED');
    expect(offline.fuelAt({ lat: -34.6, lng: -58.4 }).price).toBeGreaterThan(2000);
  });

  it('keeps pricing from the old copy when the portal is unreachable, and says so', async () => {
    const store = bigStore();
    await createPricingService({
      fetchFn: fetcher([]),
      bigStore: store,
      nowSec: () => NOW,
    }).refresh();
    const later = createPricingService({
      fetchFn: async () => {
        throw new Error('offline');
      },
      bigStore: store,
      nowSec: () => NOW + 30 * 86_400,
    });
    expect(await later.refresh()).toBe('OFFLINE');
    expect(later.fuelAt({ lat: -34.6, lng: -58.4 })).toMatchObject({ stale: false });
    const never = createPricingService({
      fetchFn: async () => {
        throw new Error('offline');
      },
      bigStore: bigStore(),
      nowSec: () => NOW,
    });
    expect(await never.refresh()).toBe('EMPTY');
    expect(never.fuelAt({ lat: 0, lng: 0 })).toBeNull();
  });
});
