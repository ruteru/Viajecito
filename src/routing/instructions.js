/**
 * From the list of directed edges of a route to the manoeuvres a driver needs: depart, turns, a street that changes its name, roundabouts
 * with the exit to take, arrive. A turn is only announced when there was something else to choose or the street changes; a bend of the same
 * street is not an instruction.
 */
import { turnDelta } from './geo';
import { FLAG } from './profile';
import { bearingIn, bearingOut, edgeOf, headOf, nameOf } from './graph';

/** @returns 'straight'|'slight right'|'right'|'sharp right'|'slight left'|'left'|'sharp left'|'uturn' */
export function modifierOf(delta) {
  const a = Math.abs(delta);
  if (a < 20) return 'straight';
  if (a >= 165) return 'uturn';
  const side = delta > 0 ? 'right' : 'left';
  if (a < 45) return `slight ${side}`;
  if (a < 120) return side;
  return `sharp ${side}`;
}

export function buildSteps({ g, router, mode, path, points, cum, startPoint, edgeSec }) {
  const K = path.length;
  const secCum = [0];
  for (let i = 0; i < K; i++) secCum.push(secCum[i] + edgeSec[i]);
  const total = cum[cum.length - 1];
  const steps = [];
  let open = {
    type: 'depart',
    modifier: null,
    name: nameOf(g, path[0]),
    bearing: Math.round(bearingOut(g, path[0])),
    edge: 0,
  };
  const close = (nextEdge, nextPoint) => {
    open.startM = Math.round(cum[startPoint[open.edge]]);
    open.distanceM = Math.round(cum[nextPoint] - cum[startPoint[open.edge]]);
    open.durationS = Math.round(secCum[nextEdge] - secCum[open.edge]);
    open.at = points[startPoint[open.edge]];
    steps.push(open);
  };
  const isRound = (d) => (g.edgeFlags[edgeOf(d)] & FLAG.ROUNDABOUT) !== 0;

  let i = 1;
  while (i < K) {
    const p = path[i - 1];
    const n = path[i];
    const u = headOf(g, p);
    if (isRound(n) && !isRound(p)) {
      // roundabout: count the exits passed, announce once, at the entry
      let j = i;
      while (j + 1 < K && isRound(path[j + 1])) j++;
      if (j + 1 >= K) {
        i = K; // the trip ends inside the ring
        break;
      }
      let passed = 0;
      for (let m = i; m < j; m++) {
        const v = headOf(g, path[m]);
        if (router.exitsAt(v, path[m], mode, true) > 0) passed++;
      }
      const out = path[j + 1];
      close(i, startPoint[i]);
      open = {
        type: 'roundabout',
        modifier: modifierOf(turnDelta(bearingIn(g, p), bearingOut(g, out))),
        name: nameOf(g, out),
        exit: passed + 1,
        edge: i,
      };
      i = j + 2;
      // the exit edge continues the new step; nothing else to announce at the exit junction
      continue;
    }
    const delta = turnDelta(bearingIn(g, p), bearingOut(g, n));
    const mod = modifierOf(delta);
    const alts = router.exitsAt(u, p, mode, false, n);
    const prev = nameOf(g, p);
    const next = nameOf(g, n);
    const renamed = next !== prev && next !== '';
    // a slight bend into the same street (the carriageways of an avenue splitting) is not worth an instruction
    const bend = mod.startsWith('slight') && prev === next;
    const emit =
      (alts > 0 && mod !== 'straight' && !bend) ||
      renamed ||
      mod === 'uturn' ||
      mod.startsWith('sharp');
    if (emit && !(isRound(p) && isRound(n))) {
      close(i, startPoint[i]);
      open = {
        type: mod === 'straight' ? 'continue' : 'turn',
        modifier: mod,
        name: next,
        edge: i,
      };
    }
    i++;
  }
  close(K, startPoint[K]);
  steps.push({
    type: 'arrive',
    modifier: null,
    name: nameOf(g, path[K - 1]),
    startM: Math.round(total),
    distanceM: 0,
    durationS: 0,
    at: points[points.length - 1],
  });
  return steps;
}
