/**
 * The profile photo: taken while the person is still and facing the camera, cut to head and shoulders and with the background replaced by
 * a flat colour. The background is removed with a shape, not by looking at the picture: an oval for the head and a wider oval for the shoulders,
 * placed from the face the detector found, with a soft edge. It is not a segmentation model: hair outside the oval or a shoulder outside the
 * second oval is cut, and a background inside the ovals stays. What it does is take the room, the people and the objects behind the person out
 * of a photo that every counterpart of a trip will see.
 */
import { encodeJpeg, resizeTo } from './image';

export const PORTRAIT = { width: 160, height: 200, background: [226, 230, 236], work: 320 };

/** The region to cut around a face box (a 4 : 5 portrait, the face in the upper middle), in the units of the face box. */
export function portraitRegion(face) {
  const w = 2.2 * face.w;
  const h = 1.25 * w;
  const cx = face.x + face.w / 2;
  const cy = face.y + face.h / 2;
  return { x: cx - w / 2, y: cy - 0.42 * h, w, h };
}

const smooth = (a, b, x) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

/** Keep the head and the shoulders (two ovals, soft edge) and paint everything else with the background colour. Changes `rgb` in place. */
export function matteBackground(rgb, w, h, face, bg = PORTRAIT.background) {
  const fcx = face.x + face.w / 2;
  const fcy = face.y + face.h / 2;
  const ovals = [
    { cx: fcx, cy: fcy - 0.08 * face.h, rx: 0.78 * face.w, ry: 0.98 * face.h }, // head with its hair
    { cx: fcx, cy: fcy + 1.55 * face.h, rx: 1.55 * face.w, ry: 0.95 * face.h }, // shoulders
  ];
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      let keep = 0;
      for (const o of ovals) {
        const d = Math.hypot((x + 0.5 - o.cx) / o.rx, (y + 0.5 - o.cy) / o.ry);
        keep = Math.max(keep, 1 - smooth(0.88, 1.08, d));
      }
      if (keep >= 1) continue;
      const i = (y * w + x) * 3;
      for (let c = 0; c < 3; c++) rgb[i + c] = Math.round(rgb[i + c] * keep + bg[c] * (1 - keep));
    }
  return rgb;
}

/** A JPEG of at most `maxBytes`: the size and the quality go down until it fits. @returns {Uint8Array|null} */
export function encodePortrait(rgb, w, h, maxBytes) {
  for (const [tw, th] of [
    [PORTRAIT.width, PORTRAIT.height],
    [128, 160],
    [104, 130],
  ]) {
    const small = resizeTo(rgb, w, h, tw, th);
    const rgba = new Uint8Array(tw * th * 4);
    for (let i = 0, j = 0; i < tw * th * 3; i += 3, j += 4) {
      rgba[j] = small[i];
      rgba[j + 1] = small[i + 1];
      rgba[j + 2] = small[i + 2];
      rgba[j + 3] = 255;
    }
    for (const q of [82, 70, 58, 46, 34]) {
      const out = encodeJpeg({ data: rgba, width: tw, height: th }, q);
      if (out.length <= maxBytes) return out;
    }
  }
  return null;
}

/**
 * @param {object} img   a FaceImage of the picture (see pipeline.js)
 * @param {{x:number,y:number,w:number,h:number}} face  the face box, in the pixels of the ORIGINAL picture
 * @returns {Promise<Uint8Array|null>} the JPEG of the profile photo
 */
export async function portraitOf(img, face, maxBytes) {
  const region = portraitRegion(face);
  const sc = Math.min(1, PORTRAIT.work / Math.max(region.w, region.h));
  const ow = Math.max(1, Math.round(region.w * sc));
  const oh = Math.max(1, Math.round(region.h * sc));
  const canvas = new Uint8Array(ow * oh * 3);
  for (let i = 0; i < canvas.length; i += 3) canvas.set(PORTRAIT.background, i);
  // the part of the region that is inside the picture (near an edge the rest stays background)
  const x0 = Math.max(0, Math.floor(region.x));
  const y0 = Math.max(0, Math.floor(region.y));
  const x1 = Math.min(img.width, Math.ceil(region.x + region.w));
  const y1 = Math.min(img.height, Math.ceil(region.y + region.h));
  if (x1 <= x0 || y1 <= y0) return null;
  const c = await img.crop(
    { x: x0, y: y0, w: x1 - x0, h: y1 - y0 },
    Math.max(1, Math.ceil(Math.max(x1 - x0, y1 - y0) * sc)),
  );
  const bw = Math.max(1, Math.min(ow, Math.round((x1 - x0) * sc)));
  const bh = Math.max(1, Math.min(oh, Math.round((y1 - y0) * sc)));
  const part = resizeTo(c.data, c.width, c.height, bw, bh);
  const ox = Math.round((x0 - region.x) * sc);
  const oy = Math.round((y0 - region.y) * sc);
  for (let y = 0; y < bh; y++)
    for (let x = 0; x < bw; x++) {
      const tx = ox + x;
      const ty = oy + y;
      if (tx < 0 || ty < 0 || tx >= ow || ty >= oh) continue;
      const s = (y * bw + x) * 3;
      canvas.set(part.subarray(s, s + 3), (ty * ow + tx) * 3);
    }
  matteBackground(canvas, ow, oh, {
    x: (face.x - region.x) * sc,
    y: (face.y - region.y) * sc,
    w: face.w * sc,
    h: face.h * sc,
  });
  return encodePortrait(canvas, ow, oh, maxBytes);
}
