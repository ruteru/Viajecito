/**
 * Client side of a relay connection, shaped as a Carrier (see p2p/network.js) so the mesh router, the admission handshake
 * and the whole trip protocol run over it unchanged. Its "neighbours" are the phones the relay introduced us to.
 *
 * Authenticity is by KEY: if `expectedRelayPub` is given, the relay must prove it holds that key (the HELLO signature over our
 * id). A hostile DNS answer, a hijacked domain or a man in the middle can point us at the wrong server, but cannot pass this.
 */
import { equalBytes, toHex } from '../p2p/bytes';
import { verify } from '../p2p/crypto';
import {
  ID_BYTES,
  R_FROM,
  R_GONE,
  R_HELLO,
  R_PEERS,
  encodeCast,
  encodeJoin,
  encodeSend,
  helloMessage,
} from './relayProtocol';

const toBytes = (d) => (d instanceof Uint8Array ? d : new Uint8Array(d));

export class RelayCarrier {
  /**
   * @param {Object} o
   * @param {string} o.url  the relay's locator (a name or an address: only a hint, never trusted)
   * @param {(url:string)=>{send:Function, close:Function, onopen:any, onmessage:any, onclose:any, onerror:any}} o.openSocket
   * @param {Uint8Array} o.id  our 16 random bytes for this session (the same on every relay we use)
   * @param {number} o.role  ROLE.CALLER | ROLE.LISTENER
   * @param {number[]} o.cells
   * @param {Uint8Array|null} [o.expectedRelayPub]
   */
  constructor({ url, openSocket, id, role, cells, expectedRelayPub = null, maxQueue = 64 }) {
    Object.assign(this, { url, id, role, cells, expectedRelayPub, maxQueue });
    this.addr = toHex(id);
    this.peers = new Set();
    this.ready = false;
    this.closed = false;
    this.relayKey = null;
    this.queue = [];
    this.h = { message: [], up: [], gone: [], close: [] };

    const sock = openSocket(url);
    this.sock = sock;
    sock.onopen = () => sock.send(encodeJoin({ id, role, cells }));
    sock.onmessage = (d) => this._onData(toBytes(d));
    sock.onclose = () => this._end('CLOSED');
    sock.onerror = () => this._end('ERROR');
  }

  // ---- Carrier interface ------------------------------------------------------------------------------------
  neighbors() {
    return [...this.peers];
  }
  onMessage(fn) {
    this.h.message.push(fn);
  }
  onPeerUp(fn) {
    this.h.up.push(fn);
  }
  onPeerGone(fn) {
    this.h.gone.push(fn);
  }
  /** fn(reason) when this relay connection ends or is refused (reason: CLOSED, ERROR, RELAY_KEY_MISMATCH, BAD_HELLO). */
  onClose(fn) {
    this.h.close.push(fn);
  }
  send(to, bytes) {
    if (this.peers.has(to))
      this._out(encodeSend(Uint8Array.from(to.match(/../g).map((x) => parseInt(x, 16))), bytes));
  }
  broadcast(bytes) {
    this._out(encodeCast(bytes));
  }
  leave() {
    try {
      this.sock.close();
    } catch {
      /* already closed */
    }
    this._end('CLOSED');
  }

  // ---- internals ---------------------------------------------------------------------------------------------
  _out(bytes) {
    if (this.closed) return;
    if (!this.ready) {
      if (this.queue.length < this.maxQueue) this.queue.push(bytes);
      return;
    }
    try {
      this.sock.send(bytes);
    } catch {
      this._end('ERROR');
    }
  }

  _end(reason) {
    if (this.closed) return;
    this.closed = true;
    for (const p of [...this.peers]) this.h.gone.forEach((fn) => fn(p));
    this.peers.clear();
    this.h.close.forEach((fn) => fn(reason));
  }

  _refuse(reason) {
    try {
      this.sock.close();
    } catch {
      /* already closed */
    }
    this._end(reason);
  }

  _onData(b) {
    try {
      if (!this.ready) {
        if (b[0] !== R_HELLO) return;
        if (b.length !== 1 + 32 + 64) return this._refuse('BAD_HELLO');
        const pub = b.slice(1, 33);
        if (!verify(pub, helloMessage(this.id), b.slice(33))) return this._refuse('BAD_HELLO');
        if (this.expectedRelayPub && !equalBytes(pub, this.expectedRelayPub))
          return this._refuse('RELAY_KEY_MISMATCH');
        this.relayKey = toHex(pub);
        this.ready = true;
        const q = this.queue;
        this.queue = [];
        q.forEach((m) => this._out(m));
        return;
      }
      switch (b[0]) {
        case R_PEERS: {
          for (let i = 0; i < b[1]; i++) {
            const id = toHex(b.slice(2 + i * ID_BYTES, 2 + (i + 1) * ID_BYTES));
            if (id.length === ID_BYTES * 2 && !this.peers.has(id) && id !== this.addr) {
              this.peers.add(id);
              this.h.up.forEach((fn) => fn(id));
            }
          }
          return;
        }
        case R_GONE: {
          const id = toHex(b.slice(1, 1 + ID_BYTES));
          if (this.peers.delete(id)) this.h.gone.forEach((fn) => fn(id));
          return;
        }
        case R_FROM: {
          const from = toHex(b.slice(1, 1 + ID_BYTES));
          const payload = b.slice(1 + ID_BYTES);
          // only from peers we were told about; an empty frame is a knock (an introduction), not a message
          if (this.peers.has(from) && payload.length > 0)
            this.h.message.forEach((fn) => fn(payload, from));
          return;
        }
        default:
      }
    } catch {
      /* malformed relay frame: ignore */
    }
  }
}
