/**
 * Depth from motion, with no depth sensor: the geometry of a head turning, measured on the 5 landmarks of the detector.
 *
 * Put the eyes at (+-a, 0, 0) and the nose tip at (0, y, z) in front of the eye plane, and turn the head by an angle t about the vertical axis.
 * Under a weak perspective camera:
 *    distance between the eyes     =  IPD0 * cos(t)                 (it shrinks)
 *    nose tip, sideways from the middle of the eyes  =  z * sin(t)  (it moves out)
 * IPD0 is measured while the person faces the camera. From the first, cos(t) = IPD / IPD0. From the second, z / IPD0 = (offset / IPD0) / sin(t).
 * That ratio, the depth of the nose tip in units of the eye distance, is a number the head has (about 0.3 to 0.6 in people) and a flat picture
 * does not (it is 0: turning a flat picture shrinks the eyes but the nose stays centred between them).
 *
 * What it proves: the thing in front of the camera has relief. What it does NOT prove: that the relief is a living face. A 3D mask has
 * relief, and so does a bust. Weak perspective is a simplification that gets worse at arm's length or less.
 */
export const DEPTH = {
  minSin: 0.3, // frames turned less than about 17 degrees say little about depth
  minRatio: 0.18, // the nose depth, in eye distances, below which the thing is taken as flat
  minFrames: 2,
};

const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);

/** The depth ratio of one turned frame, given the baseline measured facing the camera; null when the turn is too small to say. */
export function noseDepth(landmarks, baselineIpd, p = DEPTH) {
  const [re, le, nose] = landmarks;
  const ipd = dist(re, le);
  const cos = Math.min(1, ipd / baselineIpd);
  const sin = Math.sqrt(Math.max(0, 1 - cos * cos));
  if (sin < p.minSin) return null;
  const offset = nose[0] - (re[0] + le[0]) / 2;
  return Math.abs(offset) / baselineIpd / sin;
}

/**
 * @param {number[][][]} frontLandmarks  landmarks of frames facing the camera, to measure the eye distance at rest
 * @param {number[][][]} turnedLandmarks landmarks of frames in the middle of a turn
 * @returns {{ok:boolean, ratio:number|null, frames:number}}  `ratio` is the median over the turned frames
 */
export function faceRelief(frontLandmarks, turnedLandmarks, p = DEPTH) {
  if (!frontLandmarks.length) return { ok: false, ratio: null, frames: 0 };
  // facing the camera the eye distance is largest: use a high value of the frames, not the mean, so a slightly turned frame does not lower it
  const base = [...frontLandmarks.map((l) => dist(l[0], l[1]))]
    .sort((a, b) => a - b)
    .slice(-Math.max(1, Math.ceil(frontLandmarks.length / 2)));
  const baseline = base.reduce((a, b) => a + b, 0) / base.length;
  const r = turnedLandmarks
    .map((l) => noseDepth(l, baseline, p))
    .filter((x) => x !== null)
    .sort((a, b) => a - b);
  if (r.length < p.minFrames) return { ok: false, ratio: null, frames: r.length };
  const ratio = r[Math.floor(r.length / 2)];
  return { ok: ratio >= p.minRatio, ratio, frames: r.length };
}
