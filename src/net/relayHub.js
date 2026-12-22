/**
 * The relay's logic, with no sockets in it (a WebSocket adapter lives in wsServer.js), so it is deterministic to test.
 *
 * What a relay can do to you: see your IP, which cells you listen in and when you talk (METADATA), and drop or delay frames.
 * What it cannot do: read a trip, forge an identity, change a frame without detection, ban you from the network or decide
 * anything. Run several, from different people.
 */
import { toHex } from '../p2p/bytes';
import { sign } from '../p2p/crypto';
import {
  C_CAST,
  C_JOIN,
  C_SEND,
  ID_BYTES,
  MAX_FRAME,
  MAX_KNOWN,
  MAX_VISIBLE,
  R_HELLO,
  ROLE,
  decodeJoin,
  encodeFrom,
  encodeGone,
  encodePeers,
  helloMessage,
} from './relayProtocol';
import { concat } from '../p2p/bytes';

const intersects = (a, b) => {
  for (const x of a) if (b.has(x)) return true;
  return false;
};

export class RelayHub {
  /**
   * @param {{identity:{seed:Uint8Array,pub:Uint8Array}, nowMs?:()=>number, limits?:object}} o
   */
  constructor({ identity, nowMs = () => Date.now(), limits = {} }) {
    this.identity = identity;
    this.nowMs = nowMs;
    this.limits = { maxClients: 10_000, burst: 120, perSecond: 60, maxStrikes: 20, ...limits };
    this.clients = new Map(); // idHex -> client
    this.stats = { dropped: 0, forwarded: 0, rejected: 0 };
  }

  /** @param {{send:(b:Uint8Array)=>void, close:()=>void}} socket @returns {{receive:(b:Uint8Array)=>void, closed:()=>void}} */
  accept(socket) {
    const st = { socket, client: null, tokens: this.limits.burst, at: this.nowMs(), strikes: 0 };
    return { receive: (bytes) => this._receive(st, bytes), closed: () => this._drop(st) };
  }

  _reject(st) {
    this.stats.rejected++;
    try {
      st.socket.close();
    } catch {
      /* already closed */
    }
    this._drop(st);
  }

  _allow(st) {
    const now = this.nowMs();
    st.tokens = Math.min(
      this.limits.burst,
      st.tokens + ((now - st.at) / 1000) * this.limits.perSecond,
    );
    st.at = now;
    if (st.tokens < 1) {
      this.stats.dropped++;
      if (++st.strikes > this.limits.maxStrikes) this._reject(st); // a client that keeps flooding is disconnected
      return false;
    }
    st.tokens -= 1;
    return true;
  }

  _receive(st, bytes) {
    try {
      if (!(bytes instanceof Uint8Array) || bytes.length === 0 || bytes.length > MAX_FRAME)
        return this._reject(st);
      if (!this._allow(st)) return;
      if (!st.client) return bytes[0] === C_JOIN ? this._join(st, bytes) : this._reject(st); // the first frame must be a JOIN
      if (bytes[0] === C_SEND) return this._send(st.client, bytes);
      if (bytes[0] === C_CAST) return this._cast(st.client, bytes.slice(1));
      this.stats.dropped++; // anything else is ignored
    } catch {
      this.stats.dropped++;
    }
  }

  _out(client, bytes) {
    try {
      client.socket.send(bytes);
    } catch {
      /* the socket is going away; its close handler cleans up */
    }
  }

  _join(st, bytes) {
    const j = decodeJoin(bytes);
    if (!j) return this._reject(st);
    const idHex = toHex(j.id);
    if (this.clients.size >= this.limits.maxClients || this.clients.has(idHex))
      return this._reject(st);
    const c = {
      id: j.id,
      idHex,
      socket: st.socket,
      role: j.role,
      cells: new Set(j.cells),
      sees: new Set(),
    };
    st.client = c;
    this.clients.set(idHex, c);
    // Prove WHICH relay this is by key, so DNS (or anything else) pointing here by mistake or by attack cannot impersonate it.
    this._out(
      c,
      concat(Uint8Array.of(R_HELLO), this.identity.pub, sign(this.identity, helloMessage(j.id))),
    );

    const shown = [];
    for (const other of this.clients.values()) {
      if (other === c || !intersects(other.cells, c.cells)) continue;
      if (c.role === ROLE.CALLER && other.role === ROLE.LISTENER && c.sees.size < MAX_VISIBLE) {
        c.sees.add(other.idHex);
        shown.push(other.id);
      } else if (
        c.role === ROLE.LISTENER &&
        other.role === ROLE.CALLER &&
        other.sees.size < MAX_VISIBLE
      ) {
        other.sees.add(c.idHex); // a caller already here now sees the new listener
        this._out(other, encodePeers([c.id]));
      }
    }
    if (shown.length) this._out(c, encodePeers(shown));
  }

  /** Make `target` aware of `sender` before delivering, so every frame comes from a peer it has been told about. */
  _introduce(sender, target) {
    if (target.sees.has(sender.idHex)) return true;
    if (target.sees.size >= MAX_KNOWN) return false;
    target.sees.add(sender.idHex);
    this._out(target, encodePeers([sender.id]));
    return true;
  }

  _deliver(sender, target, payload) {
    if (!this._introduce(sender, target)) return void this.stats.dropped++;
    this._out(target, encodeFrom(sender.id, payload));
    this.stats.forwarded++;
  }

  _send(sender, bytes) {
    if (bytes.length < 1 + ID_BYTES) return void this.stats.dropped++;
    const target = this.clients.get(toHex(bytes.slice(1, 1 + ID_BYTES)));
    if (!target || target === sender) return void this.stats.dropped++;
    const related =
      sender.sees.has(target.idHex) ||
      target.sees.has(sender.idHex) ||
      (sender.role === ROLE.CALLER &&
        target.role === ROLE.LISTENER &&
        intersects(sender.cells, target.cells));
    if (!related) return void this.stats.dropped++; // ids are random and unguessable; unrelated phones cannot reach each other
    this._deliver(sender, target, bytes.slice(1 + ID_BYTES));
  }

  _cast(sender, payload) {
    for (const idHex of sender.sees) {
      const target = this.clients.get(idHex);
      if (target) this._deliver(sender, target, payload);
    }
  }

  _drop(st) {
    const c = st.client;
    if (!c) return;
    st.client = null;
    this.clients.delete(c.idHex);
    for (const other of this.clients.values()) {
      if (other.sees.delete(c.idHex)) this._out(other, encodeGone(c.id));
    }
  }
}
