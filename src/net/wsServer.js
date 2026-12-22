/**
 * WebSocket adapters. The server side runs in Node (scripts/relay.js and tests, with the `ws` package); the client side takes any
 * WebSocket implementation (React Native's global one on a phone) and normalises it to the small socket interface RelayCarrier uses.
 */
import { MAX_FRAME } from './relayProtocol';
import { assertRealNetworkAllowed } from './policy';

export const WS_OPTIONS = { maxPayload: MAX_FRAME };

export function attachRelay(wss, hub) {
  wss.on('connection', (ws) => {
    const h = hub.accept({ send: (b) => ws.send(b), close: () => ws.close() });
    ws.on('message', (d) => h.receive(new Uint8Array(d)));
    ws.on('close', () => h.closed());
    ws.on('error', () => h.closed());
  });
}

export const wsClientSocket = (WebSocketImpl) => (url) => {
  assertRealNetworkAllowed(); // a development build never opens a connection
  const ws = new WebSocketImpl(url);
  ws.binaryType = 'arraybuffer';
  const sock = {
    send: (b) => ws.send(b),
    close: () => ws.close(),
    onopen: null,
    onmessage: null,
    onclose: null,
    onerror: null,
  };
  ws.onopen = () => sock.onopen?.();
  ws.onmessage = (e) =>
    sock.onmessage?.(e.data instanceof Uint8Array ? e.data : new Uint8Array(e.data));
  ws.onclose = () => sock.onclose?.();
  ws.onerror = () => sock.onerror?.();
  return sock;
};
