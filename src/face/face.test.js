/** @jest-environment node */
import fs from 'fs';
import path from 'path';
import { createHash } from 'crypto';
import { alignFace, REFERENCE, SIZE, similarity } from './align';
import { cosine, l2normalize, sfaceInput } from './embed';
import { yunetDecode, yunetPrepare } from './yunet';
import { PAD_SIDE, padCropBox, padInput, realProbability } from './antispoof';
import {
  LivenessChallenge,
  SIDES,
  pitchProxy,
  randomDirections,
  turnSequence,
  yawProxy,
} from './liveness';
import { lightPlan, lightResponse, meanColor, redness, skinRegion } from './reflectance';
import { combineDecisions, decideFaceMatch } from './verify';
import { cropRgb, resizeRgb } from './image';
import { FACE_FILES, MATCH_THRESHOLD, REAL_THRESHOLD } from './models';
import { lightingReport } from './lighting';
import { faceRelief, noseDepth } from './depth';
import { ATTR_SIDE, attributeInput, attributeProblems, faceAttributes } from './attributes';
import { resizeTo } from './image';

describe('geometry', () => {
  it('finds the similarity that carries points onto the reference, and the identity when they already are', () => {
    const t = similarity(REFERENCE, REFERENCE);
    expect(t.a).toBeCloseTo(1, 6);
    expect(t.b).toBeCloseTo(0, 6);
    // the same landmarks scaled by 3, rotated by 20 degrees and shifted
    const th = (20 * Math.PI) / 180;
    const moved = REFERENCE.map(([x, y]) => [
      3 * (x * Math.cos(th) - y * Math.sin(th)) + 50,
      3 * (x * Math.sin(th) + y * Math.cos(th)) + 80,
    ]);
    const back = similarity(moved, REFERENCE);
    for (let i = 0; i < 5; i++) {
      const [x, y] = moved[i];
      expect(back.a * x - back.b * y + back.tx).toBeCloseTo(REFERENCE[i][0], 4);
      expect(back.b * x + back.a * y + back.ty).toBeCloseTo(REFERENCE[i][1], 4);
    }
  });

  it('aligns an image so a marker at a landmark lands on the reference position', () => {
    const w = 300;
    const h = 300;
    const rgb = new Uint8Array(w * h * 3);
    // a bright square around the "nose" landmark of a face scaled by 2 and placed at (100, 60)
    const lm = REFERENCE.map(([x, y]) => [2 * x + 100, 2 * y + 60]);
    for (let y = -4; y <= 4; y++)
      for (let x = -4; x <= 4; x++)
        rgb.set([255, 255, 255], ((Math.round(lm[2][1]) + y) * w + Math.round(lm[2][0]) + x) * 3);
    const out = alignFace(rgb, w, h, lm);
    const at = (x, y) => out[(Math.round(y) * SIZE + Math.round(x)) * 3];
    expect(at(REFERENCE[2][0], REFERENCE[2][1])).toBeGreaterThan(200);
    expect(at(10, 10)).toBe(0);
  });

  it('prepares the detector input as planar BGR padded to the fixed size, and refuses bigger pictures', () => {
    const rgb = Uint8Array.from([1, 2, 3, 4, 5, 6]); // two pixels
    const { tensor, pw, ph } = yunetPrepare(rgb, 2, 1);
    expect(tensor.dims).toEqual([1, 3, 640, 640]);
    expect([pw, ph]).toEqual([640, 640]);
    expect([tensor.data[0], tensor.data[1]]).toEqual([3, 6]); // blue plane first
    expect([tensor.data[640 * 640], tensor.data[2 * 640 * 640]]).toEqual([2, 1]);
    expect(() => yunetPrepare(new Uint8Array(0), 700, 10)).toThrow();
  });

  it('decodes detections like OpenCV does: cell offsets, exponent sizes, score as the root of class times objectness, then NMS', () => {
    const mk = (n, per) => ({ data: new Float32Array(n * per) });
    const out = {};
    for (const s of [8, 16, 32]) {
      const n = (640 / s) ** 2;
      out[`cls_${s}`] = mk(n, 1);
      out[`obj_${s}`] = mk(n, 1);
      out[`bbox_${s}`] = mk(n, 4);
      out[`kps_${s}`] = mk(n, 10);
    }
    // stride 16, cell (row 10, col 20): a face centred at ((20+0.5)*16, (10+0.5)*16) of size 64 x 80
    const i = 10 * 40 + 20;
    out.cls_16.data[i] = 0.9;
    out.obj_16.data[i] = 0.9;
    out.bbox_16.data.set([0.5, 0.5, Math.log(4), Math.log(5)], i * 4);
    out.kps_16.data.set([-1, 0, 1, 0, 0, 1, -1, 2, 1, 2], i * 10);
    // a near duplicate in the neighbouring cell, which NMS must drop
    out.cls_16.data[i + 1] = 0.8;
    out.obj_16.data[i + 1] = 0.8;
    out.bbox_16.data.set([-0.5, 0.5, Math.log(4), Math.log(5)], (i + 1) * 4);
    const faces = yunetDecode(out, 640, 640, { scoreThreshold: 0.6 });
    expect(faces).toHaveLength(1);
    const f = faces[0];
    expect(f.score).toBeCloseTo(0.9, 5);
    expect(f.w).toBeCloseTo(64, 4);
    expect(f.h).toBeCloseTo(80, 4);
    expect(f.x).toBeCloseTo(20.5 * 16 - 32, 4);
    expect(f.landmarks[2]).toEqual([20 * 16, 11 * 16]);
  });

  it('resizes and crops RGB pictures', () => {
    const w = 8;
    const h = 4;
    const rgb = new Uint8Array(w * h * 3).fill(10);
    const small = resizeRgb(rgb, w, h, 4);
    expect([small.width, small.height]).toEqual([4, 2]);
    expect(small.data[0]).toBe(10);
    expect(resizeRgb(rgb, w, h, 100).width).toBe(8); // never upscales
    expect(cropRgb(rgb, w, h, { x: -5, y: 1, w: 100, h: 100 })).toMatchObject({
      width: 8,
      height: 3,
    });
  });
});

describe('anti spoofing input', () => {
  it('crops like the reference implementation: scaled about the centre and kept inside the picture', () => {
    expect(padCropBox({ x: 100, y: 100, w: 100, h: 100 }, 1000, 1000, 2.7)).toEqual({
      x1: 15,
      y1: 15,
      x2: 285,
      y2: 285,
    });
    // near the border the scale is capped by the picture size and the box is clipped, not shifted (as the reference does)
    const b = padCropBox({ x: 0, y: 0, w: 400, h: 400 }, 500, 500, 4);
    expect(b.x1).toBe(0);
    expect(b.x2).toBe(449);
  });

  it('resizes to 80 x 80 as planar BGR bytes', () => {
    const w = 120;
    const h = 120;
    const rgb = new Uint8Array(w * h * 3);
    for (let i = 0; i < w * h; i++) rgb.set([200, 100, 50], i * 3); // R, G, B
    const t = padInput(rgb, w, h, { x: 30, y: 30, w: 40, h: 40 }, 2.7);
    expect(t.dims).toEqual([1, 3, PAD_SIDE, PAD_SIDE]);
    expect([t.data[0], t.data[PAD_SIDE * PAD_SIDE], t.data[2 * PAD_SIDE * PAD_SIDE]]).toEqual([
      50, 100, 200,
    ]); // blue first
  });

  it('turns logits into the probability of "real" (index 1)', () => {
    expect(realProbability([0, 10, 0])).toBeGreaterThan(0.99);
    expect(realProbability([0, 0, 10])).toBeLessThan(0.01);
    expect(realProbability([1, 1, 1])).toBeCloseTo(1 / 3);
  });
});

describe('comparing embeddings', () => {
  it('cosine similarity and normalisation', () => {
    expect(cosine([1, 0], [1, 0])).toBeCloseTo(1);
    expect(cosine([1, 0], [0, 1])).toBeCloseTo(0);
    expect(cosine([1, 2, 3], [-1, -2, -3])).toBeCloseTo(-1);
    const n = l2normalize(Float32Array.of(3, 4));
    expect(n[0]).toBeCloseTo(0.6);
    expect(sfaceInput(new Uint8Array(112 * 112 * 3).fill(7)).dims).toEqual([1, 3, 112, 112]);
  });

  const e = (...v) => l2normalize(Float32Array.from(v));
  const id = e(1, 0.1, 0);

  it('accepts the same person, refuses a different one, and refuses a swap in the middle', () => {
    const same = decideFaceMatch({
      idEmbedding: id,
      before: [e(1, 0.2, 0.1)],
      after: [e(1, 0, 0.1)],
      spoof: [0.99],
    });
    expect(same.match).toBe(true);
    const other = decideFaceMatch({
      idEmbedding: id,
      before: [e(0, 1, 0)],
      after: [e(0, 1, 0.1)],
      spoof: [0.99],
    });
    expect(other.match).toBe(false);
    expect(other.reasons).toContain('LOW_SCORE');
    const swapped = decideFaceMatch({
      idEmbedding: id,
      before: [e(1, 0.1, 0)],
      after: [e(0.1, 0.1, 1)],
      spoof: [0.99],
    });
    expect(swapped.reasons).toContain('SWAPPED');
    expect(decideFaceMatch({ idEmbedding: id, before: [], after: [] }).match).toBe(false);
    // the right face, shown as a picture: refused. And with no anti spoofing scores at all the answer is no.
    const printed = decideFaceMatch({
      idEmbedding: id,
      before: [e(1, 0.2, 0.1)],
      after: [e(1, 0, 0.1)],
      spoof: [0.2, 0.3],
    });
    expect(printed.match).toBe(false);
    expect(printed.sameFace).toBe(true);
    expect(printed.real).toBe(false);
    expect(printed.reasons).toContain('SPOOF_SUSPECTED');
    expect(
      decideFaceMatch({ idEmbedding: id, before: [e(1, 0.2, 0.1)], after: [e(1, 0, 0.1)] }).reasons,
    ).toContain('NO_SPOOF_CHECK');
    // one bad frame among good ones is enough
    expect(
      decideFaceMatch({
        idEmbedding: id,
        before: [e(1, 0.2, 0.1)],
        after: [e(1, 0, 0.1)],
        spoof: [0.99, 0.3],
      }).real,
    ).toBe(false);
    expect(MATCH_THRESHOLD).toBeGreaterThan(0.363);
  });
});

describe('one live face against two reference faces (the licence and the verified identity)', () => {
  const e = (...v) => l2normalize(Float32Array.from(v));
  const licence = e(1, 0.1, 0);
  const sameAsLicence = e(1, 0.2, 0.1);
  const frames = { before: [sameAsLicence], after: [e(1, 0, 0.1)], spoof: [0.99] };

  it('passes only when the person matches both', () => {
    const d = combineDecisions([
      decideFaceMatch({ idEmbedding: licence, ...frames }),
      decideFaceMatch({ idEmbedding: e(1, 0.15, 0.05), ...frames }),
    ]);
    expect(d).toMatchObject({ match: true, failedRef: null });
  });

  it('says which reference failed: a licence of somebody else, or a face that is not the verified one', () => {
    const verified = e(0, 1, 0); // another person than the live one
    const wrongLicence = combineDecisions([
      decideFaceMatch({ idEmbedding: verified, ...frames }),
      decideFaceMatch({ idEmbedding: licence, ...frames }),
    ]);
    expect(wrongLicence).toMatchObject({ match: false, failedRef: 0 });
    const wrongPerson = combineDecisions([
      decideFaceMatch({ idEmbedding: licence, ...frames }),
      decideFaceMatch({ idEmbedding: verified, ...frames }),
    ]);
    expect(wrongPerson).toMatchObject({ match: false, failedRef: 1 });
    expect(wrongPerson.score).toBeLessThan(0.3); // the lowest of the two
  });
});

describe('liveness', () => {
  // landmarks of a face 100 px wide: eyes 40 apart, nose displaced sideways by `yaw` times the eye distance
  const frame = (yaw, width = 100, imageWidth = 320) => ({
    landmarks: [
      [130, 100],
      [170, 100],
      [150 + 40 * yaw, 120],
      [135, 140],
      [165, 140],
    ],
    box: { w: width },
    imageWidth,
    frameRef: yaw,
  });
  const clock = (() => {
    let t = 0;
    return { now: () => t, set: (v) => (t = v) };
  })();

  it('measures how far the nose is from the middle of the eyes in eye distances', () => {
    expect(yawProxy(frame(0).landmarks)).toBeCloseTo(0);
    expect(yawProxy(frame(0.3).landmarks)).toBeCloseTo(0.3);
    expect(yawProxy(frame(-0.3).landmarks)).toBeCloseTo(-0.3);
  });

  it('passes front, turn to the asked side, back to front', () => {
    clock.set(0);
    const c = new LivenessChallenge({ direction: 1, nowMs: clock.now });
    for (const y of [0.02, 0.03, 0.15, 0.25, 0.3, 0.05, 0.02]) c.feed(frame(y));
    expect(c.phase).toBe('DONE');
    const k = c.keyFrames();
    expect(k.before.length).toBeGreaterThan(0);
    expect(k.after.length).toBeGreaterThan(0);
  });

  it('does not pass for a still picture, a turn to the wrong side, or too long a wait', () => {
    clock.set(0);
    const still = new LivenessChallenge({ direction: 1, nowMs: clock.now });
    for (let i = 0; i < 30; i++) still.feed(frame(0.01)); // a held photo: the nose never leaves the middle
    expect(still.phase).toBe('TURN');
    const wrong = new LivenessChallenge({ direction: 1, nowMs: clock.now });
    for (const y of [0, 0, -0.3, -0.3, -0.3, 0, 0]) wrong.feed(frame(y));
    expect(wrong.done).toBe(false);
    const slow = new LivenessChallenge({ direction: -1, nowMs: clock.now });
    clock.set(160_000);
    expect(slow.feed(frame(0))).toBe('TIMEOUT');
  });

  it('ignores frames with no face or a face that is too small', () => {
    clock.set(0);
    const c = new LivenessChallenge({ direction: 1, nowMs: clock.now });
    c.feed(frame(0));
    c.feed(null);
    c.feed(frame(0, 10)); // 10 px of 320
    expect(c.phase).toBe('FRONT');
  });
});

describe('a random sequence of turns', () => {
  const frame = (yaw) => ({
    landmarks: [
      [130, 100],
      [170, 100],
      [150 + 40 * yaw, 120],
      [135, 140],
      [165, 140],
    ],
    box: { w: 100 },
    imageWidth: 320,
    frameRef: yaw,
  });
  const run = (c, yaws) => {
    for (const y of yaws) c.feed(frame(y));
    return c.phase;
  };

  it('draws directions from random bytes', () => {
    expect(randomDirections(() => Uint8Array.of(1, 2, 3), 3)).toEqual([1, -1, 1]);
    expect(randomDirections(() => Uint8Array.of(0, 0), 2)).toEqual([-1, -1]);
  });

  it('needs every turn, in order and on the asked side, with a hold facing the camera between them', () => {
    const c = new LivenessChallenge({ directions: [1, -1, 1] });
    expect(run(c, [0, 0, 0.3, 0.3, 0, 0])).toBe('TURN'); // first turn done, back to the front, now the second turn (to -1)
    expect(c.turnIndex).toBe(1);
    expect(run(c, [0.3, 0.3])).toBe('TURN'); // the wrong side for the second turn: nothing counts
    expect(run(c, [-0.3, -0.3, 0, 0])).toBe('TURN');
    expect(c.turnIndex).toBe(2);
    expect(run(c, [0.3, 0.3, 0, 0])).toBe('DONE');
  });

  it('a recording of the wrong sequence does not pass', () => {
    const c = new LivenessChallenge({ directions: [1, -1, 1] });
    expect(run(c, [0, 0, -0.3, -0.3, 0, 0, 0.3, 0.3, 0, 0, -0.3, -0.3, 0, 0])).not.toBe('DONE');
  });

  it('keeps frames facing the camera from before, between and after the turns', () => {
    const c = new LivenessChallenge({ directions: [1, -1] });
    run(c, [0.02, 0.03, 0.3, 0.3, 0.01, 0.02, -0.3, -0.3, 0.04, 0.0]);
    expect(c.done).toBe(true);
    const k = c.keyFrames();
    expect(k.before.length).toBeGreaterThan(0);
    expect(k.after.length).toBeGreaterThan(0);
    expect(k.middle).toHaveLength(1);
  });

  it('gives the depth measurement the landmarks of every frame, exactly as the face step calls it', () => {
    const c = new LivenessChallenge({ directions: [1, -1] });
    run(c, [0.02, 0.03, 0.3, 0.3, 0.01, 0.02, -0.3, -0.3, 0.04, 0.0]);
    const { front, turned } = c.reliefInput();
    expect(front.length).toBeGreaterThan(0);
    for (const l of [...front, ...turned]) expect(l).toHaveLength(5); // an undefined here broke the check on a real phone
    expect(() => faceRelief(front, turned)).not.toThrow();
  });
});

describe('light response', () => {
  const color = (r, g, b) => ({ r, g, b });

  it('measures the redness of a region of a picture', () => {
    const w = 10;
    const h = 10;
    const rgb = new Uint8Array(w * h * 3);
    for (let i = 0; i < w * h; i++) rgb.set([200, 100, 50], i * 3);
    const m = meanColor(rgb, w, h, skinRegion({ x: 0, y: 0, w: 10, h: 10 }));
    expect(m).toEqual({ r: 200, g: 100, b: 50 });
    expect(redness(m)).toBeCloseTo(150 / 350);
  });

  it('makes a balanced random plan', () => {
    const plan = lightPlan((n) => Uint8Array.from({ length: n }, (_, i) => i * 37 + 11), 8);
    expect(plan.filter((x) => x === 'RED')).toHaveLength(4);
    expect(plan.filter((x) => x === 'BLUE')).toHaveLength(4);
  });

  it('a face that follows the light passes; one that ignores it, or too few pictures, does not', () => {
    const follow = [
      ...Array(4).fill({ state: 'RED', color: color(180, 100, 80) }),
      ...Array(4).fill({ state: 'BLUE', color: color(150, 100, 110) }),
    ];
    expect(lightResponse(follow).ok).toBe(true);
    const ignore = [
      ...Array(4).fill({ state: 'RED', color: color(160, 100, 90) }),
      ...Array(4).fill({ state: 'BLUE', color: color(160, 100, 90) }),
    ];
    expect(lightResponse(ignore).ok).toBe(false);
    expect(lightResponse(follow.slice(0, 3)).ok).toBe(false);
  });

  it('only blocks the decision when it is required, but is always reported', () => {
    const e = (...v) => l2normalize(Float32Array.from(v));
    const base = {
      idEmbedding: e(1, 0.1, 0),
      before: [e(1, 0.2, 0.1)],
      after: [e(1, 0, 0.1)],
      spoof: [0.99],
    };
    const ignored = { ok: false, delta: 0.001 };
    expect(decideFaceMatch({ ...base, light: ignored }).match).toBe(true);
    expect(decideFaceMatch({ ...base, light: ignored, requireLight: true }).reasons).toContain(
      'NO_LIGHT_RESPONSE',
    );
    expect(
      decideFaceMatch({ ...base, light: { ok: true, delta: 0.03 }, requireLight: true }).match,
    ).toBe(true);
    expect(decideFaceMatch({ ...base, light: ignored }).lightOk).toBe(false);
  });
});

describe('lighting', () => {
  const W = 200;
  const box = { x: 60, y: 50, w: 80, h: 100 };
  /** A picture with a face region of the given brightness (with texture) over a background of its own. */
  const scene = (face, bg, { clip = 0 } = {}) => {
    const rgb = new Uint8Array(W * W * 3).fill(bg);
    for (let y = box.y; y < box.y + box.h; y++)
      for (let x = box.x; x < box.x + box.w; x++) {
        const noise = (((x * 7 + y * 13) % 41) - 20) * 2;
        const v = (x * y) % 100 < clip * 100 ? 255 : Math.max(0, Math.min(255, face + noise));
        rgb.set([v, v, v], (y * W + x) * 3);
      }
    return rgb;
  };

  it('accepts a face that is lit well', () => {
    expect(lightingReport(scene(130, 120), W, W, box)).toMatchObject({ ok: true, problem: null });
  });

  it.each([
    ['too dark', scene(35, 40), 'TOO_DARK'],
    ['too bright', scene(235, 235), 'TOO_BRIGHT'],
    ['backlit (a bright window behind)', scene(85, 225), 'BACKLIT'],
    ['glare (a large part of the face is white)', scene(150, 120, { clip: 0.3 }), 'GLARE'],
  ])('refuses a face that is %s, and says what is wrong', (_, rgb, problem) => {
    const r = lightingReport(rgb, W, W, box);
    expect(r.ok).toBe(false);
    expect(r.problem).toBe(problem);
  });

  it('refuses a flat patch with no detail in it', () => {
    const rgb = new Uint8Array(W * W * 3).fill(130);
    expect(lightingReport(rgb, W, W, box).problem).toBe('LOW_CONTRAST');
  });
});

describe('depth from the head turn', () => {
  // a head in millimetres: eyes 63 apart, nose tip 28 in front of the eye plane and 55 below, mouth corners 20 either side, 75 below
  const head = (noseZ) => [
    [-31.5, 0, 0],
    [31.5, 0, 0],
    [0, 55, noseZ],
    [-20, 75, noseZ * 0.4],
    [20, 75, noseZ * 0.4],
  ];
  const project = (pts, yawDeg, noise = 0, seed = 1) => {
    const t = (yawDeg * Math.PI) / 180;
    let r = seed;
    const rnd = () => ((r = (r * 16807) % 2147483647) / 2147483647 - 0.5) * 2 * noise;
    return pts.map(([x, y, z]) => [x * Math.cos(t) + z * Math.sin(t) + rnd(), y + rnd()]);
  };
  const ipd0 = 63;

  it('recovers the depth of the nose of a real head from its turn, in eye distances', () => {
    const lm = project(head(28), 30);
    expect(noseDepth(lm, ipd0)).toBeCloseTo(28 / 63, 2);
    expect(noseDepth(project(head(28), -40), ipd0)).toBeCloseTo(28 / 63, 2); // either side
  });

  it('measures about zero on a flat picture turned the same way', () => {
    expect(noseDepth(project(head(0), 30), ipd0)).toBeCloseTo(0, 2);
  });

  it('says nothing when the turn is too small to judge', () => {
    expect(noseDepth(project(head(28), 8), ipd0)).toBeNull();
  });

  it('separates a head from a flat picture with the landmark noise of a real detector', () => {
    const front = [project(head(28), 1, 0.8, 3), project(head(28), -2, 0.8, 5)];
    const real = [
      project(head(28), 28, 0.8, 7),
      project(head(28), 33, 0.8, 11),
      project(head(28), 36, 0.8, 13),
    ];
    expect(faceRelief(front, real)).toMatchObject({ ok: true });
    const flatFront = [project(head(0), 1, 0.8, 3), project(head(0), -2, 0.8, 5)];
    const flat = [
      project(head(0), 28, 0.8, 7),
      project(head(0), 33, 0.8, 11),
      project(head(0), 36, 0.8, 13),
    ];
    const r = faceRelief(flatFront, flat);
    expect(r.ok).toBe(false);
    expect(r.ratio).toBeLessThan(0.1);
    expect(faceRelief([], real).ok).toBe(false);
    expect(faceRelief(front, [real[0]]).ok).toBe(false); // too few turned frames to say
  });
});

describe('what is on the face', () => {
  it('cuts the face box, resizes it to 128 x 128 and leaves the scaling to the runner', () => {
    const w = 300;
    const h = 200;
    const rgb = new Uint8Array(w * h * 3).fill(100);
    const t = attributeInput(rgb, w, h, { x: 50, y: 20, w: 150, h: 160 });
    expect(t.dims).toEqual([1, 3, ATTR_SIDE, ATTR_SIDE]);
    expect(t.scale).toBeCloseTo(1 / 255);
    expect(t.data[0]).toBe(100);
    expect(attributeInput(rgb, w, h, { x: -50, y: -20, w: 400, h: 300 }).dims).toEqual([
      1, 3, 128, 128,
    ]); // a box beyond the picture
  });

  it('resizes by area when shrinking and bilinearly when enlarging', () => {
    const two = Uint8Array.from([0, 0, 0, 100, 100, 100]); // 2 x 1
    expect(Array.from(resizeTo(two, 2, 1, 1, 1))).toEqual([50, 50, 50]);
    const up = resizeTo(two, 2, 1, 4, 1);
    expect(up[0]).toBe(0);
    expect(up[up.length - 3]).toBe(100);
  });

  it('reads the five probabilities from the model', async () => {
    const runner = {
      run: async () => ({ probability: { data: Float32Array.of(0.9, 0.8, 0.2, 0.95, 0.1) } }),
    };
    const a = await faceAttributes(runner, new Uint8Array(40 * 40 * 3), 40, 40, {
      x: 0,
      y: 0,
      w: 40,
      h: 40,
    });
    expect(a).toEqual({
      leftEyeOpen: expect.closeTo(0.9),
      rightEyeOpen: expect.closeTo(0.8),
      glasses: expect.closeTo(0.2),
      mask: expect.closeTo(0.95),
      sunglasses: expect.closeTo(0.1),
    });
  });

  it('asks to remove what is flagged, averaged over the frames', () => {
    const clean = { leftEyeOpen: 1, rightEyeOpen: 1, glasses: 0.05, mask: 0.02, sunglasses: 0 };
    expect(attributeProblems([clean, clean])).toEqual([]);
    expect(attributeProblems([{ ...clean, sunglasses: 0.99 }])).toEqual(['SUNGLASSES']);
    expect(
      attributeProblems([
        { ...clean, glasses: 0.9 },
        { ...clean, glasses: 0.8 },
      ]),
    ).toEqual(['GLASSES']);
    expect(attributeProblems([{ ...clean, mask: 0.95 }])).toEqual(['MASK']);
    expect(attributeProblems([{ ...clean, mask: 0.2 }])).toEqual([]); // under the mask threshold (0.3)
    // glasses hanging on the mouth are not on the eyes: the glasses score stays at 0, the mask score is what notices them (0.46 measured)
    expect(attributeProblems([{ ...clean, glasses: 0, mask: 0.46 }])).toEqual(['MASK']);
    expect(attributeProblems([{ ...clean, leftEyeOpen: 0.05, rightEyeOpen: 0.1 }])).toEqual([
      'EYES_CLOSED',
    ]);
    // one odd frame among good ones does not decide
    expect(attributeProblems([clean, clean, { ...clean, glasses: 0.9 }])).toEqual([]);
    expect(attributeProblems([])).toEqual([]);
  });

  it('turns the attributes and the light into reasons in the decision', () => {
    const e = (...v) => l2normalize(Float32Array.from(v));
    const base = {
      idEmbedding: e(1, 0.1, 0),
      before: [e(1, 0.2, 0.1)],
      after: [e(1, 0, 0.1)],
      spoof: [0.99],
    };
    const clean = { leftEyeOpen: 1, rightEyeOpen: 1, glasses: 0.02, mask: 0.02, sunglasses: 0 };
    const good = { ok: true, problem: null };
    expect(decideFaceMatch({ ...base, attributes: [clean], lighting: [good] }).match).toBe(true);
    expect(
      decideFaceMatch({ ...base, attributes: [{ ...clean, mask: 0.99 }], lighting: [good] })
        .reasons,
    ).toContain('MASK');
    expect(
      decideFaceMatch({
        ...base,
        attributes: [clean],
        lighting: [{ ok: false, problem: 'TOO_DARK' }],
      }).reasons,
    ).toContain('LIGHT_TOO_DARK');
    // light is only enforced when asked: the parameter
    expect(
      decideFaceMatch({
        ...base,
        attributes: [clean],
        lighting: [{ ok: false, problem: 'TOO_DARK' }],
        requireGoodLight: false,
      }).match,
    ).toBe(true);
    // depth is reported, and blocks only when switched on
    const flat = { ok: false, ratio: 0.02, frames: 3 };
    expect(decideFaceMatch({ ...base, relief: flat }).match).toBe(true);
    expect(decideFaceMatch({ ...base, relief: flat, requireRelief: true }).reasons).toContain(
      'FLAT_FACE',
    );
  });
});

describe('the bundled models', () => {
  const dir = path.join(__dirname, '..', '..', 'assets', 'face');
  const sha = (f) =>
    createHash('sha256')
      .update(fs.readFileSync(path.join(dir, f)))
      .digest('hex');

  it('are the pinned files (a swapped model would change who passes)', () => {
    for (const m of Object.values(FACE_FILES)) expect(sha(m.file)).toBe(m.sha256);
  });
});

// Optional, with real pictures that must never be in the repository: VIAJECITO_FACE_FIXTURES=<dir with id.jpg and selfie.jpg of one person>
const fixtures = process.env.VIAJECITO_FACE_FIXTURES;
(fixtures ? describe : describe.skip)('with real pictures (local only)', () => {
  it('detects both faces and scores the same person well above the threshold', async () => {
    const { nodeRunner } = require('./testRunner');
    const { jpegImage } = require('./image');
    const { analyzeFace } = require('./pipeline');
    const runner = await nodeRunner();
    const id = await analyzeFace(runner, jpegImage(fs.readFileSync(path.join(fixtures, 'id.jpg'))));
    const selfie = await analyzeFace(
      runner,
      jpegImage(fs.readFileSync(path.join(fixtures, 'selfie.jpg'))),
      { requireSingle: true },
    );
    expect(id.ok && selfie.ok).toBe(true);
    expect(cosine(id.embedding, selfie.embedding)).toBeGreaterThan(MATCH_THRESHOLD + 0.1);
  }, 120_000);

  it('scores the live selfie as real and the face printed on the card as not real', async () => {
    const { nodeRunner } = require('./testRunner');
    const { jpegImage } = require('./image');
    const { analyzeFace } = require('./pipeline');
    const runner = await nodeRunner();
    const live = await analyzeFace(
      runner,
      jpegImage(fs.readFileSync(path.join(fixtures, 'selfie.jpg'))),
      { requireSingle: true, spoofCheck: true },
    );
    const card = await analyzeFace(
      runner,
      jpegImage(fs.readFileSync(path.join(fixtures, 'id.jpg'))),
      { spoofCheck: true },
    );
    expect(live.spoof.real).toBeGreaterThan(REAL_THRESHOLD + 0.2);
    expect(card.spoof.real).toBeLessThan(REAL_THRESHOLD - 0.2);
  }, 120_000);
});

describe('the page that runs the models inside the WebView', () => {
  it('is valid JavaScript, and hands the runtime out of the strict bundle explicitly', () => {
    const { FACE_RUNTIME_HTML } = require('./runtimeHtml');
    const script = FACE_RUNTIME_HTML.split('<script>')[1].split('</script>')[0];
    expect(() => new Function(script)).not.toThrow();
    // the bundle starts with "use strict": its own `var ort` never reaches window unless the page asks for it
    expect(script).toContain('window.ort = ort');
  });
});

describe('the page has no network', () => {
  it('allows no host at all: the only fetchable thing is a data URI', () => {
    const { FACE_RUNTIME_HTML } = require('./runtimeHtml');
    const csp = /Content-Security-Policy" content="([^"]*)"/.exec(FACE_RUNTIME_HTML)[1];
    expect(csp).toContain("default-src 'none'");
    expect(csp).toContain('connect-src data:');
    expect(csp).not.toMatch(/https?:|wss?:|\*/);
  });
});

describe('looking to all four sides', () => {
  /** Landmarks of a face turned by `yaw` (sideways) and with the nose `rise` higher than facing the camera (up is positive). */
  const view = (yaw, rise = 0, w = 100) => ({
    landmarks: [
      [130, 100],
      [170, 100],
      [150 + 40 * yaw, 120 - 20 * rise],
      [135, 140],
      [165, 140],
    ],
    box: { w },
    imageWidth: 320,
    frameRef: `${yaw}/${rise}`,
  });
  const feedAll = (c, frames) => {
    for (const [y, r] of frames) c.feed(view(y, r));
    return c.phase;
  };
  let t = 0;
  const clock = () => t;

  it('measures the nose against the eyes and the mouth', () => {
    expect(pitchProxy(view(0, 0).landmarks)).toBeCloseTo(0.5, 5);
    expect(pitchProxy(view(0, 0.3).landmarks)).toBeLessThan(pitchProxy(view(0, 0).landmarks)); // up: towards the eyes
    expect(pitchProxy(view(0, -0.3).landmarks)).toBeGreaterThan(pitchProxy(view(0, 0).landmarks));
  });

  it('draws all four sides once each, in a different order each time', () => {
    const seen = new Set();
    for (let k = 0; k < 40; k++) {
      const bytes = Uint8Array.from([k * 7, k * 13 + 1, k * 29 + 2, k * 31 + 3]);
      const seq = turnSequence(() => bytes);
      expect(seq.map((x) => x.name).sort()).toEqual(['DOWN', 'LEFT', 'RIGHT', 'UP']);
      seen.add(seq.map((x) => x.name).join());
    }
    expect(seen.size).toBeGreaterThan(4);
  });

  it('needs the head to go up and down, not only sideways', () => {
    t = 0;
    const c = new LivenessChallenge({
      directions: [SIDES.UP, SIDES.DOWN, SIDES.LEFT, SIDES.RIGHT],
      nowMs: clock,
    });
    expect(
      feedAll(c, [
        [0, 0],
        [0, 0],
      ]),
    ).toBe('TURN');
    expect(
      feedAll(c, [
        [0, -0.3],
        [0, -0.3],
      ]),
    ).toBe('TURN'); // down when up was asked: nothing counts
    expect(c.turnIndex).toBe(0);
    expect(
      feedAll(c, [
        [0, 0.3],
        [0, 0.3],
        [0, 0],
        [0, 0],
      ]),
    ).toBe('TURN'); // up, and back to the front
    expect(c.turnIndex).toBe(1);
    expect(
      feedAll(c, [
        [0, -0.3],
        [0, -0.3],
        [0, 0],
        [0, 0],
      ]),
    ).toBe('TURN'); // down
    expect(
      feedAll(c, [
        [0.3, 0],
        [0.3, 0],
        [0, 0],
        [0, 0],
      ]),
    ).toBe('TURN'); // left
    expect(
      feedAll(c, [
        [-0.3, 0],
        [-0.3, 0],
        [0, 0],
        [0, 0],
      ]),
    ).toBe('DONE'); // right
  });

  it('a still picture does not pass any of them', () => {
    t = 0;
    const c = new LivenessChallenge({ directions: [SIDES.UP, SIDES.DOWN], nowMs: clock });
    for (let i = 0; i < 40; i++) c.feed(view(0.01, 0.01));
    expect(c.phase).toBe('TURN');
    expect(c.turnIndex).toBe(0);
  });

  it('asks a turn again when it did not happen, instead of waiting for ever, and gives up in the end', () => {
    t = 0;
    const c = new LivenessChallenge({ directions: [SIDES.UP, SIDES.DOWN], nowMs: clock });
    feedAll(c, [
      [0, 0],
      [0, 0],
    ]);
    expect(c.phase).toBe('TURN');
    t += 10_000;
    c.feed(view(0, 0));
    expect(c.takeNotice()).toMatchObject({ type: 'REPEAT_TURN', side: 'UP', index: 0 });
    expect(c.takeNotice()).toBeNull(); // said once
    expect(
      feedAll(c, [
        [0, 0.3],
        [0, 0.3],
      ]),
    ).toBe('BACK'); // and the repeat can still be done
    for (let i = 0; i < 40 && c.phase !== 'TIMEOUT'; i++) {
      t += 10_000;
      c.feed(view(0, 0));
      if (t > 140_000) break;
    }
    expect(['BACK', 'TIMEOUT']).toContain(c.phase);
  });
});

describe('two expressions after the turns', () => {
  const {
    GESTURES,
    GestureChallenge,
    gestureSequence,
    neutralSmile,
    smileRatio,
  } = require('./expressions');
  const face = (mouth = 30, eyesOpen = 0.99) => ({
    landmarks: [
      [130, 100],
      [170, 100],
      [150, 120],
      [150 - mouth / 2, 140],
      [150 + mouth / 2, 140],
    ],
    box: { w: 100 },
    imageWidth: 320,
    attributes: { leftEyeOpen: eyesOpen, rightEyeOpen: eyesOpen },
  });
  let t = 0;
  const clock = () => t;
  const make = (order = [GESTURES.SMILE, GESTURES.EYES]) =>
    new GestureChallenge({
      gestures: order,
      neutralSmile: neutralSmile([face(30).landmarks]),
      nowMs: clock,
    });
  const feedAll = (c, frames) => {
    for (const f of frames) c.feed(f);
    return c.phase;
  };

  it('measures the mouth against the eyes', () => {
    expect(smileRatio(face(30).landmarks)).toBeCloseTo(0.75, 5);
    expect(smileRatio(face(36).landmarks)).toBeGreaterThan(smileRatio(face(30).landmarks));
  });

  it('both are asked, in an order that depends on the random byte', () => {
    expect(gestureSequence(() => Uint8Array.of(0))).toEqual(['EYES', 'SMILE']);
    expect(gestureSequence(() => Uint8Array.of(1))).toEqual(['SMILE', 'EYES']);
  });

  it('passes a smile and closed eyes, and only after the face was seen without them', () => {
    t = 0;
    const c = make();
    expect(feedAll(c, [face(34), face(34), face(34)])).toBe('GESTURE'); // already smiling when asked: nothing counts yet
    expect(c.index).toBe(0);
    expect(feedAll(c, [face(30), face(34), face(34)])).toBe('GESTURE'); // neutral, then the smile
    expect(c.index).toBe(1);
    expect(c.needsAttributes).toBe(true);
    expect(feedAll(c, [face(30, 0.99), face(30, 0.05), face(30, 0.05)])).toBe('DONE');
  });

  it('a small movement of the mouth is not a smile, and open eyes are not closed eyes', () => {
    t = 0;
    const c = make();
    expect(feedAll(c, [face(30), face(31), face(31.5), face(31.5), face(30)])).toBe('GESTURE');
    expect(c.index).toBe(0);
    const d = make([GESTURES.EYES]);
    expect(feedAll(d, [face(30, 0.9), face(30, 0.6), face(30, 0.5), face(30, 0.45)])).toBe(
      'GESTURE',
    );
  });

  it('asks again when it did not happen, and gives up in the end', () => {
    t = 0;
    const c = make();
    c.feed(face(30));
    t += 10_000;
    c.feed(face(30));
    expect(c.takeNotice()).toMatchObject({ type: 'REPEAT_GESTURE', gesture: 'SMILE' });
    expect(c.takeNotice()).toBeNull();
    for (let i = 0; i < 12 && c.phase === 'GESTURE'; i++) {
      t += 10_000;
      c.feed(face(30));
    }
    expect(c.phase).toBe('TIMEOUT');
  });
});

describe('teeth showing', () => {
  const { teethFraction, GestureChallenge, GESTURES } = require('./expressions');
  const W = 120;
  const H = 120;
  const marks = [
    [40, 50],
    [80, 50],
    [60, 70],
    [42, 90],
    [78, 90],
  ];
  const paint = (colour) => {
    const d = new Uint8Array(W * H * 3);
    for (let i = 0; i < W * H; i++) d.set([200, 150, 130], i * 3); // skin
    for (let y = 82; y < 96; y++) for (let x = 46; x < 74; x++) d.set(colour, (y * W + x) * 3);
    return d;
  };

  it('sees a white band between the mouth corners, and not lips or skin', () => {
    expect(teethFraction(paint([240, 238, 232]), W, H, marks)).toBeGreaterThan(0.3);
    expect(teethFraction(paint([190, 90, 100]), W, H, marks)).toBeLessThan(0.05); // lips
    expect(teethFraction(paint([200, 150, 130]), W, H, marks)).toBeLessThan(0.05);
  });

  it('a smile with teeth counts even when the corners hardly move', () => {
    let t = 0;
    const c = new GestureChallenge({
      gestures: [GESTURES.SMILE],
      neutralSmile: 0.9,
      nowMs: () => t,
    });
    const f = (teeth) => ({ landmarks: marks, box: { w: 100 }, imageWidth: 320, teeth });
    c.feed(f(0.0)); // neutral first
    c.feed(f(0.3));
    expect(c.feed(f(0.3))).toBe('DONE');
  });

  it('a pause of one frame does not start the count again', () => {
    let t = 0;
    const c = new GestureChallenge({
      gestures: [GESTURES.SMILE],
      neutralSmile: 0.9,
      nowMs: () => t,
    });
    const f = (teeth) => ({ landmarks: marks, box: { w: 100 }, imageWidth: 320, teeth });
    c.feed(f(0));
    c.feed(f(0.3));
    c.feed(f(0)); // a blink of the mouth
    expect(c.feed(f(0.3))).toBe('DONE'); // two of the last four frames
  });
});
