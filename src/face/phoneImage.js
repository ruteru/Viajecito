/** A FaceImage over a picture file on the phone, using the native image tools so a 12 megapixel photo is never decoded in JavaScript. */
import { manipulateAsync, SaveFormat } from 'expo-image-manipulator';
import { b64ToBytes } from './b64';
import { decodeJpeg } from './image';

const toRgb = (r) => decodeJpeg(b64ToBytes(r.base64));
const jpeg = { format: SaveFormat.JPEG, compress: 0.92, base64: true };

/** @param {string} uri  @param {{width:number,height:number}} size  the pixel size the camera reported for this file */
export function uriImage(uri, { width, height }) {
  return {
    width,
    height,
    rgb: async (maxSide) => {
      const s = Math.min(1, maxSide / Math.max(width, height));
      const actions = s < 1 ? [{ resize: { width: Math.round(width * s) } }] : [];
      return toRgb(await manipulateAsync(uri, actions, jpeg));
    },
    crop: async (box, maxSide) => {
      const x = Math.max(0, Math.floor(box.x));
      const y = Math.max(0, Math.floor(box.y));
      const w = Math.max(1, Math.min(width - x, Math.ceil(box.w)));
      const h = Math.max(1, Math.min(height - y, Math.ceil(box.h)));
      const s = Math.min(1, maxSide / Math.max(w, h));
      const actions = [{ crop: { originX: x, originY: y, width: w, height: h } }];
      if (s < 1) actions.push({ resize: { width: Math.max(1, Math.round(w * s)) } });
      return toRgb(await manipulateAsync(uri, actions, jpeg));
    },
  };
}

/** A small JPEG of a picture, at most `maxBytes` (the credential carries the photo, so every byte is sent to the counterpart). */
export async function shrinkJpeg(uri, maxBytes) {
  for (const [width, compress] of [
    [180, 0.5],
    [160, 0.4],
    [140, 0.3],
    [120, 0.25],
  ]) {
    const out = await manipulateAsync(uri, [{ resize: { width } }], {
      compress,
      format: SaveFormat.JPEG,
      base64: true,
    });
    const bytes = b64ToBytes(out.base64 ?? '');
    if (bytes.length > 0 && bytes.length <= maxBytes) return bytes;
  }
  return null;
}
