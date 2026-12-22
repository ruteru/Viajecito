/**
 * Looking at an ID card held at any angle in front of any background: where the card is (cardFinder), which way up it is (the face printed on
 * it can only be read upright, so the picture is turned until a face is found at the left), and a view of the picture with the card upright
 * (`up`, a FaceImage) for the comparison and for reading its text. Cheap enough for every frame: the card and the face are looked for on the
 * small copy of the picture, and the full detail is only used for the crops afterwards.
 */
import { DETECT_SIDE, detect } from './pipeline';
import { resizeRgb } from './image';
import { findCard } from './cardFinder';
import { rotateRgb, rotatedImage, toRotated } from './rotate';

/** The small copy turned by `theta` and brought back to a size the detector takes (turning grows the canvas). */
export function turnedForDetection(small, theta) {
  const t = rotateRgb(small.data, small.width, small.height, theta);
  return resizeRgb(t.data, t.width, t.height, DETECT_SIDE);
}

const QUARTERS = [0, Math.PI / 2, Math.PI, (3 * Math.PI) / 2];
const strength = (f) => f.w * f.h * f.score;

/**
 * @param {object} runner  see pipeline.js
 * @param {object} img     a FaceImage of the camera picture
 * @returns {Promise<{card:object|null, theta:number, up:object, face:object|null, facePixels:number, cardBox:object|null}>}
 *   `theta` is the turn that makes the card upright, `up` the picture turned by it, `face` the portrait found on the upright card (in the
 *   coordinates of the small copy turned by `theta`), `facePixels` its width in the ORIGINAL picture, `cardBox` the card in the coordinates
 *   of `up` (with a margin), or null when no card outline was found
 */
export async function lookAtDocument(runner, img) {
  const small = await img.rgb(DETECT_SIDE);
  const card = findCard(small.data, small.width, small.height);
  // with the outline known, the card is horizontal after one turn or after that turn and a half turn; without it, any quarter turn
  const angles = card ? [card.rotation, card.rotation + Math.PI] : QUARTERS;
  let best = null;
  for (const theta of angles) {
    const turned = turnedForDetection(small, theta);
    const faces = await detect(runner, turned, { scoreThreshold: 0.6 });
    if (!faces.length) continue;
    const face = faces.reduce((a, b) => (strength(b) > strength(a) ? b : a));
    if (!best || strength(face) > strength(best.face)) best = { theta, face, turned };
    if (face.score >= 0.85) break; // clearly the right way up: no need to try the others
  }
  const theta = best ? best.theta : card ? card.rotation : 0;
  const up = rotatedImage(img, theta);
  let cardBox = null;
  if (card) {
    const pts = card.corners.map((p) => toRotated(theta, small, p));
    const k = up.width / (best ? best.turned.width : up.width);
    const m = 0.03 * Math.max(...pts.map((p) => p[0]));
    const x0 = Math.max(0, Math.min(...pts.map((p) => p[0])) * k - m * k);
    const y0 = Math.max(0, Math.min(...pts.map((p) => p[1])) * k - m * k);
    const x1 = Math.min(up.width, Math.max(...pts.map((p) => p[0])) * k + m * k);
    const y1 = Math.min(up.height, Math.max(...pts.map((p) => p[1])) * k + m * k);
    cardBox = { x: x0, y: y0, w: Math.max(1, x1 - x0), h: Math.max(1, y1 - y0) };
  }
  return {
    card,
    theta,
    up,
    face: best ? best.face : null,
    facePixels: best ? best.face.w * (up.width / best.turned.width) : 0,
    cardBox,
  };
}
