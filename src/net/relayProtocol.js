/**
 * The wire format between a phone and a RELAY. A relay is a dumb pipe with rooms: it forwards opaque bytes between phones
 * that share an area cell. It never parses what it forwards, holds no accounts and decides nothing: everything that matters
 * (who may trade, who is who, what a trip is) is verified by the phones, end to end.
 *
 *   phone -> relay   JOIN(id, role, cells)   SEND(to, payload)   CAST(payload)
 *   relay -> phone   HELLO(relayKey, proof)  PEERS(ids)          GONE(id)        FROM(from, payload)
 *
 * Roles: a CALLER (a rider) sees the LISTENERS (drivers on duty) of its cell. A listener learns about a caller only when that
 * caller first talks to it, so drivers are not flooded with every rider's presence and riders cannot see each other at all.
 */
import { Reader, Writer, concat, utf8 } from '../p2p/bytes';
import { cellIsValid } from './cells';

export const C_JOIN = 0x50;
export const C_SEND = 0x51;
export const C_CAST = 0x52;
export const R_HELLO = 0x60;
export const R_PEERS = 0x61;
export const R_GONE = 0x62;
export const R_FROM = 0x63;

export const ROLE = { CALLER: 1, LISTENER: 2 };
export const ID_BYTES = 16;
export const MAX_CELLS = 9;
export const MAX_FRAME = 70_000;
export const MAX_VISIBLE = 64; // what a caller is shown
export const MAX_KNOWN = 256; // what a listener may accumulate

/** What the relay signs so a phone can pin the relay's KEY instead of trusting a name (DNS) to reach the right server. */
export const helloMessage = (id) => concat(utf8('viajecito/relay/hello/v1'), id);

export const encodeJoin = ({ id, role, cells }) => {
  const w = new Writer().u8(C_JOIN).raw(id).u8(role).u8(cells.length);
  for (const c of cells) w.u32(c);
  return w.finish();
};

/** @returns {{id:Uint8Array, role:number, cells:number[]} | null} */
export function decodeJoin(bytes) {
  try {
    const r = new Reader(bytes);
    if (r.u8() !== C_JOIN) return null;
    const id = r.raw(ID_BYTES);
    const role = r.u8();
    const n = r.u8();
    if (!Object.values(ROLE).includes(role) || n < 1 || n > MAX_CELLS) return null;
    const cells = [];
    for (let i = 0; i < n; i++) cells.push(r.u32());
    r.end();
    if (new Set(cells).size !== n || !cells.every(cellIsValid)) return null;
    return { id, role, cells };
  } catch {
    return null;
  }
}

export const encodeSend = (to, payload) => concat(Uint8Array.of(C_SEND), to, payload);
export const encodeCast = (payload) => concat(Uint8Array.of(C_CAST), payload);
export const encodeFrom = (from, payload) => concat(Uint8Array.of(R_FROM), from, payload);
export const encodePeers = (ids) => concat(Uint8Array.of(R_PEERS, ids.length), ...ids);
export const encodeGone = (id) => concat(Uint8Array.of(R_GONE), id);
