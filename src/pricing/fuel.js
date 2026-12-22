/**
 * Fuel prices from public data: the national "Precios en Surtidor" dataset (Resolucion 314/2016) that the Secretaria de Energia publishes on
 * datos.energia.gob.ar. Every gas station reports its price per product and time of day; the file has the brand (YPF, Shell, Axion, Puma...) and
 * the coordinates of each station. Phones read it directly from the state's open data portal, keep a compact summary on the device, and refresh
 * it about weekly. No company of ours is in between.
 *
 * What the data is really like (checked on the file of December 2026): 36,599 rows, but only about 17% of the prices are less than 90 days old,
 * because many stations update rarely; the median of ALL rows was 1311 while the median of the fresh ones was 2239. So a price older than
 * `maxAgeDays` is not used, and when too few fresh stations are near, the search widens: a radius, then the province, then the country, and only
 * as a last resort stale prices, reported as such so the screen can say the number may be out of date.
 */
import { isoToDays } from '../p2p/codec';
import { haversineKm } from './geo';

export const SURTIDOR_URL =
  'https://datos.energia.gob.ar/dataset/ae44cdea-0226-4a9d-8821-b32e719de6af/resource/3805dd67-4b26-456f-8d9f-261ccd37bb4a/download/precios_en_surtidor_resolucion_3142016_237.csv';
export const FUEL_HOSTS = ['datos.energia.gob.ar'];

export const PRODUCT = {
  SUPER: 'Nafta (s\u00faper) entre 92 y 95 Ron',
  GASOIL: 'Gas Oil Grado 2',
  GNC: 'GNC',
};
const KEYS = { [PRODUCT.SUPER]: 'SUPER', [PRODUCT.GASOIL]: 'GASOIL', [PRODUCT.GNC]: 'GNC' };

/** A line of the file as fields: the geojson tail (the only quoted, comma filled column) is cut off first; a quote earlier is rare and handled. */
function fieldsOf(line) {
  const g = line.indexOf(',"{');
  const head = g >= 0 ? line.slice(0, g) : line;
  if (!head.includes('"')) return head.split(',');
  const out = [];
  let cur = '';
  let q = false;
  for (let i = 0; i < head.length; i++) {
    const c = head[i];
    if (c === '"') {
      if (q && head[i + 1] === '"') {
        cur += '"';
        i++;
      } else q = !q;
    } else if (c === ',' && !q) {
      out.push(cur);
      cur = '';
    } else cur += c;
  }
  out.push(cur);
  return out;
}

/**
 * The CSV as a compact index: for each product the stations as `[lat, lng, price, dayNumber, isYpf, province]`, daytime prices only.
 * @param {string} text  @param {number} todayDays  days since 2020-01-01
 */
export function buildFuelIndex(text, todayDays) {
  const lines = text.replace(/^\ufeff/, '').split('\n');
  const col = Object.fromEntries(
    lines[0]
      .trim()
      .split(',')
      .map((n, i) => [n, i]),
  );
  const need = [
    'producto',
    'precio',
    'fecha_vigencia',
    'empresabandera',
    'latitud',
    'longitud',
    'provincia',
    'idtipohorario',
  ];
  if (need.some((n) => col[n] === undefined)) throw new Error('UNEXPECTED_FORMAT');
  const index = { builtOn: todayDays, SUPER: [], GASOIL: [], GNC: [] };
  for (let i = 1; i < lines.length; i++) {
    if (!lines[i]) continue;
    const f = fieldsOf(lines[i]);
    const key = KEYS[f[col.producto]];
    if (!key || f[col.idtipohorario] !== '2') continue; // daytime
    const price = Number(f[col.precio]);
    const lat = Number(f[col.latitud]);
    const lng = Number(f[col.longitud]);
    let day;
    try {
      day = isoToDays(f[col.fecha_vigencia].slice(0, 10));
    } catch {
      continue;
    }
    if (!(price > 0) || !Number.isFinite(lat) || !Number.isFinite(lng)) continue;
    index[key].push([
      Math.round(lat * 1e4) / 1e4,
      Math.round(lng * 1e4) / 1e4,
      price,
      day,
      f[col.empresabandera] === 'YPF' ? 1 : 0,
      f[col.provincia],
    ]);
  }
  return index;
}

const median = (a) => {
  const s = [...a].sort((x, y) => x - y);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};

/**
 * The local price of a product.
 * @returns {{price:number, n:number, scope:'RADIUS'|'PROVINCE'|'COUNTRY'|'STALE', brand:'YPF'|'ALL', ageDays:number, stale:boolean}|null}
 *   `brand: 'YPF'` when enough YPF stations were found (the reference brand), else all brands. `stale` is true when no recent price was found.
 */
export function localFuelPrice(
  index,
  {
    lat,
    lng,
    product = 'SUPER',
    today,
    maxAgeDays = 90,
    radiusKm = 25,
    minStations = 5,
    minYpf = 3,
  },
) {
  const all = index?.[product] ?? [];
  if (!all.length) return null;
  const fresh = all.filter((s) => today - s[3] <= maxAgeDays);
  // an obviously wrong price (a typo in the report) is dropped: far from the median of the fresh national prices
  const nat = fresh.length ? median(fresh.map((s) => s[2])) : null;
  const sane = nat ? fresh.filter((s) => s[2] >= nat * 0.6 && s[2] <= nat * 1.6) : [];
  const pick = (list, scope, stale = false) => {
    const ypf = list.filter((s) => s[4] === 1);
    const use = ypf.length >= minYpf ? ypf : list;
    return {
      price: Math.round(median(use.map((s) => s[2]))),
      n: use.length,
      scope,
      brand: use === ypf ? 'YPF' : 'ALL',
      ageDays: Math.round(median(use.map((s) => today - s[3]))),
      stale,
    };
  };
  const near = sane.filter((s) => haversineKm({ lat, lng }, { lat: s[0], lng: s[1] }) <= radiusKm);
  if (near.length >= minStations) return pick(near, 'RADIUS');
  const nearest = [...all].sort(
    (a, b) =>
      haversineKm({ lat, lng }, { lat: a[0], lng: a[1] }) -
      haversineKm({ lat, lng }, { lat: b[0], lng: b[1] }),
  )[0];
  const inProvince = sane.filter((s) => s[5] === nearest[5]);
  if (inProvince.length >= minStations) return pick(inProvince, 'PROVINCE');
  if (sane.length >= minStations) return pick(sane, 'COUNTRY');
  // nothing recent enough: the latest 20 reports, said to be stale
  return pick([...all].sort((a, b) => b[3] - a[3]).slice(0, 20), 'STALE', true);
}

/** Download and summarise. `fetchFn` is the phone's fetch. Only the state's open data host is accepted. */
export async function fetchFuelIndex(fetchFn, todayDays, url = SURTIDOR_URL) {
  const host = new URL(url).hostname;
  if (!FUEL_HOSTS.includes(host)) throw new Error('HOST_NOT_ALLOWED');
  const res = await fetchFn(url);
  if (!res.ok) throw new Error(`HTTP_${res.status}`);
  return buildFuelIndex(await res.text(), todayDays);
}

/** The file's name changes with each revision; the portal's catalogue always names the current one. Falls back to the last known address. */
export async function discoverSurtidorUrl(fetchFn) {
  try {
    const res = await fetchFn(
      'https://datos.energia.gob.ar/api/3/action/package_show?id=precios-en-surtidor',
    );
    const body = await res.json();
    const csv = (body?.result?.resources ?? []).find(
      (r) => String(r.format).toUpperCase() === 'CSV' && !/hist/i.test(`${r.name} ${r.url}`),
    );
    if (csv && FUEL_HOSTS.includes(new URL(csv.url).hostname)) return csv.url;
  } catch {
    /* use the known address */
  }
  return SURTIDOR_URL;
}

/**
 * The whole file is 9 MB; a phone keeps only what the index needs: the recent super petrol prices (the index is priced on it) and the latest
 * few reports for the "stale" fallback, with the province as a small number. The result has the same shape as `buildFuelIndex`, so
 * `localFuelPrice` works on it unchanged, and it is small enough for the phone's secure store.
 */
export function compactFuelIndex(
  index,
  todayDays,
  { products = ['SUPER'], maxAgeDays = 90, keepLatest = 20 } = {},
) {
  const provinces = [];
  const out = { v: 1, day: todayDays, provinces, products: {} };
  for (const p of products) {
    const all = index?.[p] ?? [];
    const keep = new Set(all.filter((s) => todayDays - s[3] <= maxAgeDays));
    for (const s of [...all].sort((a, b) => b[3] - a[3]).slice(0, keepLatest)) keep.add(s);
    out[p] = [...keep].map((s) => {
      let k = provinces.indexOf(s[5]);
      if (k < 0) k = provinces.push(s[5]) - 1;
      return [Math.round(s[0] * 1000) / 1000, Math.round(s[1] * 1000) / 1000, s[2], s[3], s[4], k];
    });
  }
  delete out.products;
  return out;
}
