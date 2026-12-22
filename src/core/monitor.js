import { distanceToRouteMeters, haversineMeters } from './geo';
export const DEFAULT_MONITOR = {
  maxDeviationMeters: 300,
  stoppedRadiusMeters: 30,
  maxStoppedSeconds: 180,
  maxSilenceSeconds: 90,
};
/**
 * Pure function: given the agreed route and recent samples, which alerts apply right now?
 * Alerts are advisory prompts to the rider ("Are you OK?"); a missed check-in escalates
 * to the trusted contacts (SAF-010..SAF-013).
 */
export function evaluateTrip(route, samples, now, checkInMissed, cfg = DEFAULT_MONITOR) {
  const alerts = [];
  if (checkInMissed) alerts.push({ kind: 'CHECK_IN_MISSED' });
  const last = samples[samples.length - 1];
  if (!last) return alerts;
  const silence = (now - last.at) / 1000;
  if (silence > cfg.maxSilenceSeconds) {
    alerts.push({ kind: 'NO_LOCATION_UPDATES', seconds: Math.round(silence) });
  }
  // No agreed route yet => nothing to deviate from (never alert on a missing route).
  if (route.length > 0) {
    const deviation = distanceToRouteMeters(last.position, route);
    if (deviation > cfg.maxDeviationMeters) {
      alerts.push({ kind: 'ROUTE_DEVIATION', meters: Math.round(deviation) });
    }
  }
  // Stopped: walk back while samples stay within the stopped radius of the latest one.
  let since = last.at;
  for (let i = samples.length - 2; i >= 0; i--) {
    if (haversineMeters(samples[i].position, last.position) > cfg.stoppedRadiusMeters) break;
    since = samples[i].at;
  }
  const stopped = (last.at - since) / 1000;
  if (stopped > cfg.maxStoppedSeconds) {
    alerts.push({ kind: 'STOPPED_TOO_LONG', seconds: Math.round(stopped) });
  }
  return alerts;
}
