# Routing and turn by turn navigation

How Viajecito finds the road route of a trip, guides the driver and checks the trip against what the rider expects. Code: `src/routing/`, used by the controller (`src/app/controller.js`), the screens (`src/ui/NavBanner.jsx`, `src/ui/PriceCard.jsx`) and the road pack builder (`scripts/build-roads.js`).

## Where a route comes from (decision of 2026-12-22)

Order of preference, decided by the maintainer:

1. **The road file on the phone, used as a cache.** If the manifest has a pack for the area, the app fetches it in the background the first time, with no screen and no question, checks it against the hash pinned in the app and from then on answers routes on the phone: no server learns anything. There is no "download the offline map" feature; the file is just a cache. (`ROAD_PACKS` is empty until the first pack is published, so today this path does nothing.)
2. **A route server over the phone's internet.** Without a pack, the app asks an OSRM compatible server run by the OpenStreetMap community (`routing.openstreetmap.de`, then `router.project-osrm.org`), tried in order. The answer is kept for the session. **The server learns the start and the end of the route and the phone's IP address.** The person can turn this off in Security > Calculate routes online; then there is no road route and the price uses the straight line.
3. **The straight line times 1.3**, when neither is available. Routing never blocks a trip.

The public servers are for light use and offer the car profile only (a motorbike trip is routed as a car trip). A real deployment needs servers run by the community; that is why the list is plural and replaceable, as with relays.

## The map

OpenStreetMap tiles drawn by Leaflet (BSD-2, bundled in `assets/map/`, hash below) in a local page inside a WebView, so no script comes from the internet. The tile servers see which area is looked at and the phone's IP address. Tiles are cached by the web view as the servers allow; nothing is downloaded as an offline map. The public tile server (`tile.openstreetmap.org`) is not meant for production scale: a deployment uses its own tile server or a community one (change `TILE_URL` in `src/ui/map/html.js`). Attribution "(c) OpenStreetMap" is part of the map.

| File                       | SHA-256                                                          |
| -------------------------- | ---------------------------------------------------------------- |
| assets/map/leaflet.js.txt  | db49d009c841f5ca34a888c96511ae936fd9f5533e90d8b2c4d57596f4e5641a |
| assets/map/leaflet.css.txt | a7837102824184820dfa198d1ebcd109ff6d0ff9a2672a074b9a1b4d147d04c6 |

(Leaflet 1.9.4, unchanged from the npm package.)

## Why the phone can route by itself

A routing server receives the start and the end of every trip. Doing it on the phone, from a road file, keeps that to the two phones of the trip (SAF-044). The first version of this document ruled servers out. The maintainer then decided that the phone's own internet is acceptable for routes and the map, so the server path above exists, with the on-phone router kept as the private option.

## What already exists (checked December 2026)

| Project                                                                                                                                                                                                                | What it is                                                                               | License       | Why it was not used as is                                                                                                                                                                         |
| ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------- | ------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [Valhalla](https://github.com/valhalla/valhalla) and its mobile builds ([valhalla-mobile](https://github.com/Rallista/valhalla-mobile))                                                                                | C++ engine with tiled data made for small memory profiles, with Android and iOS wrappers | MIT           | The best candidate for later. It needs a native module per platform (like the attestation module), its own tile format and tools, and an NDK build. Worth it if the JavaScript router falls short |
| [GraphHopper](https://github.com/graphhopper/graphhopper)                                                                                                                                                              | Java engine, contraction hierarchies, a server and an Android subproject                 | Apache 2.0    | Its offline Android support is described as no longer officially supported                                                                                                                        |
| [BRouter](https://github.com/abrensch/brouter)                                                                                                                                                                         | Java offline router for Android, bicycle profiles first                                  | MIT           | Android only, a separate app model, and the profiles are for bicycles                                                                                                                             |
| [OSRM](https://github.com/Project-OSRM/osrm-backend)                                                                                                                                                                   | C++ server, contraction hierarchies or multi-level Dijkstra                              | BSD           | A server, not for a phone                                                                                                                                                                         |
| [contraction-hierarchy-js](https://www.npmjs.com/package/contraction-hierarchy-js), [ngraph.path](https://www.npmjs.com/package/ngraph.path), [geojson-path-finder](https://www.npmjs.com/package/geojson-path-finder) | Pure JavaScript path finding on a generic graph                                          | MIT, MIT, ISC | No road semantics: no turn costs, no turn restrictions, no one ways per vehicle, no instructions. They would still need everything below                                                          |
| MoNav                                                                                                                                                                                                                  | Old offline router based on contraction hierarchies                                      | not checked   | Declared dead by its own wiki                                                                                                                                                                     |

Decision: a small router in plain JavaScript (about 1,000 lines with the builder, no dependency), because the trips of a ride hailing app are city trips (up to 150 km), the phone already runs JavaScript only, and the part that matters (turn restrictions, vehicle profiles, instructions in Spanish) is project specific anyway. The data is OpenStreetMap, the reference open map. The router sits behind `createRoutingService`, so Valhalla could replace it later without touching the controller or the screens.

## How it works

1. **Road pack** (build time, on a computer). `npm run build:roads -- --pbf argentina-latest.osm.pbf --bbox S,W,N,E --region amba --out amba.roads` reads an OSM extract ([Geofabrik](https://download.geofabrik.de/south-america/argentina.html), Argentina is about 440 MB), keeps the drivable ways inside the box, cuts them at intersections and writes one binary file: typed arrays for nodes, edges, geometry, adjacency and forbidden turns. The PBF reader is written for this project (`src/routing/build/pbf.js`) and tested against a small file made by a test writer and, locally, against the real Argentina extract.
2. **Graph**. An edge based graph: the state of the search is a directed edge, so every turn has a cost and every OSM turn restriction (`no_left_turn`, `only_straight_on`, ...) is exact.
3. **Vehicle profiles** (`src/routing/profile.js`). Car and motorbike differ in access (`motorcar`, `motorcycle`, `motor_vehicle`, `access`), speeds, and one ways. Barriers (bollards, gates) stop both; traffic lights add 6 seconds; a left turn costs more than a right turn (traffic drives on the right) and a U-turn is allowed only at a dead end.
4. **Search**. A\* with a heuristic of straight distance at the fastest speed of the region (never above the real one, so the answer is the cheapest route). Start and end are snapped to the nearest usable road within 300 m, even in the middle of a block.
5. **Instructions** (`src/routing/instructions.js`). Depart, turn (with slight/normal/sharp and left/right), a street that changes its name, roundabouts with the exit number, arrive. A bend of the same street, or an avenue splitting into carriageways, is not announced.
6. **Navigator** (`src/routing/navigator.js`). With each GPS fix: progress along the route (matched near the previous position, so a street passed twice is not confused), the next manoeuvre and its distance, what remains, `OFF_ROUTE` after 3 fixes more than 40 m away (then the controller asks for a new route from where the vehicle is), `ARRIVED` within 30 m.
7. **Service** (`src/routing/service.js`). Finds the pack that covers a place in the manifest, loads it from the phone or downloads it once, and **only accepts a file whose SHA-256 is the one written in `src/routing/manifest.js`**. That file is part of the app, so the hash is covered by the signed release (docs/RELEASES.md). A mirror is never trusted, only the hash.

### Where it is used

- **Price**: the index uses the real road distance when a pack covers the trip (and shows "km por calles" and the minutes); otherwise the straight line times 1.3, as before (docs/PRICING.md).
- **Driver**: turn by turn to the rider's exact pickup, then to the drop-off once the trip is active. The position is followed during the pickup too.
- **Rider**: sees the route on the map and its time with the price ("7,4 km por calles · 18 min aprox."), and during the trip how long it takes to arrive. The road route pickup to drop-off becomes the route the trip monitor expects. A vehicle more than 500 m away asks the rider if they are OK (advisory; drivers may choose another road). Without a pack the monitor has no route and says nothing, as before.

## Measured on real data (December 2026 extract)

| Region                            | Pack    | Intersections / edges | Build | Query                                               |
| --------------------------------- | ------- | --------------------- | ----- | --------------------------------------------------- |
| Central Buenos Aires (11 x 14 km) | 1.4 MB  | 17,887 / 26,794       | 20 s  | 3 to 50 ms (the first one builds the snapping grid) |
| Greater Buenos Aires (66 x 73 km) | 19.3 MB | 252,746 / 397,325     | 21 s  | 40 to 110 ms for trips of 30 to 60 km               |

Sample routes: Obelisco to Plaza Italia 5.2 km, 12 min ("Salí por Avenida Corrientes, doblá a la izquierda en Avenida 9 de Julio, ... doblá a la izquierda en Avenida Santa Fe"); Obelisco to La Boca 5.6 km. Loading the 19 MB pack takes about 20 ms; the whole test process measured 116 MB resident.

## Known limits (not hidden)

- **No live traffic and no time dependent rules**: durations are averages for the road class and are an estimate (the app says "aprox."). Restrictions that depend on the hour (bus lanes, truck hours) are not read.
- Turn restrictions **via a way** (instead of a node) are ignored; so are `restriction:*` for one vehicle only, and tolls (a toll road is used like any other road).
- No lanes, no road signs, no voice. The text is short on purpose: a driver reads it in a moving car.
- A trip that leaves the pack's box is routed by a server, or priced by the straight line.
- The data is as good as OpenStreetMap in that neighbourhood. A street that is missing, or one way the wrong way round, gives a bad route.
- No pack is published yet: `ROAD_PACKS` is empty, so routes come from a server (or the straight line).

## Licensing

The road data is © OpenStreetMap contributors under the [ODbL 1.0](https://www.openstreetmap.org/copyright). A road pack is a derived database: it is published under the same license (the pack's header says so), and the app shows "Rutas con datos de © colaboradores de OpenStreetMap" on the navigation screen. The router code is MIT, like the rest of the project.

## Open decisions

- Who builds and hosts the packs, and how often (OSM changes daily). A monthly build by a volunteer, attached to a release and mirrored on GitHub releases and IPFS, fits the project: only the hash in the manifest matters.
- Regions: one pack per metropolitan area (about 20 MB for Greater Buenos Aires) is practical; all Argentina is too big for a phone and most people never leave their area. Trips across two packs need either overlapping packs or a stitched search.
- A map with the route drawn (docs/APP.md, map provider decision): the route's points are already in the result (`points`).
- Valhalla as an alternative engine if quality (lanes, signage, a motorbike profile calibrated with real trips) requires it.
