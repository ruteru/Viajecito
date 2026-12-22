/**
 * The price index: what a trip of this distance should cost, by vehicle, from two public things and one learned one.
 *
 *   price = distance x fuelCostPerKm x RATIO
 *
 *  - distance: straight line between pickup and drop-off times a CIRCUITY factor (there is no routing service: that would be a company that
 *    learns every trip). Good for a city, it undershoots when the road really winds.
 *  - fuelCostPerKm: the local fuel price (public data, fuel.js) times the vehicle's consumption. This is what makes the index follow the
 *    cost of running a car or a motorbike when fuel goes up.
 *  - RATIO: how many times the fuel cost per km people actually pay per km, which covers the driver's time, the vehicle's wear and the empty
 *    kilometres. It starts as a calibration constant per vehicle and is replaced, as trips accumulate, by the median ratio of what OTHER USERS
 *    really agreed in the region (market.js). Because the ratio is relative to fuel, the market samples stay comparable when prices rise.
 *
 * There is no commission in Viajecito, so the whole price goes to the driver. The index is a reference to agree on, not an instruction: either
 * side can offer more or less inside the limits of offer.js.
 */
import { haversineKm } from './geo';

export const VEHICLE = { CAR: 1, MOTO: 2 };
/**
 * consumption: litres per km of a typical vehicle on super petrol. minKm: trips shorter than this are priced as this. ratio: the starting
 * calibration, from the fares of the large apps in Buenos Aires against the fuel price of the same months; REPLACED by market data when there is
 * enough of it. They are starting points to correct, not truths.
 */
export const VEHICLES = {
  [VEHICLE.CAR]: {
    id: 'car',
    label: 'Auto',
    consumption: 0.095,
    ratio: 6.5,
    minKm: 2.5,
    upkeep: 1.0,
  },
  [VEHICLE.MOTO]: {
    id: 'moto',
    label: 'Moto',
    consumption: 0.035,
    ratio: 9,
    minKm: 2,
    upkeep: 0.6,
  },
};
export const CIRCUITY = 1.3; // road distance over straight distance, a typical urban value
export const MAX_KM = 150;
export const ROUND = 100;

export const roundTo = (x, step = ROUND) => Math.round(x / step) * step;
export const routeKm = (a, b) => Math.min(MAX_KM, haversineKm(a, b) * CIRCUITY);
export const fuelCostPerKm = (vehicle, fuelPrice) => fuelPrice * VEHICLES[vehicle].consumption;
/** What the trip costs the driver to run, fuel and wear, with no pay for their time. An offer is never allowed below this. */
export const runningCostPerKm = (vehicle, fuelPrice) =>
  fuelCostPerKm(vehicle, fuelPrice) * (1 + VEHICLES[vehicle].upkeep);

/**
 * @param {{vehicle:number, pickup:{lat:number,lng:number}, dropoff:{lat:number,lng:number}, fuel:{price:number, scope:string, n:number, ageDays:number, stale:boolean},
 *   market?:{ratio:number, n:number}|null}} o
 * @returns {{price:number, low:number, high:number, distanceKm:number, perKm:number, ratio:number, ratioSource:'DEFAULT'|'BLEND'|'MARKET', samples:number,
 *   floor:number, fuel:object}}
 *   `low` and `high` are the usual spread around the index; `floor` is the running cost of the trip
 */
export function estimatePrice({ vehicle, pickup, dropoff, fuel, market = null }) {
  const spec = VEHICLES[vehicle];
  if (!spec) throw new RangeError('unknown vehicle');
  return estimateForKm({ vehicle, km: routeKm(pickup, dropoff), fuel, market });
}

/**
 * The same index from a distance already known. A driver only receives the rounded kilometres of a request, not the places, so it prices
 * from this.
 */
export function estimateForKm({ vehicle, km, fuel, market = null }) {
  const spec = VEHICLES[vehicle];
  if (!spec) throw new RangeError('unknown vehicle');
  if (!fuel || !(fuel.price > 0)) throw new RangeError('no fuel price');
  // to a tenth: that is what travels in a request, so rider and driver price the very same distance
  const distanceKm = Math.round(Math.min(MAX_KM, Math.max(spec.minKm, km)) * 10) / 10;
  const samples = market?.n ?? 0;
  // the market weighs in as it fills: 8 samples already count a third, 40 count most of it
  const w = market ? samples / (samples + 16) : 0;
  const ratio = market ? w * market.ratio + (1 - w) * spec.ratio : spec.ratio;
  const perKm = fuelCostPerKm(vehicle, fuel.price) * ratio;
  const price = roundTo(distanceKm * perKm);
  return {
    price,
    low: roundTo(price * 0.9),
    high: roundTo(price * 1.1),
    distanceKm,
    perKm: Math.round(perKm),
    ratio: Math.round(ratio * 100) / 100,
    ratioSource: !market ? 'DEFAULT' : w > 0.66 ? 'MARKET' : 'BLEND',
    samples,
    floor: roundTo(distanceKm * runningCostPerKm(vehicle, fuel.price), ROUND),
    fuel,
  };
}

/** The vehicle a driver works with: the type chosen at the start of their verification, signed in their credentials (default car). */
export const vehicleOf = (creds) =>
  creds?.vehicleType === VEHICLE.MOTO ? VEHICLE.MOTO : VEHICLE.CAR;
