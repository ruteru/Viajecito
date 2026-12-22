/**
 * The page the map runs in: Leaflet (BSD-2, bundled in assets/map, so no script comes from the internet) drawing OpenStreetMap tiles, the
 * pickup and drop-off markers, the vehicle and the route. The app sends it the state as JSON; the page only draws.
 * Tiles come from the OpenStreetMap servers over the phone's internet: they learn which area is being looked at (see docs/ROUTING.md).
 */
export const TILE_URL = 'https://tile.openstreetmap.org/{z}/{x}/{y}.png';
export const ATTRIBUTION =
  '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>';

export function mapHtml(
  leafletJs,
  leafletCss,
  { primary = '#111111', accent = '#e11d48', success = '#16a34a' } = {},
) {
  return `<!doctype html><html><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1,maximum-scale=5">
<style>${leafletCss}
html,body,#map{margin:0;height:100%;width:100%;background:#e9e7e0}
.pin{border-radius:50%;color:#fff;font:700 12px sans-serif;text-align:center;line-height:22px;width:26px;height:26px;border:2px solid #fff;box-shadow:0 1px 4px rgba(0,0,0,.45)}
.leaflet-control-attribution{font-size:10px}
</style></head><body><div id="map"></div>
<script>${leafletJs}</script>
<script>
(function () {
  var map = L.map('map', { zoomControl: false, attributionControl: true }).setView([-34.6, -58.4], 13);
  L.tileLayer(${JSON.stringify(TILE_URL)}, { maxZoom: 19, attribution: ${JSON.stringify(ATTRIBUTION)} }).addTo(map);
  var layers = {};
  var fitKey = '';
  function icon(color, label) {
    return L.divIcon({ className: '', html: '<div class="pin" style="background:' + color + '">' + label + '</div>', iconSize: [26, 26], iconAnchor: [13, 13] });
  }
  function mark(name, p, color, label) {
    if (layers[name]) { layers[name].remove(); delete layers[name]; }
    if (p) layers[name] = L.marker(p, { icon: icon(color, label), interactive: false }).addTo(map);
  }
  var last = null;
  window.setState = function (s) {
    last = s;
    mark('pickup', s.pickup, ${JSON.stringify(primary)}, 'A');
    mark('dropoff', s.dropoff, ${JSON.stringify(accent)}, 'B');
    mark('me', s.me, ${JSON.stringify(success)}, '');
    if (layers.route) { layers.route.remove(); delete layers.route; }
    if (s.route && s.route.length > 1) layers.route = L.polyline(s.route, { color: '#2563eb', weight: 5, opacity: 0.85 }).addTo(map);
    var pts = [];
    ['pickup', 'dropoff', 'me'].forEach(function (k) { if (s[k]) pts.push(s[k]); });
    if (s.route) pts = pts.concat(s.route);
    var inset = s.inset || 0; // the sheet over the bottom of the map
    if (s.follow && s.me) {
      map.setView(s.me, Math.max(map.getZoom(), 16), { animate: false });
      map.panBy([0, inset / 2], { animate: false });
      return;
    }
    var key = JSON.stringify([s.pickup, s.dropoff, s.route ? s.route.length : 0, Math.round(inset / 24)]);
    if (key !== fitKey && pts.length) {
      fitKey = key;
      if (pts.length === 1) {
        map.setView(pts[0], 15, { animate: false });
        map.panBy([0, inset / 2], { animate: false });
      } else {
        map.fitBounds(L.latLngBounds(pts), { paddingTopLeft: [40, 60], paddingBottomRight: [40, inset + 40] });
      }
    }
  };
  // the sheet under the map changes height as the screens change: look again at what has to be in view
  window.addEventListener('resize', function () {
    map.invalidateSize();
    fitKey = '';
    if (last) window.setState(last);
  });
  function send(m) { if (window.ReactNativeWebView) window.ReactNativeWebView.postMessage(JSON.stringify(m)); }
  function onMsg(e) { try { var m = JSON.parse(e.data); if (m.t === 'state') window.setState(m.s); } catch (_) {} }
  window.addEventListener('message', onMsg);
  document.addEventListener('message', onMsg);
  send({ t: 'ready' });
})();
</script></body></html>`;
}
