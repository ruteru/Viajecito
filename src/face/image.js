/** Plain RGB image helpers (no native code), and a FaceImage over JPEG bytes: what tests and any caller without a native decoder use. */
import jpeg from 'jpeg-js';

/** Average-area downscale so the longest side is at most `maxSide` (never upscales). */
export function resizeRgb(rgb, w, h, maxSide) {
  const scale = Math.min(1, maxSide / Math.max(w, h));
  if (scale >= 1) return { data: rgb, width: w, height: h };
  const nw = Math.max(1, Math.round(w * scale));
  const nh = Math.max(1, Math.round(h * scale));
  const out = new Uint8Array(nw * nh * 3);
  for (let y = 0; y < nh; y++) {
    const y0 = Math.floor((y * h) / nh);
    const y1 = Math.max(y0 + 1, Math.floor(((y + 1) * h) / nh));
    for (let x = 0; x < nw; x++) {
      const x0 = Math.floor((x * w) / nw);
      const x1 = Math.max(x0 + 1, Math.floor(((x + 1) * w) / nw));
      let r = 0;
      let g = 0;
      let b = 0;
      let n = 0;
      for (let yy = y0; yy < y1; yy++)
        for (let xx = x0; xx < x1; xx++) {
          const i = (yy * w + xx) * 3;
          r += rgb[i];
          g += rgb[i + 1];
          b += rgb[i + 2];
          n++;
        }
      const o = (y * nw + x) * 3;
      out[o] = r / n;
      out[o + 1] = g / n;
      out[o + 2] = b / n;
    }
  }
  return { data: out, width: nw, height: nh };
}

export function cropRgb(rgb, w, h, box) {
  const x0 = Math.max(0, Math.floor(box.x));
  const y0 = Math.max(0, Math.floor(box.y));
  const x1 = Math.min(w, Math.ceil(box.x + box.w));
  const y1 = Math.min(h, Math.ceil(box.y + box.h));
  const cw = Math.max(1, x1 - x0);
  const ch = Math.max(1, y1 - y0);
  const out = new Uint8Array(cw * ch * 3);
  for (let y = 0; y < ch; y++)
    out.set(rgb.subarray(((y0 + y) * w + x0) * 3, ((y0 + y) * w + x0 + cw) * 3), y * cw * 3);
  return { data: out, width: cw, height: ch };
}

/**
 * Encode RGBA bytes to a JPEG. The encoder of jpeg-js ends with `Buffer.from(...)`, and a phone (Hermes) has no Buffer, so one that only does
 * what the encoder needs is there for the length of the call and then removed. Tests run in Node, which has Buffer: they exercise this with it hidden.
 * @returns {Uint8Array}
 */
export function encodeJpeg({ data, width, height }, quality) {
  const had = typeof globalThis.Buffer !== 'undefined';
  if (!had) globalThis.Buffer = { from: (a) => Uint8Array.from(a) };
  try {
    return new Uint8Array(jpeg.encode({ data, width, height }, quality).data);
  } finally {
    if (!had) delete globalThis.Buffer;
  }
}

/** Decode a JPEG to RGB bytes (jpeg-js gives RGBA unless told otherwise). */
export function decodeJpeg(bytes) {
  const d = jpeg.decode(bytes, { useTArray: true, formatAsRGBA: false });
  return { data: d.data, width: d.width, height: d.height };
}

/**
 * A FaceImage: the original size, a downscaled whole picture, and a crop of a region of the ORIGINAL at high detail. The phone implements
 * the same two calls with its native image tools (a 12 megapixel photo is never decoded in JavaScript); this one decodes in memory.
 */
export function jpegImage(bytes) {
  const full = decodeJpeg(bytes);
  return {
    width: full.width,
    height: full.height,
    rgb: async (maxSide) => resizeRgb(full.data, full.width, full.height, maxSide),
    crop: async (box, maxSide) => {
      const c = cropRgb(full.data, full.width, full.height, box);
      return resizeRgb(c.data, c.width, c.height, maxSide);
    },
  };
}

/**
 * Resize to an exact size: area averaging when shrinking, bilinear when enlarging (what OpenCV's INTER_AREA and INTER_LINEAR do for the
 * models that were trained on its output).
 */
export function resizeTo(rgb, w, h, tw, th) {
  const out = new Uint8Array(tw * th * 3);
  const shrink = w > tw || h > th;
  for (let y = 0; y < th; y++) {
    for (let x = 0; x < tw; x++) {
      for (let c = 0; c < 3; c++) {
        let v;
        if (shrink) {
          const x0 = (x * w) / tw;
          const x1 = ((x + 1) * w) / tw;
          const y0 = (y * h) / th;
          const y1 = ((y + 1) * h) / th;
          let sum = 0;
          let wsum = 0;
          for (let yy = Math.floor(y0); yy < Math.min(h, Math.ceil(y1)); yy++) {
            const wy = Math.min(yy + 1, y1) - Math.max(yy, y0);
            for (let xx = Math.floor(x0); xx < Math.min(w, Math.ceil(x1)); xx++) {
              const wx = Math.min(xx + 1, x1) - Math.max(xx, x0);
              sum += rgb[(yy * w + xx) * 3 + c] * wx * wy;
              wsum += wx * wy;
            }
          }
          v = sum / (wsum || 1);
        } else {
          const fx = Math.min(Math.max(((x + 0.5) * w) / tw - 0.5, 0), w - 1);
          const fy = Math.min(Math.max(((y + 0.5) * h) / th - 0.5, 0), h - 1);
          const x0 = Math.floor(fx);
          const y0 = Math.floor(fy);
          const x1 = Math.min(x0 + 1, w - 1);
          const y1 = Math.min(y0 + 1, h - 1);
          const ax = fx - x0;
          const ay = fy - y0;
          const g = (xx, yy) => rgb[(yy * w + xx) * 3 + c];
          v =
            g(x0, y0) * (1 - ax) * (1 - ay) +
            g(x1, y0) * ax * (1 - ay) +
            g(x0, y1) * (1 - ax) * ay +
            g(x1, y1) * ax * ay;
        }
        out[(y * tw + x) * 3 + c] = Math.round(v);
      }
    }
  }
  return out;
}
