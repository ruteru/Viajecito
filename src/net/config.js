/**
 * Bootstrap relays compiled into the app. EMPTY until real relays exist. Each entry is { operator, endpoint }: `operator` is the
 * relay's public key (hex) and is what is trusted; `endpoint` is only where to look. They are part of the source hash, so changing
 * them needs a registry-authorised release: a fork cannot quietly redirect users to its own servers on THIS network.
 *
 * Even with this list empty the app is not stranded: users can pin relays of their own, relays are gossiped between phones that
 * are already connected, and nearby phones can find each other over a local carrier (Bluetooth or LAN, not built yet).
 */
export const BOOTSTRAP_RELAYS = [
  // { operator: '<64 hex chars: the relay key>', endpoint: 'wss://relay.example.org' },
];

export const RELAYS_WANTED = 3;
