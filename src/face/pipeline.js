/**
 * From a picture to a face embedding. Nothing here knows about the phone: it takes a `runner` (executes a model) and a FaceImage.
 *
 * `runner.run(model, inputs)` where model is 'yunet', 'sface', 'fasv2', 'fasv1se' or 'faceattr', inputs is `{ name: {data: Uint8Array, dims, scale?} }`
 * (bytes are widened to float32 and multiplied by `scale`, 1 by default) and the result is `{ outputName: {data: Float32Array, dims} }`.
 */
import { alignFace } from './align';
import { spoofScore } from './antispoof';
import { faceAttributes } from './attributes';
import { LIGHTING, lightingReport } from './lighting';

/** A printed ID photo is small, low contrast and shiny: only reject it when it is really too dark or too bright to read. */
const CARD_LIGHTING = { ...LIGHTING, minContrast: 0, maxClipped: 1, maxBacklit: 0 };
import { l2normalize, sfaceInput } from './embed';
import { yunetDecode, yunetPrepare } from './yunet';

export const DETECT_SIDE = 640; // the whole picture is looked at in this size
export const CROP_SIDE = 400; // the face region is looked at again, at this size, from the original
export const MIN_FACE_PIXELS = 80; // narrower than this in the ORIGINAL picture and there is too little detail to compare

/** Faces in an RGB picture, best first. */
export async function detect(runner, img, opts) {
  const { tensor, pw, ph } = yunetPrepare(img.data, img.width, img.height);
  const out = await runner.run('yunet', { input: tensor });
  return yunetDecode(out, pw, ph, opts);
}

export async function embedAligned(runner, aligned, { bgr = true } = {}) {
  const out = await runner.run('sface', { data: sfaceInput(aligned, { bgr }) });
  return l2normalize(out.fc1.data);
}

const area = (f) => f.w * f.h;

/**
 * @param {object} image  a FaceImage ({width, height, rgb(maxSide), crop(box, maxSide)})
 * @param {{requireSingle?:boolean, minFacePixels?:number}} [o]
 *        `requireSingle`: refuse a picture with a second large face (the selfie); the card may carry a small second portrait (ignored)
 * @returns {Promise<{ok:true, embedding:Float32Array, landmarks:number[][], box:object, imageSize:{width:number,height:number}, facePixels:number}
 *                 | {ok:false, reason:'NO_FACE'|'MANY_FACES'|'TOO_SMALL'}>}
 *          `landmarks` and `box` are in the coordinates of the downscaled whole picture (what liveness uses)
 */
export async function analyzeFace(
  runner,
  image,
  {
    requireSingle = false,
    minFacePixels = MIN_FACE_PIXELS,
    bgr = true,
    spoofCheck = false,
    inspect = false,
  } = {},
) {
  const small = await image.rgb(DETECT_SIDE);
  const faces = await detect(runner, small, { scoreThreshold: 0.6 });
  if (!faces.length) return { ok: false, reason: 'NO_FACE' };
  const main = faces.reduce((a, b) => (area(b) * b.score > area(a) * a.score ? b : a));
  if (requireSingle && faces.some((f) => f !== main && area(f) > 0.35 * area(main)))
    return { ok: false, reason: 'MANY_FACES' };

  // is it a living face? looked at in the whole picture, with its surroundings (a screen edge or a sheet of paper gives it away)
  const spoof = spoofCheck
    ? await spoofScore(runner, small.data, small.width, small.height, main)
    : null;

  // what the face looks like to a person: the light on it, and what is on it (glasses, a mask, closed eyes)
  const lighting = inspect ? lightingReport(small.data, small.width, small.height, main) : null;
  const attributes = inspect
    ? await faceAttributes(runner, small.data, small.width, small.height, main)
    : null;

  const k = image.width / small.width; // small coordinates to original coordinates
  const facePixels = main.w * k;
  if (facePixels < minFacePixels) return { ok: false, reason: 'TOO_SMALL' };

  const m = 0.6;
  const region = {
    x: (main.x - m * main.w) * k,
    y: (main.y - m * main.h) * k,
    w: main.w * (1 + 2 * m) * k,
    h: main.h * (1 + 2 * m) * k,
  };
  const crop = await image.crop(region, CROP_SIDE);
  const again = await detect(runner, crop, { scoreThreshold: 0.5 });
  if (!again.length) return { ok: false, reason: 'NO_FACE' };
  const face = again.reduce((a, b) => (area(b) > area(a) ? b : a));
  const embedding = await embedAligned(
    runner,
    alignFace(crop.data, crop.width, crop.height, face.landmarks),
    { bgr },
  );
  return {
    ok: true,
    embedding,
    landmarks: main.landmarks,
    box: main,
    imageSize: { width: small.width, height: small.height },
    facePixels,
    spoof,
    lighting,
    attributes,
  };
}

/**
 * A quick look at a frame, without comparing anything: is there one face, is the light good, what is on the face. Used to stop a check
 * that cannot work (bad light, glasses, a mask) before it starts, and on every frame of the challenge for the light.
 * @returns {Promise<{ok:true, box:object, landmarks:number[][], imageSize:object, lighting:object, attributes:object|null} | {ok:false, reason:'NO_FACE'|'MANY_FACES'}>}
 */
export async function inspectFace(runner, image, { attributes = true } = {}) {
  const small = await image.rgb(DETECT_SIDE);
  const faces = await detect(runner, small, { scoreThreshold: 0.6 });
  if (!faces.length) return { ok: false, reason: 'NO_FACE' };
  const main = faces.reduce((a, b) => (area(b) * b.score > area(a) * a.score ? b : a));
  if (faces.some((f) => f !== main && area(f) > 0.35 * area(main)))
    return { ok: false, reason: 'MANY_FACES' };
  return {
    ok: true,
    box: main,
    landmarks: main.landmarks,
    imageSize: { width: small.width, height: small.height },
    lighting: lightingReport(small.data, small.width, small.height, main),
    attributes: attributes
      ? await faceAttributes(runner, small.data, small.width, small.height, main)
      : null,
  };
}
