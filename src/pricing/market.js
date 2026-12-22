/**
 * What other users really pay, without anybody being watched. When a trip ends, both parties sign the same small PRICE SAMPLE: a coarse region
 * (about 28 km), the vehicle, the kilometres rounded to one, the price rounded to 100 pesos, the fuel price they used and the day. No place, no
 * time of day, no name, nothing that points at the people (only two throw-away signatures to show two real parties agreed). Samples are
 * published to the public store; every phone turns the ones it holds into a number: the median RATIO of price per km to fuel cost per km in a
 * region, which is how estimate.js calibrates itself and stays right when fuel prices move.
 *
 * Why it is hard to bend: a sample needs two signatures (nobody invents one alone); each key counts at most 3 samples a week; the ratio is the
 * weighted, trimmed median (extremes are cut away on both sides); a region needs samples from at least 8 different keys before it counts at all;
 * and a sample whose fuel price is far from what the reader's own data says is thrown out. Two accounts of one person agreeing absurd prices
 * still cannot move the median of a region with honest trips, and cannot make a quiet region look busy.
 */
import { Reader, Writer, equalBytes, toHex, utf8 } from '../p2p/bytes';
import { hash, sign, verify } from '../p2p/crypto';
import { VEHICLES, fuelCostPerKm } from './estimate';

export const MARKET = {
  windowDays: 60,
  minKeys: 8,
  perKeyPerWeek: 3,
  trim: 0.2,
  minRatio: 1.5,
  maxRatio: 30,
  fuelTolerance: 0.25,
};
const DOM = utf8('viajecito/price/sample/v1');

/** The body both sign. `region` as given by regionOf, `price` and `fuel` in pesos. */
export function sampleBody({ tripId, day, region, vehicle, km, price, fuel }) {
  return new Writer()
    .u8(1)
    .raw(tripId)
    .u16(day)
    .str(region)
    .u8(vehicle)
    .u8(Math.min(255, Math.round(km)))
    .u16(Math.round(price / 100))
    .u16(Math.round(fuel))
    .finish();
}
export const newSample = (o) => ({ ...o, body: sampleBody(o), keys: [], sigs: [] });

export function signSample(sample, identity) {
  if (sample.keys.some((k) => equalBytes(k, identity.pub))) return sample;
  return {
    ...sample,
    keys: [...sample.keys, identity.pub],
    sigs: [...sample.sigs, sign(identity, hash(DOM, sample.body))],
  };
}

export function encodeSample(s) {
  return new Writer()
    .blob(s.body)
    .raw(s.keys[0])
    .raw(s.sigs[0])
    .raw(s.keys[1])
    .raw(s.sigs[1])
    .finish();
}
export function decodeSample(bytes) {
  try {
    const rd = new Reader(bytes);
    const body = rd.blob(128);
    const keys = [rd.raw(32)];
    const sigs = [rd.raw(64)];
    keys.push(rd.raw(32));
    sigs.push(rd.raw(64));
    rd.end();
    const b = new Reader(body);
    if (b.u8() !== 1) return null;
    const s = {
      tripId: b.raw(8),
      day: b.u16(),
      region: b.str(24),
      vehicle: b.u8(),
      km: b.u8(),
      price: b.u16() * 100,
      fuel: b.u16(),
      body,
      keys,
      sigs,
    };
    b.end();
    return s;
  } catch {
    return null;
  }
}

/** Two different parties signed exactly this body, and the numbers are possible. */
export function verifySample(s) {
  if (s.keys.length !== 2 || s.sigs.length !== 2 || equalBytes(s.keys[0], s.keys[1])) return false;
  if (!VEHICLES[s.vehicle] || !(s.km >= 1) || !(s.price > 0) || !(s.fuel > 0)) return false;
  if (!equalBytes(s.body, sampleBody(s))) return false;
  const h = hash(DOM, s.body);
  return s.keys.every((k, i) => verify(k, h, s.sigs[i]));
}

/** price per km over fuel cost per km, normalised so a month of inflation does not look like a price change */
export const ratioOf = (s) => s.price / s.km / fuelCostPerKm(s.vehicle, s.fuel);

const wMedianTrim = (items, trim) => {
  const s = [...items].sort((a, b) => a.ratio - b.ratio);
  const cut = Math.floor(s.length * trim);
  const kept = s.slice(cut, s.length - cut || undefined);
  const total = kept.reduce((a, x) => a + x.w, 0);
  let acc = 0;
  for (const x of kept) {
    acc += x.w;
    if (acc >= total / 2) return x.ratio;
  }
  return kept[kept.length - 1].ratio;
};

export class MarketBook {
  constructor(config = MARKET) {
    this.cfg = config;
    this.samples = new Map(); // trip id hex -> { region, vehicle, day, ratio, keys: [hex, hex], w }
  }

  /**
   * @param {object} sample decoded
   * @param {{localFuel?:number, weightOf?:(keyHex:string)=>number}} [o]
   *   `localFuel`: the reader's own fuel price for the region, to reject samples that claim another one. `weightOf`: standing of a key, 0 to 1.
   */
  add(sample, { localFuel = null, weightOf = () => 1 } = {}) {
    if (!verifySample(sample)) return { ok: false, reason: 'INVALID' };
    const id = toHex(sample.tripId);
    if (this.samples.has(id)) return { ok: false, reason: 'DUPLICATE' };
    const ratio = ratioOf(sample);
    if (ratio < this.cfg.minRatio || ratio > this.cfg.maxRatio)
      return { ok: false, reason: 'IMPLAUSIBLE' };
    if (localFuel && Math.abs(sample.fuel / localFuel - 1) > this.cfg.fuelTolerance)
      return { ok: false, reason: 'FUEL_MISMATCH' };
    const keys = sample.keys.map(toHex);
    // one key may stand behind only a few samples a week
    const week = Math.floor(sample.day / 7);
    for (const k of keys) {
      const n = [...this.samples.values()].filter(
        (x) => x.keys.includes(k) && Math.floor(x.day / 7) === week,
      ).length;
      if (n >= this.cfg.perKeyPerWeek) return { ok: false, reason: 'KEY_LIMIT' };
    }
    const w = Math.min(...keys.map((k) => Math.max(0, Math.min(1, weightOf(k)))));
    if (w <= 0) return { ok: false, reason: 'NO_STANDING' };
    this.samples.set(id, {
      region: sample.region,
      vehicle: sample.vehicle,
      day: sample.day,
      ratio,
      keys,
      w,
    });
    return { ok: true, ratio };
  }

  /**
   * The ratio for a region and vehicle, or null when there is not enough to say. Falls back to the whole country when the region is thin.
   * @returns {{ratio:number, n:number, keys:number, scope:'REGION'|'COUNTRY'}|null}
   */
  ratioFor({ region, vehicle, today }) {
    const recent = [...this.samples.values()].filter(
      (x) => x.vehicle === vehicle && today - x.day < this.cfg.windowDays,
    );
    for (const [scope, list] of [
      ['REGION', recent.filter((x) => x.region === region)],
      ['COUNTRY', recent],
    ]) {
      const keys = new Set(list.flatMap((x) => x.keys)).size;
      if (list.length && keys >= this.cfg.minKeys)
        return { ratio: wMedianTrim(list, this.cfg.trim), n: list.length, keys, scope };
    }
    return null;
  }
}
