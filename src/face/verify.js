import {
  MATCH_THRESHOLD,
  REAL_FLOOR,
  REAL_THRESHOLD,
  REQUIRE_GOOD_LIGHT,
  REQUIRE_LIGHT_RESPONSE,
  REQUIRE_RELIEF,
} from './models';
import { attributeProblems } from './attributes';
import { cosine } from './embed';

/**
 * Decide from the embeddings and the anti spoofing scores. All frames are of a person who passed the liveness challenge.
 * @param {{idEmbedding:Float32Array, before:Float32Array[], after:Float32Array[], spoof:number[], light?:{ok:boolean,delta:number}, threshold?:number}} o
 *        `spoof` are the "real" probabilities of the frames compared; without them the answer is no (fail closed)
 * @returns {{match:boolean, sameFace:boolean, real:boolean, score:number, worst:number, realScore:number, consistent:boolean, reasons:string[]}}
 */
export function decideFaceMatch({
  idEmbedding,
  before,
  after,
  spoof = [],
  light = null,
  requireLight = REQUIRE_LIGHT_RESPONSE,
  attributes = [],
  lighting = [],
  relief = null,
  requireRelief = REQUIRE_RELIEF,
  requireGoodLight = REQUIRE_GOOD_LIGHT,
  threshold = MATCH_THRESHOLD,
}) {
  const none = {
    match: false,
    sameFace: false,
    real: false,
    score: 0,
    worst: 0,
    realScore: 0,
    consistent: false,
    reasons: ['NO_FRAMES'],
  };
  const frames = [...before, ...after];
  if (!idEmbedding || !frames.length || !before.length || !after.length) return none;
  const scores = frames.map((e) => cosine(idEmbedding, e));
  const score = scores.reduce((a, b) => a + b, 0) / scores.length;
  const worst = Math.min(...scores);
  // the person before the turn is the person after it (nobody swapped in the middle)
  const consistent = cosine(before[0], after[0]) >= 0.5;
  const realScore = spoof.length ? spoof.reduce((a, b) => a + b, 0) / spoof.length : 0;
  const real = spoof.length > 0 && realScore >= REAL_THRESHOLD && Math.min(...spoof) >= REAL_FLOOR;
  const reasons = [];
  if (score < threshold) reasons.push('LOW_SCORE');
  if (worst < threshold - 0.08) reasons.push('INCONSISTENT_FRAMES');
  if (!consistent) reasons.push('SWAPPED');
  if (!spoof.length) reasons.push('NO_SPOOF_CHECK');
  else if (!real) reasons.push('SPOOF_SUSPECTED');
  // the light response is always reported; it only blocks once it has been calibrated (models.js)
  if (requireLight && !(light && light.ok)) reasons.push('NO_LIGHT_RESPONSE');
  // what is on the face and how it is lit, on the frames facing the camera
  const accessories = attributeProblems(attributes);
  for (const a of accessories) reasons.push(a);
  const lightProblem = lighting.find((l) => !l.ok)?.problem ?? null;
  if (requireGoodLight && lightProblem) reasons.push(`LIGHT_${lightProblem}`);
  // depth from the head turn: always reported, blocks only when switched on
  if (requireRelief && !(relief && relief.ok)) reasons.push('FLAT_FACE');
  const lightOk = !!(light && light.ok);
  const sameFace = !reasons.some((r) =>
    ['LOW_SCORE', 'INCONSISTENT_FRAMES', 'SWAPPED'].includes(r),
  );
  return {
    match: reasons.length === 0,
    sameFace,
    real,
    lightOk,
    light,
    relief,
    accessories,
    lightProblem,
    score,
    worst,
    realScore,
    consistent,
    reasons,
  };
}

/**
 * The same live frames compared with more than one reference face (for a driver: the photo on the licence AND the photo of the verified
 * passenger identity). All must match. `failedRef` is the index of the first reference the person did not match, or null.
 */
export function combineDecisions(decisions) {
  const failedRef = decisions.findIndex((d) => !d.sameFace);
  const reasons = [...new Set(decisions.flatMap((d) => d.reasons))];
  return {
    ...decisions[0],
    match: decisions.every((d) => d.match),
    sameFace: decisions.every((d) => d.sameFace),
    score: Math.min(...decisions.map((d) => d.score)),
    scores: decisions.map((d) => d.score),
    reasons,
    failedRef: failedRef === -1 ? null : failedRef,
  };
}
