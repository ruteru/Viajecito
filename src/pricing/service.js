/**
 * What the app uses to price a trip: the fuel prices (public dataset, downloaded at most once a week and kept on the phone) and what other
 * users agreed (the market book). Everything the controller asks is answered from memory, so a screen never waits for the network.
 */
import {
  SURTIDOR_URL,
  compactFuelIndex,
  discoverSurtidorUrl,
  fetchFuelIndex,
  localFuelPrice,
} from './fuel';
import { MarketBook } from './market';
import { regionOf } from './geo';

const KEY = 'viajecito.pricing.fuel.v1';
export const REFRESH_EVERY_DAYS = 7;
const daysOf = (nowSec) => Math.floor(nowSec / 86_400) - 18_262; // days since 2020-01-01

/**
 * @param {{fetchFn:Function, bigStore:{get:Function,set:Function}, nowSec:()=>number, market?:MarketBook}} o
 */
export function createPricingService({ fetchFn, bigStore, nowSec, market = new MarketBook() }) {
  let index = null;
  let status = 'EMPTY'; // EMPTY | CACHED | FRESH | OFFLINE

  const load = async () => {
    try {
      const raw = await bigStore.get(KEY);
      const cached = raw ? JSON.parse(raw) : null;
      if (cached?.v === 1 && Array.isArray(cached.SUPER)) {
        index = cached;
        status = 'CACHED';
      }
    } catch {
      /* an unreadable cache is the same as none */
    }
  };

  return {
    market,
    status: () => status,
    /** Loads what is on the phone, then downloads again if it is older than a week. Never throws: with no data the app just prices nothing. */
    async refresh({ force = false } = {}) {
      if (!index) await load();
      const today = daysOf(nowSec());
      if (!force && index && today - index.day < REFRESH_EVERY_DAYS) return status;
      try {
        const url = await discoverSurtidorUrl(fetchFn);
        const full = await fetchFuelIndex(fetchFn, today, url ?? SURTIDOR_URL);
        index = compactFuelIndex(full, today);
        status = 'FRESH';
        await bigStore.set(KEY, JSON.stringify(index));
      } catch {
        if (index) status = 'OFFLINE'; // keep pricing with the last copy; its age is shown to the person
      }
      return status;
    },
    /** @returns {{price:number, scope:string, n:number, ageDays:number, stale:boolean}|null} */
    fuelAt({ lat, lng }) {
      if (!index) return null;
      return localFuelPrice(index, { lat, lng, product: 'SUPER', today: daysOf(nowSec()) });
    },
    marketFor({ lat, lng, vehicle }) {
      const r = market.ratioFor({
        region: regionOf({ lat, lng }),
        vehicle,
        today: daysOf(nowSec()),
      });
      return r ? { ratio: r.ratio, n: r.n } : null;
    },
  };
}
