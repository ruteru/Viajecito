/**
 * One switch, and it only goes one way. A development build calls `forbidRealNetwork()` as the first thing it does, and from then on any
 * attempt to open a connection to another phone or relay throws: there is no flag to turn it back on and no code path around it, because
 * every socket the app opens is made by `wsClientSocket`, which asks here first. A development build is simulated inside the phone
 * (src/ui/demo.js) and is therefore impossible to reach from the real network, and cannot reach it.
 *
 * (Maps, fuel prices and routes use the phone's internet, not this network: they are not what is guarded here.)
 */
let allowed = true;

export const forbidRealNetwork = () => {
  allowed = false;
};
export const realNetworkAllowed = () => allowed;
export function assertRealNetworkAllowed() {
  if (!allowed) throw new Error('DEV_BUILD_OFFLINE: a development build cannot join the network');
}
