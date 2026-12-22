/**
 * The ONLY data that every phone stores and gossips: small, signed, and free of personal data.
 *
 *   RELAY_INFO  a relay operator announces where its relay can be reached (docs/NETWORK.md).
 *
 * Nothing about people is public: no bans, no accusations, no lists of who is "good". A report of a wrong person, car or plate goes to
 * the naming committee, which publishes a warning only when independent people reported the same thing (docs/REPUTATION.md). Public
 * accusations by a single party are a defamation and harassment vector. See docs/DATA_CLASSIFICATION.md.
 */
import { Reader, Writer, concat, toHex, utf8 } from './bytes';
import { hash, sign, verify } from './crypto';
import { T_PUB, daysToIso, isoToDays } from './codec';

export const PUB_KIND = { RELAY_INFO: 1 };
/** A relay announcement must be refreshed this often, so relays that disappeared stop being listed. */
export const RELAY_TTL_DAYS = 30;

export const MAX_ITEMS = 2000;
export const MAX_PER_SIGNER = 100;
export const ITEM_ID_BYTES = 8;

export const itemId = (frame) => hash(frame).slice(0, ITEM_ID_BYTES);

const relayMsg = (pub, endpoint, region, day) =>
  concat(utf8('RLY'), pub, new Writer().str(endpoint).str(region).u16(day).finish());

/**
 * A relay operator announces where its relay can be reached. The operator key is the relay's own identity key: phones pin it,
 * so the endpoint (a name or an address) is only a locator and DNS never has to be trusted.
 */
export function buildRelayInfo(operator, endpoint, region, issuedIso) {
  const day = isoToDays(issuedIso);
  return new Writer()
    .u8(T_PUB)
    .u8(PUB_KIND.RELAY_INFO)
    .raw(operator.pub)
    .str(endpoint)
    .str(region)
    .u16(day)
    .raw(sign(operator, relayMsg(operator.pub, endpoint, region, day)))
    .finish();
}

/** Returns a parsed, signature-checked item or null. Never throws. */
export function parsePublicItem(frame) {
  try {
    const r = new Reader(frame);
    if (r.u8() !== T_PUB) return null;
    const kind = r.u8();
    if (kind === PUB_KIND.RELAY_INFO) {
      const signer = r.raw(32);
      const endpoint = r.str(120);
      const region = r.str(24);
      const day = r.u16();
      const sig = r.raw(64);
      r.end();
      if (!verify(signer, relayMsg(signer, endpoint, region, day), sig)) return null;
      return { kind, signer: toHex(signer), endpoint, region, day };
    }
    return null;
  } catch {
    return null;
  }
}

export class PublicStore {
  /** @param {()=>number} [nowSec] */
  constructor(nowSec = () => Math.floor(Date.now() / 1000)) {
    this.nowSec = nowSec;
    this.items = new Map(); // idHex -> { frame, item }
    this.lastUpdatedAt = 0;
  }

  todayDays() {
    return Math.floor(this.nowSec() / 86_400) - 18_262;
  }

  /** @returns {'new'|'dup'|'invalid'} */
  add(frame) {
    const item = parsePublicItem(frame);
    if (!item) return 'invalid';
    if (item.day > this.todayDays() + 1) return 'invalid'; // from the future
    const id = toHex(itemId(frame));
    if (this.items.has(id)) return 'dup';

    if (item.kind === PUB_KIND.RELAY_INFO) {
      for (const [k, v] of this.items) {
        if (
          v.item.kind === item.kind &&
          v.item.signer === item.signer &&
          v.item.endpoint === item.endpoint
        ) {
          if (v.item.day >= item.day) return 'dup'; // newest announcement per (operator, endpoint)
          this.items.delete(k);
        }
      }
    }
    let mine = 0;
    for (const v of this.items.values()) if (v.item.signer === item.signer) mine++;
    if (mine >= MAX_PER_SIGNER) return 'invalid'; // one signer cannot flood everyone's storage
    if (this.items.size >= MAX_ITEMS) this.items.delete(this.items.keys().next().value);

    this.items.set(id, { frame, item });
    this.lastUpdatedAt = this.nowSec();
    return 'new';
  }

  ids() {
    return [...this.items.keys()];
  }
  frame(idHex) {
    return this.items.get(idHex)?.frame;
  }
  has(idHex) {
    return this.items.has(idHex);
  }

  /** Relays announced in the last RELAY_TTL_DAYS. Endpoints still have to pass `isAllowedRelayEndpoint` before use. */
  relays() {
    const today = this.todayDays();
    return [...this.items.values()]
      .filter((v) => v.item.kind === PUB_KIND.RELAY_INFO && v.item.day >= today - RELAY_TTL_DAYS)
      .map((v) => ({
        operator: v.item.signer,
        endpoint: v.item.endpoint,
        region: v.item.region,
        since: daysToIso(v.item.day),
      }));
  }
}
