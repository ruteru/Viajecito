/**
 * YuNet face detector: image preparation and decoding of its 12 outputs, following OpenCV's FaceDetectorYN.
 * Landmarks are in the image's own left to right order: [right eye of the person, left eye, nose tip, right mouth corner, left mouth corner].
 */
const STRIDES = [8, 16, 32];

export const YUNET_SIDE = 640; // this model takes a fixed 640 x 640 input

/** RGB bytes (at most 640 on each side) to the planar BGR bytes the model takes, padded with zeros on the right and bottom to 640 x 640. */
export function yunetPrepare(rgb, w, h) {
  if (w > YUNET_SIDE || h > YUNET_SIDE)
    throw new RangeError('picture larger than the detector input');
  const pw = YUNET_SIDE;
  const ph = YUNET_SIDE;
  const plane = pw * ph;
  const data = new Uint8Array(3 * plane);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const s = (y * w + x) * 3;
      const d = y * pw + x;
      data[d] = rgb[s + 2];
      data[plane + d] = rgb[s + 1];
      data[2 * plane + d] = rgb[s];
    }
  }
  return { tensor: { data, dims: [1, 3, ph, pw] }, pw, ph };
}

const clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);

function iou(a, b) {
  const x1 = Math.max(a.x, b.x);
  const y1 = Math.max(a.y, b.y);
  const x2 = Math.min(a.x + a.w, b.x + b.w);
  const y2 = Math.min(a.y + a.h, b.y + b.h);
  const inter = Math.max(0, x2 - x1) * Math.max(0, y2 - y1);
  return inter / (a.w * a.h + b.w * b.h - inter || 1);
}

/**
 * @param {Record<string,{data:Float32Array}>} out  the model outputs by name
 * @param {number} pw padded width    @param {number} ph padded height
 * @returns {{x:number,y:number,w:number,h:number,score:number,landmarks:number[][]}[]}  best first
 */
export function yunetDecode(
  out,
  pw,
  ph,
  { scoreThreshold = 0.6, nmsThreshold = 0.3, topK = 20 } = {},
) {
  const found = [];
  for (const s of STRIDES) {
    const cols = pw / s;
    const rows = ph / s;
    const cls = out[`cls_${s}`].data;
    const obj = out[`obj_${s}`].data;
    const bbox = out[`bbox_${s}`].data;
    const kps = out[`kps_${s}`].data;
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const i = r * cols + c;
        const score = Math.sqrt(clamp01(cls[i]) * clamp01(obj[i]));
        if (score < scoreThreshold) continue;
        const cx = (c + bbox[i * 4]) * s;
        const cy = (r + bbox[i * 4 + 1]) * s;
        const w = Math.exp(bbox[i * 4 + 2]) * s;
        const h = Math.exp(bbox[i * 4 + 3]) * s;
        const landmarks = [];
        for (let n = 0; n < 5; n++)
          landmarks.push([(kps[i * 10 + 2 * n] + c) * s, (kps[i * 10 + 2 * n + 1] + r) * s]);
        found.push({ x: cx - w / 2, y: cy - h / 2, w, h, score, landmarks });
      }
    }
  }
  found.sort((a, b) => b.score - a.score);
  const kept = [];
  for (const f of found) {
    if (kept.length >= topK) break;
    if (kept.every((k) => iou(k, f) <= nmsThreshold)) kept.push(f);
  }
  return kept;
}
