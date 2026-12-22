/** In-memory sockets and a tiny network of relays, for deterministic tests. Not used by the app. */

export class MemoryNet {
  constructor() {
    this.queue = [];
    this.relays = new Map(); // url -> { hub, conns:Set }
    this.taps = [];
  }

  listen(url, hub) {
    this.relays.set(url, { hub, conns: new Set(), up: true });
  }

  /** Simulate a relay going down: every connection drops and new ones are refused. */
  kill(url) {
    const r = this.relays.get(url);
    if (!r) return;
    r.up = false;
    for (const close of [...r.conns]) close();
  }

  /** Observe every byte a relay sees (what a hostile relay operator would log). */
  tap(fn) {
    this.taps.push(fn);
  }

  connect(url) {
    const relay = this.relays.get(url);
    const client = { onopen: null, onmessage: null, onclose: null, onerror: null };
    if (!relay || !relay.up) {
      this.queue.push(() => {
        client.onerror?.();
        client.onclose?.();
      });
      client.send = () => {};
      client.close = () => {};
      return client;
    }
    let open = true;
    let handler;
    const closeBoth = () => {
      if (!open) return;
      open = false;
      relay.conns.delete(closeBoth);
      this.queue.push(() => {
        handler.closed();
        client.onclose?.();
      });
    };
    const server = {
      send: (bytes) => {
        if (!open) return;
        const copy = Uint8Array.from(bytes);
        this.taps.forEach((t) => t(copy, 'relay->phone'));
        this.queue.push(() => open && client.onmessage?.(copy));
      },
      close: closeBoth,
    };
    handler = relay.hub.accept(server);
    relay.conns.add(closeBoth);
    client.send = (bytes) => {
      if (!open) return;
      const copy = Uint8Array.from(bytes);
      this.taps.forEach((t) => t(copy, 'phone->relay'));
      this.queue.push(() => open && handler.receive(copy));
    };
    client.close = closeBoth;
    this.queue.push(() => client.onopen?.());
    return client;
  }

  flush(max = 100_000) {
    for (let i = 0; i < max && this.queue.length; i++) this.queue.shift()();
  }
}
