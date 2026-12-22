/**
 * Light response challenge. The phone's own screen is a light source the attacker does not control in advance: it is turned red and blue in
 * a random order while the camera watches the face. Skin reflects the colour of the light that falls on it (redder under red, bluer under
 * blue); a face shown on ANOTHER screen emits its own light and does not follow ours.
 *
 * What it does and does not tell: a print or a mask also reflects, so it does not catch those (the anti spoofing models and the head turn
 * look at them). A real time puppet on another screen does not follow our colours, which is what this adds.
 *
 * Camera auto exposure and white balance partly cancel the effect, ambient light can drown it, and nobody has measured it on a range of
 * phones yet: `REQUIRE_LIGHT_RESPONSE` in models.js keeps it advisory until it is calibrated.
 */

/** The region of the face to average: the cheeks and nose, below the eyes, away from hair, eyebrows and background. */
export function skinRegion(box) {
  return { x: box.x + 0.22 * box.w, y: box.y + 0.45 * box.h, w: 0.56 * box.w, h: 0.4 * box.h };
}

/** Mean red, green, blue of a region of an RGB picture. */
export function meanColor(rgb, w, h, region) {
  const x0 = Math.max(0, Math.floor(region.x));
  const y0 = Math.max(0, Math.floor(region.y));
  const x1 = Math.min(w, Math.ceil(region.x + region.w));
  const y1 = Math.min(h, Math.ceil(region.y + region.h));
  let r = 0;
  let g = 0;
  let b = 0;
  let n = 0;
  for (let y = y0; y < y1; y++)
    for (let x = x0; x < x1; x++) {
      const i = (y * w + x) * 3;
      r += rgb[i];
      g += rgb[i + 1];
      b += rgb[i + 2];
      n++;
    }
  return n ? { r: r / n, g: g / n, b: b / n } : null;
}

/** How red compared with blue, independent of brightness. */
export const redness = (c) => (c.r - c.b) / (c.r + c.g + c.b || 1);

/** A random, balanced order of RED and BLUE states (`n` is even): the attacker cannot know it in advance. */
export function lightPlan(randomBytes, n = 8) {
  const states = [...Array(n / 2).fill('RED'), ...Array(n / 2).fill('BLUE')];
  const rnd = randomBytes(n);
  for (let i = n - 1; i > 0; i--) {
    const j = rnd[i] % (i + 1);
    [states[i], states[j]] = [states[j], states[i]];
  }
  return states;
}

/**
 * @param {{state:'RED'|'BLUE', color:{r:number,g:number,b:number}}[]} samples  one per picture
 * @returns {{ok:boolean, delta:number, samples:number}}  `delta` is how much redder the face was under red light than under blue
 */
export function lightResponse(samples, { minPerState = 2, minDelta = 0.012 } = {}) {
  const by = (s) => samples.filter((x) => x.state === s && x.color).map((x) => redness(x.color));
  const red = by('RED');
  const blue = by('BLUE');
  if (red.length < minPerState || blue.length < minPerState)
    return { ok: false, delta: 0, samples: red.length + blue.length };
  const mean = (a) => a.reduce((p, q) => p + q, 0) / a.length;
  const delta = mean(red) - mean(blue);
  return { ok: delta >= minDelta, delta, samples: red.length + blue.length };
}
