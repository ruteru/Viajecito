/**
 * Is the light good enough to trust the other checks? Too dark and the models guess, too bright and the picture clips, backlit (a window or a
 * lamp behind the person) and the face is a silhouette, glare and the skin loses its colour. The person is told to find a better light and
 * nothing continues until the picture is good: a check done in bad light is a check that can be fooled or that rejects the wrong people.
 *
 * Luminance is Rec. 601 luma on 0..255. All thresholds are in LIGHTING and can be tuned; `REQUIRE_GOOD_LIGHT` in models.js switches the
 * block on or off.
 */
export const LIGHTING = {
  minLuma: 70, // average luminance of the face
  maxLuma: 205,
  minContrast: 14, // standard deviation of luminance inside the face: a flat grey patch is not a face seen in good light
  maxClipped: 0.1, // fraction of face pixels that are pure black or pure white
  maxBacklit: 0.55, // face luminance / surroundings luminance below this, with bright surroundings, is backlight
  brightSurroundings: 140,
};

const luma = (r, g, b) => 0.299 * r + 0.587 * g + 0.114 * b;

function stats(rgb, w, h, x0, y0, x1, y1, skip) {
  let n = 0;
  let sum = 0;
  let sum2 = 0;
  let clipped = 0;
  for (let y = Math.max(0, Math.floor(y0)); y < Math.min(h, Math.ceil(y1)); y++)
    for (let x = Math.max(0, Math.floor(x0)); x < Math.min(w, Math.ceil(x1)); x++) {
      if (skip && x >= skip.x0 && x < skip.x1 && y >= skip.y0 && y < skip.y1) continue;
      const i = (y * w + x) * 3;
      const l = luma(rgb[i], rgb[i + 1], rgb[i + 2]);
      sum += l;
      sum2 += l * l;
      n++;
      if (l <= 5 || l >= 250) clipped++;
    }
  if (!n) return { n: 0, mean: 0, sd: 0, clipped: 0 };
  const mean = sum / n;
  return { n, mean, sd: Math.sqrt(Math.max(0, sum2 / n - mean * mean)), clipped: clipped / n };
}

/**
 * @param {Uint8Array} rgb  @param {number} w  @param {number} h
 * @param {{x:number,y:number,w:number,h:number}} box  the face box
 * @returns {{ok:boolean, problem:null|'TOO_DARK'|'TOO_BRIGHT'|'LOW_CONTRAST'|'GLARE'|'BACKLIT', luma:number, contrast:number, clipped:number, backlit:number}}
 */
export function lightingReport(rgb, w, h, box, p = LIGHTING) {
  const fx0 = box.x + 0.1 * box.w;
  const fx1 = box.x + 0.9 * box.w;
  const fy0 = box.y + 0.1 * box.h;
  const fy1 = box.y + 0.9 * box.h;
  const face = stats(rgb, w, h, fx0, fy0, fx1, fy1);
  // the surroundings: a ring around the face box, excluding the face itself
  const m = 0.8;
  const around = stats(
    rgb,
    w,
    h,
    box.x - m * box.w,
    box.y - m * box.h,
    box.x + (1 + m) * box.w,
    box.y + (1 + m) * box.h,
    { x0: box.x, y0: box.y, x1: box.x + box.w, y1: box.y + box.h },
  );
  const backlit = around.n ? face.mean / (around.mean || 1) : 1;
  let problem = null;
  if (face.mean < p.minLuma) problem = 'TOO_DARK';
  else if (face.mean > p.maxLuma) problem = 'TOO_BRIGHT';
  else if (face.clipped > p.maxClipped) problem = 'GLARE';
  else if (around.n && around.mean > p.brightSurroundings && backlit < p.maxBacklit)
    problem = 'BACKLIT';
  else if (face.sd < p.minContrast) problem = 'LOW_CONTRAST';
  return {
    ok: problem === null,
    problem,
    luma: face.mean,
    contrast: face.sd,
    clipped: face.clipped,
    backlit,
  };
}
