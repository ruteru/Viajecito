/** Aligns a face to the 112 x 112 frame SFace was trained on, from the 5 landmarks, as OpenCV's FaceRecognizerSF.alignCrop does. */
export const SIZE = 112;
export const REFERENCE = [
  [38.2946, 51.6963],
  [73.5318, 51.5014],
  [56.0252, 71.7366],
  [41.5493, 92.3655],
  [70.7299, 92.2041],
];

/** Least squares similarity transform (scale, rotation, translation) from `src` points to `dst` points: x' = a x - b y + tx, y' = b x + a y + ty. */
export function similarity(src, dst) {
  const n = src.length;
  const mean = (pts, k) => pts.reduce((s, p) => s + p[k], 0) / n;
  const sx = mean(src, 0);
  const sy = mean(src, 1);
  const dx = mean(dst, 0);
  const dy = mean(dst, 1);
  let num1 = 0;
  let num2 = 0;
  let den = 0;
  for (let i = 0; i < n; i++) {
    const xs = src[i][0] - sx;
    const ys = src[i][1] - sy;
    const xd = dst[i][0] - dx;
    const yd = dst[i][1] - dy;
    num1 += xs * xd + ys * yd;
    num2 += xs * yd - ys * xd;
    den += xs * xs + ys * ys;
  }
  const a = num1 / den;
  const b = num2 / den;
  return { a, b, tx: dx - (a * sx - b * sy), ty: dy - (b * sx + a * sy) };
}

/** Warp `rgb` (w x h) so the landmarks land on the reference positions. Bilinear, zeros outside the image. */
export function alignFace(rgb, w, h, landmarks) {
  const { a, b, tx, ty } = similarity(landmarks, REFERENCE);
  const s2 = a * a + b * b;
  const out = new Uint8Array(SIZE * SIZE * 3);
  for (let v = 0; v < SIZE; v++) {
    for (let u = 0; u < SIZE; u++) {
      const x = (a * (u - tx) + b * (v - ty)) / s2;
      const y = (-b * (u - tx) + a * (v - ty)) / s2;
      const x0 = Math.floor(x);
      const y0 = Math.floor(y);
      const fx = x - x0;
      const fy = y - y0;
      for (let c = 0; c < 3; c++) {
        const px = (xx, yy) =>
          xx < 0 || yy < 0 || xx >= w || yy >= h ? 0 : rgb[(yy * w + xx) * 3 + c];
        const val =
          px(x0, y0) * (1 - fx) * (1 - fy) +
          px(x0 + 1, y0) * fx * (1 - fy) +
          px(x0, y0 + 1) * (1 - fx) * fy +
          px(x0 + 1, y0 + 1) * fx * fy;
        out[(v * SIZE + u) * 3 + c] = Math.round(val);
      }
    }
  }
  return out;
}
