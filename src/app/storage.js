/**
 * Everything the user configures, kept on this device only, validated on the way in. The rule that matters most is enforced HERE and
 * not only by hiding screens: a passenger cannot configure or receive payouts. Collecting money is a driver capability.
 */
import { isAllowedRelayEndpoint } from '../net/directory';

const KEY = 'viajecito.settings.v1';
const TRIPS = 'viajecito.trips.v1';
const REPORTS = 'viajecito.reports.v1';

export const DEFAULTS = {
  displayName: '',
  mode: 'rider', // 'rider' | 'driver'
  driverEnabled: false, // set ONLY by setDriverEnabled(), after the driver verification is complete
  defaultPayMethod: 2, // rider: how I prefer to pay: always a method paid before the trip (2 transfer; card is not built yet)
  wallet: { address: null }, // rider: the address digital-dollar payments are made from (not built yet)
  acceptedMethods: [1, 2], // DRIVER ONLY: what I accept to be paid with
  payTo: '', // DRIVER ONLY: the alias/CBU/CVU riders transfer to
  prepayPct: 0, // DRIVER ONLY: how much of the fare every rider must pay in advance (0 = nothing)
  savedPlaces: [],
  pinnedRelays: [],
  contacts: [],
  autoLockSeconds: 60,
  biometrics: true,
  onlineRoutes: true, // ask a route server over the phone's internet when there is no road pack on the phone (it learns the two points)
};
/** Fields that only exist for somebody who can collect payments. */
export const DRIVER_ONLY = ['acceptedMethods', 'payTo', 'prepayPct'];

const HEX64 = /^[0-9a-f]{64}$/;
const isPlace = (p) =>
  p &&
  typeof p.label === 'string' &&
  p.label.length >= 1 &&
  p.label.length <= 40 &&
  Number.isFinite(p.lat) &&
  Math.abs(p.lat) <= 90 &&
  Number.isFinite(p.lng) &&
  Math.abs(p.lng) <= 180;
const isMethodList = (l) =>
  Array.isArray(l) &&
  l.length >= 1 &&
  l.every((m) => [1, 2, 3].includes(m)) &&
  new Set(l).size === l.length;

const RULES = {
  displayName: (v) => typeof v === 'string' && v.length <= 60,
  mode: (v) => v === 'rider' || v === 'driver',
  defaultPayMethod: (v) => [1, 2, 3].includes(v),
  wallet: (v) => v && (v.address === null || /^0x[0-9a-fA-F]{40}$/.test(v.address)),
  acceptedMethods: isMethodList,
  payTo: (v) =>
    v === '' || (typeof v === 'string' && (/^[A-Za-z0-9._-]{6,40}$/.test(v) || /^\d{22}$/.test(v))),
  prepayPct: (v) => Number.isInteger(v) && v >= 0 && v <= 100,
  savedPlaces: (v) => Array.isArray(v) && v.length <= 20 && v.every(isPlace),
  pinnedRelays: (v) =>
    Array.isArray(v) &&
    v.length <= 10 &&
    v.every(
      (r) => isAllowedRelayEndpoint(r.endpoint) && (r.operator == null || HEX64.test(r.operator)),
    ),
  contacts: (v) =>
    Array.isArray(v) &&
    v.length <= 5 &&
    v.every(
      (c) =>
        typeof c.name === 'string' &&
        c.name.length >= 1 &&
        c.name.length <= 40 &&
        /^\+\d{10,15}$/.test(c.phone),
    ),
  autoLockSeconds: (v) => [15, 60, 300, 900].includes(v),
  biometrics: (v) => typeof v === 'boolean',
  onlineRoutes: (v) => typeof v === 'boolean',
};

export class AppStorage {
  constructor(store) {
    this.store = store;
  }

  async settings() {
    try {
      return { ...DEFAULTS, ...(JSON.parse((await this.store.get(KEY)) ?? '{}') ?? {}) };
    } catch {
      return { ...DEFAULTS }; // corrupted storage: defaults, never a crash
    }
  }

  /** @returns {Promise<{ok:true, settings:object} | {ok:false, errors:string[]}>} nothing is saved unless EVERYTHING in the patch is valid */
  async update(patch) {
    const cur = await this.settings();
    const errors = [];
    for (const [k, v] of Object.entries(patch)) {
      if (k === 'driverEnabled') errors.push('FORBIDDEN_FIELD:driverEnabled');
      else if (!(k in RULES)) errors.push(`UNKNOWN_FIELD:${k}`);
      else if (DRIVER_ONLY.includes(k) && !cur.driverEnabled)
        errors.push(`NOT_A_DRIVER:${k}`); // a passenger cannot set up collecting money
      else if (k === 'mode' && v === 'driver' && !cur.driverEnabled)
        errors.push('DRIVER_NOT_ENABLED');
      else if (!RULES[k](v)) errors.push(`INVALID:${k}`);
    }
    if (errors.length) return { ok: false, errors };
    const next = { ...cur, ...patch };
    await this.store.set(KEY, JSON.stringify(next));
    return { ok: true, settings: next };
  }

  /** Called by the driver verification flow once the checks passed for the licence and vehicle. Turning it off clears everything a passenger may not have. */
  async setDriverEnabled(enabled) {
    const cur = await this.settings();
    const next = enabled
      ? { ...cur, driverEnabled: true }
      : {
          ...cur,
          driverEnabled: false,
          mode: 'rider',
          acceptedMethods: DEFAULTS.acceptedMethods,
          payTo: '',
          prepayPct: DEFAULTS.prepayPct,
        };
    await this.store.set(KEY, JSON.stringify(next));
    return next;
  }

  /** Signed impersonation reports (hex) waiting to be handed to the naming nodes. Kept on this phone only until then. */
  async pendingReports() {
    try {
      return JSON.parse((await this.store.get(REPORTS)) ?? '[]');
    } catch {
      return [];
    }
  }
  async queueReport(hex) {
    const list = [...(await this.pendingReports()), hex].slice(-50);
    await this.store.set(REPORTS, JSON.stringify(list));
  }

  async trips() {
    try {
      return JSON.parse((await this.store.get(TRIPS)) ?? '[]');
    } catch {
      return [];
    }
  }

  /** A short summary only (never identity data, never the record). The full record needs encrypted storage (SAF-033). */
  async addTrip(summary) {
    const list = [summary, ...(await this.trips())].slice(0, 100);
    await this.store.set(TRIPS, JSON.stringify(list));
  }
}
