/**
 * Keeps the phone connected through several independent relays at once, replacing any that fail. It owns the MultiCarrier that the
 * mesh router and the trip protocol run on.
 */
import { fromHex, toHex } from '../p2p/bytes';
import { MultiCarrier } from './multiCarrier';
import { RelayCarrier } from './relayCarrier';
import { selectRelays } from './directory';

export class RelaySet {
  /**
   * @param {Object} o
   * @param {Uint8Array} o.id  our per-session id, shared by every relay connection
   * @param {number} o.role
   * @param {number[]} o.cells
   * @param {(url:string)=>object} o.openSocket
   * @param {()=>{operator:string|null, endpoint:string, source:string}[]} o.candidates  evaluated every time, so new gossip is picked up
   * @param {()=>number} o.nowSec
   * @param {()=>number} o.rand
   */
  constructor({
    id,
    role,
    cells,
    openSocket,
    candidates,
    nowSec,
    rand,
    count = 3,
    allowLocalDev = false,
  }) {
    Object.assign(this, {
      id,
      role,
      cells,
      openSocket,
      candidates,
      nowSec,
      rand,
      count,
      allowLocalDev,
    });
    this.multi = new MultiCarrier(toHex(id));
    this.live = new Map(); // endpoint -> carrier
    this.failures = new Map();
    this.degraded = true;
    this.onStatus = () => {};
  }

  /** Connect up to `count` relays. Call again any time (every minute, after a failure, when gossip delivers new relays). */
  fill() {
    const need = this.count - this.live.size;
    if (need <= 0) return;
    const { chosen } = selectRelays({
      candidates: this.candidates(),
      count: need,
      exclude: new Set(this.live.keys()),
      failures: this.failures,
      nowSec: this.nowSec(),
      rand: this.rand,
      allowLocalDev: this.allowLocalDev,
    });
    for (const c of chosen) this._connect(c);
    this._status();
  }

  _connect(c) {
    const carrier = new RelayCarrier({
      url: c.endpoint,
      openSocket: this.openSocket,
      id: this.id,
      role: this.role,
      cells: this.cells,
      expectedRelayPub: c.operator ? fromHex(c.operator) : null, // pin the KEY when it is known
    });
    carrier.operator = c.operator;
    this.live.set(c.endpoint, carrier);
    this.multi.add(carrier);
    carrier.onClose(() => {
      this.live.delete(c.endpoint);
      this.multi.remove(carrier);
      const f = this.failures.get(c.endpoint) ?? { count: 0, lastAt: 0 };
      this.failures.set(c.endpoint, { count: f.count + 1, lastAt: this.nowSec() });
      this.fill(); // replace it right away with another independent relay, if there is one
    });
  }

  _status() {
    const ready = [...this.live.values()].filter((c) => c.ready);
    const operators = new Set([...this.live.values()].map((c) => c.operator ?? c.url));
    this.degraded = operators.size < 2;
    this.onStatus({ relays: this.live.size, ready: ready.length, degraded: this.degraded });
  }

  status() {
    this._status();
    return { relays: this.live.size, degraded: this.degraded, endpoints: [...this.live.keys()] };
  }

  leave() {
    this.count = 0;
    this.multi.leave();
  }
}
