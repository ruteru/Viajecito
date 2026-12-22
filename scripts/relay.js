/* eslint-disable no-console */
/**
 * A reference RELAY: a dumb byte pipe with rooms per area cell (see docs/NETWORK.md). Anyone can run one. It holds no accounts, no
 * data and no authority: it cannot read trips, forge identities or ban anybody. It sees IP addresses, cell numbers, timing and frame sizes.
 *
 *   npm run relay -- --key relay.key --port 8080 [--announce wss://relay.example.org --region AMBA]
 *
 * It speaks plain WebSocket: put a TLS terminator (Caddy, nginx) in front of it so phones reach it as wss://.
 * The key file is the relay's identity. Back it up and never commit it (CI fails if a *.key file is tracked).
 */
const fs = require('fs');
const { randomBytes } = require('crypto');
const { WebSocketServer } = require('ws');
const { identityFromSeed } = require('../src/p2p/crypto');
const { toHex, fromHex } = require('../src/p2p/bytes');
const { buildRelayInfo } = require('../src/p2p/publicStore');
const { RelayHub } = require('../src/net/relayHub');
const { attachRelay, WS_OPTIONS } = require('../src/net/wsServer');

const args = process.argv.slice(2);
const opt = (n, d) => {
  const i = args.indexOf(`--${n}`);
  return i >= 0 ? args[i + 1] : d;
};

const keyFile = opt('key', 'relay.key');
if (!fs.existsSync(keyFile))
  fs.writeFileSync(keyFile, `${toHex(new Uint8Array(randomBytes(32)))}\n`, { mode: 0o600 });
const identity = identityFromSeed(fromHex(fs.readFileSync(keyFile, 'utf8').trim()));
const port = Number(opt('port', '8080'));

const wss = new WebSocketServer({ port, host: opt('host', '0.0.0.0'), ...WS_OPTIONS });
const hub = new RelayHub({ identity });
attachRelay(wss, hub);

console.log(`relay key (the identity phones pin): ${toHex(identity.pub)}`);
console.log(`listening on ws://${opt('host', '0.0.0.0')}:${port}  (put TLS in front of it)`);

const endpoint = opt('announce');
if (endpoint) {
  const today = new Date().toISOString().slice(0, 10);
  console.log(
    '\nsigned announcement (hex), valid 30 days, to be gossiped by official phones or added to the bootstrap list:',
  );
  console.log(toHex(buildRelayInfo(identity, endpoint, opt('region', ''), today)));
}
setInterval(
  () =>
    console.log(
      `clients ${hub.clients.size}  forwarded ${hub.stats.forwarded}  dropped ${hub.stats.dropped}  rejected ${hub.stats.rejected}`,
    ),
  60_000,
).unref();
