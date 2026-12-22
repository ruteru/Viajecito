/**
 * Several carriers (relays, later Bluetooth or LAN) presented as ONE carrier. This is what makes the infrastructure plural:
 * the phone is connected through, say, three independent relays at once, a peer reachable through any of them is one neighbour,
 * and losing a relay loses nothing as long as another still reaches the peer.
 *
 * All parts must use the same `addr` (our per-session id) so that the address a peer sees for us does not depend on the route.
 */
export class MultiCarrier {
  constructor(addr) {
    this.addr = addr;
    this.parts = [];
    this.routes = new Map(); // peer -> Set(part that can reach it)
    this.h = { message: [], up: [], gone: [] };
  }

  add(part) {
    if (this.parts.includes(part)) return;
    this.parts.push(part);
    part.onMessage((bytes, from) => this.h.message.forEach((fn) => fn(bytes, from)));
    part.onPeerUp((p) => this._up(part, p));
    part.onPeerGone((p) => this._down(part, p));
    for (const p of part.neighbors()) this._up(part, p);
  }

  remove(part) {
    this.parts = this.parts.filter((x) => x !== part);
    for (const p of [...this.routes.keys()]) this._down(part, p);
  }

  _up(part, p) {
    const set = this.routes.get(p) ?? new Set();
    const first = set.size === 0;
    set.add(part);
    this.routes.set(p, set);
    if (first) this.h.up.forEach((fn) => fn(p));
    // A second route to the same peer: knock on it once (an empty frame). Relays introduce a listener to a caller only when the
    // caller speaks, so without this the peer would know us through ONE relay only and lose us when that relay fails.
    else part.send(p, new Uint8Array(0));
  }

  _down(part, p) {
    const set = this.routes.get(p);
    if (!set || !set.delete(part)) return;
    if (set.size === 0) {
      this.routes.delete(p);
      this.h.gone.forEach((fn) => fn(p));
    }
  }

  neighbors() {
    return [...this.routes.keys()];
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
  send(to, bytes) {
    const set = this.routes.get(to);
    if (set) for (const part of set) return part.send(to, bytes); // the first route that is alive
  }
  broadcast(bytes) {
    this.parts.forEach((p) => p.broadcast(bytes));
  }
  leave() {
    [...this.parts].forEach((p) => p.leave());
  }
}
