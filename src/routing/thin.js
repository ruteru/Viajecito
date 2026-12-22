import { projectOnSegment } from './geo';

/**
 * A route has thousands of points; a screen needs a few hundred. Douglas-Peucker: drops the points that lie within `tolM` metres of the line
 * between their neighbours, so corners stay and straight stretches become one segment. Then, if still above `max`, evenly spaced.
 * @param {number[][]} points [lat, lng]
 */
export function thin(points, { tolM = 4, max = 400 } = {}) {
  if (points.length <= 2) return points;
  const keep = new Uint8Array(points.length);
  keep[0] = 1;
  keep[points.length - 1] = 1;
  const stack = [[0, points.length - 1]];
  while (stack.length) {
    const [a, b] = stack.pop();
    let far = -1;
    let farD = tolM;
    for (let i = a + 1; i < b; i++) {
      const d = projectOnSegment(
        points[i][0],
        points[i][1],
        points[a][0],
        points[a][1],
        points[b][0],
        points[b][1],
      ).dist;
      if (d > farD) {
        far = i;
        farD = d;
      }
    }
    if (far > 0) {
      keep[far] = 1;
      stack.push([a, far], [far, b]);
    }
  }
  let out = points.filter((_, i) => keep[i]);
  if (out.length > max) {
    const step = (out.length - 1) / (max - 1);
    out = Array.from({ length: max }, (_, i) => out[Math.round(i * step)]);
  }
  return out;
}
