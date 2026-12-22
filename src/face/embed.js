import { SIZE } from './align';

/**
 * 112 x 112 RGB bytes to the planar tensor SFace takes (the runner widens bytes to float32 without scaling). The model was fed OpenCV images,
 * so the default channel order is BGR (checked against OpenCV on real photos: RGB scored 0.544, BGR 0.561, OpenCV 0.564).
 */
export function sfaceInput(aligned, { bgr = true } = {}) {
  const plane = SIZE * SIZE;
  const data = new Uint8Array(3 * plane);
  const order = bgr ? [2, 1, 0] : [0, 1, 2];
  for (let i = 0; i < plane; i++)
    for (let c = 0; c < 3; c++) data[c * plane + i] = aligned[i * 3 + order[c]];
  return { data, dims: [1, 3, SIZE, SIZE] };
}

export function l2normalize(v) {
  let s = 0;
  for (let i = 0; i < v.length; i++) s += v[i] * v[i];
  const n = Math.sqrt(s) || 1;
  const out = new Float32Array(v.length);
  for (let i = 0; i < v.length; i++) out[i] = v[i] / n;
  return out;
}

/** Cosine similarity of two embeddings (already normalised or not). */
export function cosine(a, b) {
  let dot = 0;
  let na = 0;
  let nb = 0;
  for (let i = 0; i < a.length; i++) {
    dot += a[i] * b[i];
    na += a[i] * a[i];
    nb += b[i] * b[i];
  }
  return dot / (Math.sqrt(na) * Math.sqrt(nb) || 1);
}
