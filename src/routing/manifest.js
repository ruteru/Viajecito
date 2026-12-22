/**
 * The road packs the app knows. Empty until the first pack is built and published: with no entry the app prices by the straight line and shows
 * no turn by turn (see docs/ROUTING.md for how to build one and what to put here).
 *
 *   { region: 'amba', bbox: [south, west, north, east], sha256: '...', bytes: 19309184, urls: ['https://...'] }
 *
 * This file is part of the app, so it is covered by the signed release: a pack is only ever loaded if its SHA-256 is the one written here.
 */
export const ROAD_PACKS = [];
