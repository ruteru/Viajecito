/**
 * Following a route with GPS fixes: where along it the vehicle is, the next manoeuvre and how far, what remains, and whether the driver left
 * the route (then the caller asks the router again from where the vehicle is). Pure logic: it gets positions and returns a state.
 */
import { projectOnSegment } from './geo';

export const NAV_DEFAULTS = {
  offRouteM: 40,
  offRouteFixes: 3,
  arriveM: 30,
  backM: 60,
  aheadM: 800,
};

export class Navigator {
  /** @param route a result of Router.route (ok: true) */
  constructor(route, cfg = {}) {
    this.route = route;
    this.cfg = { ...NAV_DEFAULTS, ...cfg };
    this.progress = 0;
    this.off = 0;
  }

  _nearest(lat, lng, lo, hi) {
    const { points, cum } = this.route;
    let best = null;
    for (let i = 0; i + 1 < points.length; i++) {
      if (cum[i + 1] < lo || cum[i] > hi) continue;
      const pr = projectOnSegment(
        lat,
        lng,
        points[i][0],
        points[i][1],
        points[i + 1][0],
        points[i + 1][1],
      );
      if (!best || pr.dist < best.dist)
        best = { dist: pr.dist, at: cum[i] + pr.t * (cum[i + 1] - cum[i]) };
    }
    return best;
  }

  /** @param {{lat:number,lng:number}} fix */
  update({ lat, lng }) {
    const { steps, cum, durationS } = this.route;
    const total = cum[cum.length - 1];
    const { offRouteM, offRouteFixes, arriveM, backM, aheadM } = this.cfg;
    // first near where we were (so a route that passes the same street twice is not confused), then anywhere
    let hit = this._nearest(lat, lng, this.progress - backM, this.progress + aheadM);
    if (!hit || hit.dist > offRouteM) {
      const any = this._nearest(lat, lng, 0, total);
      if (any && (!hit || any.dist < hit.dist)) hit = any;
    }
    const lateral = hit ? hit.dist : Infinity;
    if (lateral > offRouteM) this.off++;
    else {
      this.off = 0;
      this.progress = Math.max(this.progress - backM, hit.at); // never jumps back more than the GPS noise
    }
    const remainingM = Math.max(0, total - this.progress);
    const done = remainingM <= arriveM;
    let idx = 0;
    for (let i = 0; i < steps.length; i++) if (steps[i].startM <= this.progress) idx = i;
    const step = steps[Math.min(idx, steps.length - 1)];
    const next = steps[idx + 1] ?? null;
    let remainingS = 0;
    if (step.distanceM > 0)
      remainingS +=
        step.durationS * Math.max(0, 1 - (this.progress - step.startM) / step.distanceM);
    for (let i = idx + 1; i < steps.length; i++) remainingS += steps[i].durationS;
    return {
      status: done ? 'ARRIVED' : this.off >= offRouteFixes ? 'OFF_ROUTE' : 'ON_ROUTE',
      progressM: Math.round(this.progress),
      lateralM: Number.isFinite(lateral) ? Math.round(lateral) : null,
      remainingM: Math.round(remainingM),
      remainingS: Math.round(Math.min(remainingS, durationS)),
      step,
      next,
      after: steps[idx + 2] ?? null,
      distanceToNextM: next
        ? Math.max(0, Math.round(next.startM - this.progress))
        : Math.round(remainingM),
      position: { lat, lng },
    };
  }
}
