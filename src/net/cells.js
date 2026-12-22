/**
 * Ride-hailing is local: a rider only needs drivers within a few kilometres. So discovery is organised by AREA CELLS
 * (the same ~5.5 km cells a ride request already carries), not by a global directory of people.
 */
import { areaCell } from '../p2p/codec';

const MAX_Y = 3600; // (180 degrees) / 0.05
const MAX_X = 7200; // (360 degrees) / 0.05

export const cellY = (c) => c >>> 16;
export const cellX = (c) => c & 0xffff;
export const cellFrom = (y, x) => ((y << 16) | x) >>> 0;
export const cellIsValid = (c) =>
  Number.isInteger(c) && c >= 0 && c <= 0xffffffff && cellY(c) <= MAX_Y && cellX(c) <= MAX_X;

/** The cell plus its neighbours (ring 1 is 3 x 3 = 9 cells). */
export function cellsAround(cell, ring = 1) {
  const out = [];
  for (let dy = -ring; dy <= ring; dy++) {
    for (let dx = -ring; dx <= ring; dx++) {
      const y = cellY(cell) + dy;
      const x = cellX(cell) + dx;
      if (y >= 0 && y <= MAX_Y && x >= 0 && x <= MAX_X) out.push(cellFrom(y, x));
    }
  }
  return out;
}

/** A DRIVER on duty listens in its own cell and the 8 around it, so it hears requests from the next block over. */
export const listenerCells = (lat, lng) => cellsAround(areaCell(lat, lng), 1);
/** A RIDER only announces its own cell: the least location it can reveal to be found. */
export const callerCells = (lat, lng) => [areaCell(lat, lng)];
