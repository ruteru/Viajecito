/**
 * What is on the face: eyeglasses, sunglasses, a mask, closed eyes. FaceAttribNet (Qualcomm AI Hub, BSD-3) looks at a 128 x 128 crop of the face
 * and gives five INDEPENDENT probabilities: left eye open, right eye open, eyeglasses, mask, sunglasses.
 *
 * Why they matter: sunglasses and glasses change how the face looks to the recognition model and hide the eyes the other checks rely on; a
 * mask or a scarf hides the mouth and nose; closed eyes make the frame useless. The person is asked to take them off before the check.
 *
 * "Mask" here means what the model was trained on: surgical and cloth masks, scarves. It does NOT detect a realistic silicone mask made to
 * look like somebody's face: nothing in this app can (that needs depth or infrared sensing, or a person looking), see docs/KYC.md.
 */
import { resizeTo } from './image';
import { ATTRIBUTES } from './models';

export const ATTR_SIDE = 128;
export const ATTR_NAMES = ['leftEyeOpen', 'rightEyeOpen', 'glasses', 'mask', 'sunglasses'];

/** The face box cut from the picture (never beyond it), resized to 128 x 128, as planar RGB bytes; the runner scales them to 0..1. */
export function attributeInput(rgb, w, h, box) {
  const x1 = Math.max(0, Math.trunc(box.x));
  const y1 = Math.max(0, Math.trunc(box.y));
  const x2 = Math.min(w, Math.trunc(box.x + box.w));
  const y2 = Math.min(h, Math.trunc(box.y + box.h));
  const cw = Math.max(1, x2 - x1);
  const ch = Math.max(1, y2 - y1);
  const crop = new Uint8Array(cw * ch * 3);
  for (let y = 0; y < ch; y++)
    crop.set(rgb.subarray(((y1 + y) * w + x1) * 3, ((y1 + y) * w + x1 + cw) * 3), y * cw * 3);
  const r = resizeTo(crop, cw, ch, ATTR_SIDE, ATTR_SIDE);
  const plane = ATTR_SIDE * ATTR_SIDE;
  const data = new Uint8Array(3 * plane);
  for (let i = 0; i < plane; i++) for (let c = 0; c < 3; c++) data[c * plane + i] = r[i * 3 + c];
  return { data, dims: [1, 3, ATTR_SIDE, ATTR_SIDE], scale: 1 / 255 };
}

/** @returns {Promise<{leftEyeOpen:number, rightEyeOpen:number, glasses:number, mask:number, sunglasses:number}>} */
export async function faceAttributes(runner, rgb, w, h, box) {
  const out = await runner.run('faceattr', { image: attributeInput(rgb, w, h, box) });
  const p = out.probability.data;
  return Object.fromEntries(ATTR_NAMES.map((n, i) => [n, p[i]]));
}

/**
 * What to ask the person to fix, from the attributes of the frames facing the camera. Averaged, so one odd frame does not decide.
 * @returns {('SUNGLASSES'|'GLASSES'|'MASK'|'EYES_CLOSED')[]}
 */
export function attributeProblems(list, t = ATTRIBUTES) {
  if (!list.length) return [];
  const mean = (k) => list.reduce((a, x) => a + x[k], 0) / list.length;
  const out = [];
  if (mean('sunglasses') >= t.sunglasses) out.push('SUNGLASSES');
  else if (mean('glasses') >= t.glasses) out.push('GLASSES');
  if (mean('mask') >= t.mask) out.push('MASK');
  if ((mean('leftEyeOpen') + mean('rightEyeOpen')) / 2 < t.eyeOpen) out.push('EYES_CLOSED');
  return out;
}
