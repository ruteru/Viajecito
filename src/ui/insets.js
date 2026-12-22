import { useEffect, useState } from 'react';

/**
 * The bottom sheet floats over a full height map, so the map must keep what matters (pickup, destination, route) above it. The sheet tells
 * its height here and the map reads it. One sheet is on screen at a time, so a single value is enough.
 */
let height = 0;
const listeners = new Set();
export function setSheetInset(h) {
  const v = Math.round(h);
  if (v === height) return;
  height = v;
  listeners.forEach((fn) => fn(v));
}
export function useSheetInset() {
  const [v, setV] = useState(height);
  useEffect(() => {
    listeners.add(setV);
    setV(height);
    return () => listeners.delete(setV);
  }, []);
  return v;
}
