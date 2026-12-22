/**
 * Passive anti spoofing: is the face in the picture a living person, or a picture of one (a print, a photo on a screen)? Two small networks
 * from Silent-Face-Anti-Spoofing (MiniFASNet V2 and V1SE, Apache 2.0) look at the face AND its surroundings (the edge of a phone or a sheet,
 * moire, glare, flat shading) in an 80 x 80 crop, and their "real" probabilities are averaged. Preprocessing follows the reference
 * implementation: a crop around the face box enlarged by 2.7 (V2) and 4.0 (V1SE), resized to 80 x 80, BGR bytes, no normalisation.
 *
 * Checked on this repository's author's pictures: a live selfie scored 0.998 and the face printed on the ID card scored 0.25. That is two
 * pictures, not a benchmark: passive anti spoofing models are known to generalise badly to cameras and lighting they were not trained on,
 * and none of them stops a determined attacker (video replay on a good screen, masks, deepfakes injected into the camera feed).
 */
export const PAD_SIDE = 80;
export const PAD_MODELS = [
  { model: 'fasv2', scale: 2.7 },
  { model: 'fasv1se', scale: 4.0 },
];

/** The region to cut, as the reference does: the box scaled about its centre (never beyond the picture), integer corners inclusive. */
export function padCropBox(box, w, h, scale) {
  const bx = Math.trunc(box.x);
  const by = Math.trunc(box.y);
  const bw = Math.max(1, Math.trunc(box.w));
  const bh = Math.max(1, Math.trunc(box.h));
  const s = Math.min((h - 1) / bh, (w - 1) / bw, scale);
  const nw = bw * s;
  const nh = bh * s;
  const cx = bx + bw / 2;
  const cy = by + bh / 2;
  return {
    x1: Math.max(0, Math.trunc(cx - nw / 2)),
    y1: Math.max(0, Math.trunc(cy - nh / 2)),
    x2: Math.min(w - 1, Math.trunc(cx + nw / 2)),
    y2: Math.min(h - 1, Math.trunc(cy + nh / 2)),
  };
}

/** The crop resized to 80 x 80 with plain bilinear sampling (OpenCV's default), as planar BGR bytes. */
export function padInput(rgb, w, h, box, scale) {
  const { x1, y1, x2, y2 } = padCropBox(box, w, h, scale);
  const cw = x2 - x1 + 1;
  const ch = y2 - y1 + 1;
  const plane = PAD_SIDE * PAD_SIDE;
  const data = new Uint8Array(3 * plane);
  const sx = cw / PAD_SIDE;
  const sy = ch / PAD_SIDE;
  for (let v = 0; v < PAD_SIDE; v++) {
    const fy = Math.min(Math.max((v + 0.5) * sy - 0.5, 0), ch - 1);
    const y0 = Math.floor(fy);
    const y1b = Math.min(y0 + 1, ch - 1);
    const wy = fy - y0;
    for (let u = 0; u < PAD_SIDE; u++) {
      const fx = Math.min(Math.max((u + 0.5) * sx - 0.5, 0), cw - 1);
      const x0 = Math.floor(fx);
      const x1b = Math.min(x0 + 1, cw - 1);
      const wx = fx - x0;
      for (let c = 0; c < 3; c++) {
        const at = (yy, xx) => rgb[((y1 + yy) * w + x1 + xx) * 3 + c];
        const val =
          at(y0, x0) * (1 - wx) * (1 - wy) +
          at(y0, x1b) * wx * (1 - wy) +
          at(y1b, x0) * (1 - wx) * wy +
          at(y1b, x1b) * wx * wy;
        data[(2 - c) * plane + v * PAD_SIDE + u] = Math.round(val); // BGR planes
      }
    }
  }
  return { data, dims: [1, 3, PAD_SIDE, PAD_SIDE] };
}

/** Probability that the picture is a real face from 3 logits (index 1 is "real", the other two are kinds of fake). */
export function realProbability(logits) {
  const m = Math.max(logits[0], logits[1], logits[2]);
  const e = [Math.exp(logits[0] - m), Math.exp(logits[1] - m), Math.exp(logits[2] - m)];
  return e[1] / (e[0] + e[1] + e[2]);
}

/**
 * @param {object} runner  see pipeline.js
 * @param {{x:number,y:number,w:number,h:number}} box  the face box in the coordinates of `rgb`
 * @returns {Promise<{real:number, perModel:Record<string,number>}>}  `real` is the mean over the two models
 */
export async function spoofScore(runner, rgb, w, h, box) {
  const perModel = {};
  let sum = 0;
  for (const { model, scale } of PAD_MODELS) {
    const out = await runner.run(model, { input: padInput(rgb, w, h, box, scale) });
    perModel[model] = realProbability(out.output.data);
    sum += perModel[model];
  }
  return { real: sum / PAD_MODELS.length, perModel };
}
