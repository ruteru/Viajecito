/**
 * Turning a picture by any angle, in JavaScript, so a document held crooked or upside down can be looked at upright without the native image
 * tools (which only turn by right angles reliably). Angles are radians in image coordinates (y points down), positive is clockwise: a point
 * p of the picture goes to c + R(theta) (p - c), and the canvas grows to hold the whole turned picture.
 */
import { resizeRgb } from './image';

const size = (w, h, theta) => ({
  width: Math.max(
    1,
    Math.ceil(Math.abs(w * Math.cos(theta)) + Math.abs(h * Math.sin(theta)) - 1e-9),
  ),
  height: Math.max(
    1,
    Math.ceil(Math.abs(w * Math.sin(theta)) + Math.abs(h * Math.cos(theta)) - 1e-9),
  ),
});

/** Bilinear sample of an RGB picture; outside it is `fill`. */
function sample(rgb, w, h, x, y, c, fill) {
  if (x < -0.5 || y < -0.5 || x > w - 0.5 || y > h - 0.5) return fill;
  const fx = Math.min(Math.max(x, 0), w - 1);
  const fy = Math.min(Math.max(y, 0), h - 1);
  const x0 = Math.floor(fx);
  const y0 = Math.floor(fy);
  const x1 = Math.min(x0 + 1, w - 1);
  const y1 = Math.min(y0 + 1, h - 1);
  const ax = fx - x0;
  const ay = fy - y0;
  const g = (xx, yy) => rgb[(yy * w + xx) * 3 + c];
  return (
    g(x0, y0) * (1 - ax) * (1 - ay) +
    g(x1, y0) * ax * (1 - ay) +
    g(x0, y1) * (1 - ax) * ay +
    g(x1, y1) * ax * ay
  );
}

/** The whole picture turned by `theta`. @returns {{data:Uint8Array, width:number, height:number}} */
export function rotateRgb(rgb, w, h, theta, fill = 0) {
  if (theta === 0) return { data: rgb, width: w, height: h };
  const { width, height } = size(w, h, theta);
  const cos = Math.cos(theta);
  const sin = Math.sin(theta);
  const out = new Uint8Array(width * height * 3);
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      const dx = x + 0.5 - width / 2;
      const dy = y + 0.5 - height / 2;
      const sx = w / 2 + dx * cos + dy * sin - 0.5; // R(-theta)
      const sy = h / 2 - dx * sin + dy * cos - 0.5;
      const o = (y * width + x) * 3;
      for (let c = 0; c < 3; c++) out[o + c] = Math.round(sample(rgb, w, h, sx, sy, c, fill));
    }
  return { data: out, width, height };
}

/** A point of the turned picture, in the coordinates of the original (the inverse of the turn). */
export function toOriginal(theta, base, point) {
  const { width, height } = size(base.width, base.height, theta);
  const dx = point[0] - width / 2;
  const dy = point[1] - height / 2;
  const cos = Math.cos(theta);
  const sin = Math.sin(theta);
  return [base.width / 2 + dx * cos + dy * sin, base.height / 2 - dx * sin + dy * cos];
}

/** A point of the original, in the coordinates of the turned picture. */
export function toRotated(theta, base, point) {
  const { width, height } = size(base.width, base.height, theta);
  const dx = point[0] - base.width / 2;
  const dy = point[1] - base.height / 2;
  const cos = Math.cos(theta);
  const sin = Math.sin(theta);
  return [width / 2 + dx * cos - dy * sin, height / 2 + dx * sin + dy * cos];
}

/**
 * A FaceImage (see pipeline.js) that shows `base` turned by `theta`: the whole picture at low detail, and crops of the TURNED picture at the
 * detail of the original, taken from the smallest region of the original that holds them.
 */
export function rotatedImage(base, theta) {
  if (!theta) return base;
  const { width, height } = size(base.width, base.height, theta);
  return {
    width,
    height,
    rgb: async (maxSide) => {
      const r = await base.rgb(maxSide);
      const t = rotateRgb(r.data, r.width, r.height, theta);
      return resizeRgb(t.data, t.width, t.height, maxSide); // turning grows the canvas: never hand back more than was asked for
    },
    crop: async (box, maxSide) => {
      const s = Math.min(1, maxSide / Math.max(box.w, box.h));
      const ow = Math.max(1, Math.round(box.w * s));
      const oh = Math.max(1, Math.round(box.h * s));
      const corners = [
        [box.x, box.y],
        [box.x + box.w, box.y],
        [box.x, box.y + box.h],
        [box.x + box.w, box.y + box.h],
      ].map((p) => toOriginal(theta, base, p));
      const x0 = Math.max(0, Math.floor(Math.min(...corners.map((p) => p[0]))));
      const y0 = Math.max(0, Math.floor(Math.min(...corners.map((p) => p[1]))));
      const x1 = Math.min(base.width, Math.ceil(Math.max(...corners.map((p) => p[0]))));
      const y1 = Math.min(base.height, Math.ceil(Math.max(...corners.map((p) => p[1]))));
      const aw = Math.max(1, x1 - x0);
      const ah = Math.max(1, y1 - y0);
      const c = await base.crop(
        { x: x0, y: y0, w: aw, h: ah },
        Math.max(1, Math.ceil(Math.max(aw, ah) * s)),
      );
      const kx = c.width / aw;
      const ky = c.height / ah;
      const out = new Uint8Array(ow * oh * 3);
      for (let v = 0; v < oh; v++)
        for (let u = 0; u < ow; u++) {
          const [px, py] = toOriginal(theta, base, [
            box.x + ((u + 0.5) / ow) * box.w,
            box.y + ((v + 0.5) / oh) * box.h,
          ]);
          const qx = (px - x0) * kx - 0.5;
          const qy = (py - y0) * ky - 0.5;
          const o = (v * ow + u) * 3;
          for (let ch = 0; ch < 3; ch++)
            out[o + ch] = Math.round(sample(c.data, c.width, c.height, qx, qy, ch, 0));
        }
      return { data: out, width: ow, height: oh };
    },
  };
}
