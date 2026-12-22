/**
 * A Carrier is a dumb pipe between neighbouring devices: it moves opaque bytes and reports who is
 * connected. It never needs to understand, store or be trusted with anything. Real carriers (open
 * relays, WebRTC, Bluetooth/Wi-Fi Direct, LAN) implement this same interface:
 *
 *   addr                          opaque address of this device
 *   neighbors() => addr[]         currently connected devices
 *   broadcast(bytes)              send to every neighbour
 *   send(toAddr, bytes)           send to one neighbour (reliable, ordered)
 *   onMessage(fn(bytes, from))    incoming bytes
 *   onPeerUp(fn(addr))            a neighbour connected
 *   onPeerGone(fn(addr))          a neighbour disconnected
 *   leave()                       disconnect
 *
 * Multi-hop delivery is NOT the carrier's job: see mesh.js.
 */

/**
 * In-memory network for tests and simulation. Delivery is explicit (`flush`) so tests are deterministic.
 * `fullMesh: true` (default) connects everybody to everybody; use `false` plus `connect()` for topologies.
 */
export class MemoryHub {
  constructor({ fullMesh = true } = {}) {
    this.fullMesh = fullMesh;
    this.peers = new Map();
    this.queue = [];
    this.taps = [];
  }

  /** Observe every byte on the "wire" (what a malicious relay would see): fn(bytes, from, to). */
  tap(fn) {
    this.taps.push(fn);
  }

  join(addr) {
    const hub = this;
    const h = { message: [], gone: [], up: [], neighbors: new Set() };
    const carrier = {
      addr,
      neighbors: () => [...h.neighbors],
      broadcast(bytes) {
        for (const n of h.neighbors) hub._enqueue(addr, n, bytes);
      },
      send(to, bytes) {
        if (h.neighbors.has(to)) hub._enqueue(addr, to, bytes);
      },
      onMessage: (fn) => h.message.push(fn),
      onPeerGone: (fn) => h.gone.push(fn),
      onPeerUp: (fn) => h.up.push(fn),
      leave() {
        for (const n of [...h.neighbors]) hub.disconnect(addr, n);
        hub.peers.delete(addr);
      },
    };
    this.peers.set(addr, h);
    if (this.fullMesh)
      for (const other of this.peers.keys()) if (other !== addr) this.connect(addr, other);
    return carrier;
  }

  connect(a, b) {
    const [pa, pb] = [this.peers.get(a), this.peers.get(b)];
    if (!pa || !pb || pa.neighbors.has(b)) return;
    pa.neighbors.add(b);
    pb.neighbors.add(a);
    pa.up.forEach((fn) => fn(b));
    pb.up.forEach((fn) => fn(a));
  }

  disconnect(a, b) {
    const [pa, pb] = [this.peers.get(a), this.peers.get(b)];
    if (!pa || !pb || !pa.neighbors.has(b)) return;
    pa.neighbors.delete(b);
    pb.neighbors.delete(a);
    pa.gone.forEach((fn) => fn(b));
    pb.gone.forEach((fn) => fn(a));
  }

  _enqueue(from, to, bytes) {
    const copy = Uint8Array.from(bytes);
    this.taps.forEach((t) => t(copy, from, to));
    this.queue.push({ from, to, bytes: copy });
  }

  flush(maxRounds = 10000) {
    for (let i = 0; i < maxRounds && this.queue.length; i++) {
      const { from, to, bytes } = this.queue.shift();
      const p = this.peers.get(to);
      if (p && p.neighbors.has(from)) p.message.forEach((fn) => fn(bytes, from));
    }
  }
}
