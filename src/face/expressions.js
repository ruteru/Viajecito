/**
 * Two expressions asked after the head turns, in a random order: close the eyes, and smile. A recording made for the turns cannot know them,
 * and a person has to do something that was not announced. What each one looks at:
 *   EYES   the eye model (FaceAttribNet, attributes.js) says both eyes are closed. Reliable.
 *   SMILE  teeth showing (a band between the mouth corners that turns white: the smile that was asked for, "showing the teeth") or the mouth
 *          corners moving apart (mouth width over eye distance, against what it was with a neutral face). The corners alone are noisy on 5 points.
 * Opening the mouth and grimaces need the lips, which the 5 points of the detector do not give: they need a landmark model (not included).
 * A live deepfake can also smile or blink: this raises the cost of an attack, it does not end it.
 *
 * A gesture only counts after the face was seen WITHOUT it (so someone already smiling does not pass at once), and one that does not
 * happen in time is asked again by itself (`takeNotice`), as the head turns are.
 */
export const GESTURES = { EYES: 'EYES', SMILE: 'SMILE' };

export const GESTURE_DEFAULTS = {
  smileGain: 1.07, // mouth width over eye distance, times the neutral value: at least this is a smile
  teethMin: 0.12, // fraction of the mouth band that is white: at least this is teeth showing
  eyesClosedMax: 0.3, // mean of the two eyes-open probabilities at most this is closed
  framesNeeded: 2,
  windowFrames: 4, // frames needed within the last this many
  gestureTimeoutMs: 9_000,
  timeoutMs: 70_000,
  maxRepeats: 3, // per gesture
};

/** Mouth width over eye distance, from the 5 landmarks [right eye, left eye, nose, right mouth corner, left mouth corner]. */
export function smileRatio(landmarks) {
  const [re, le, , rm, lm] = landmarks;
  const eyes = Math.hypot(le[0] - re[0], le[1] - re[1]);
  return eyes > 0 ? Math.hypot(lm[0] - rm[0], lm[1] - rm[1]) / eyes : 0;
}

/**
 * How much of the band between the mouth corners is white (teeth): whitish pixels, bright and with little colour, over all the pixels of the band.
 * A closed mouth is lips and skin, which are not white.
 */
export function teethFraction(rgb, w, h, landmarks) {
  const [, , , rm, lm] = landmarks;
  const mw = Math.hypot(lm[0] - rm[0], lm[1] - rm[1]);
  if (mw < 6) return 0;
  const cx = (rm[0] + lm[0]) / 2;
  const cy = (rm[1] + lm[1]) / 2;
  const x0 = Math.max(0, Math.floor(cx - 0.38 * mw));
  const x1 = Math.min(w, Math.ceil(cx + 0.38 * mw));
  const y0 = Math.max(0, Math.floor(cy - 0.22 * mw));
  const y1 = Math.min(h, Math.ceil(cy + 0.14 * mw));
  let white = 0;
  let n = 0;
  for (let y = y0; y < y1; y++)
    for (let x = x0; x < x1; x++) {
      const i = (y * w + x) * 3;
      const lo = Math.min(rgb[i], rgb[i + 1], rgb[i + 2]);
      const hi = Math.max(rgb[i], rgb[i + 1], rgb[i + 2]);
      n++;
      if (lo >= 150 && hi - lo <= 50) white++;
    }
  return n ? white / n : 0;
}

/** The neutral value: the median over the frames facing the camera before anything was asked. */
export function neutralSmile(landmarksList) {
  const r = landmarksList.map(smileRatio).sort((a, b) => a - b);
  return r.length ? r[Math.floor(r.length / 2)] : null;
}

/** Both gestures, in a random order from random bytes. */
export function gestureSequence(randomBytes) {
  const list = [GESTURES.EYES, GESTURES.SMILE];
  return randomBytes(1)[0] & 1 ? list.reverse() : list;
}

export class GestureChallenge {
  constructor({ gestures, neutralSmile: neutral, nowMs = () => Date.now(), params = {} }) {
    this.gestures = gestures;
    this.neutral = neutral;
    this.nowMs = nowMs;
    this.p = { ...GESTURE_DEFAULTS, ...params };
    this.phase = 'GESTURE';
    this.index = 0;
    this.count = 0;
    this.recent = [];
    this.armed = false; // the face has been seen without the gesture
    this.startedAt = nowMs();
    this.stepStartedAt = this.startedAt;
    this.repeats = 0;
    this.notice = null;
  }

  get gesture() {
    return this.gestures[this.index];
  }

  get done() {
    return this.phase === 'DONE';
  }

  /** The eye model only has to run while the eyes are asked for. */
  get needsAttributes() {
    return this.phase === 'GESTURE' && this.gesture === GESTURES.EYES;
  }

  takeNotice() {
    const n = this.notice;
    this.notice = null;
    return n;
  }

  _present(f) {
    if (this.gesture === GESTURES.SMILE)
      return (
        (f.teeth ?? 0) >= this.p.teethMin ||
        (this.neutral != null && smileRatio(f.landmarks) >= this.neutral * this.p.smileGain)
      );
    const a = f.attributes;
    return !!a && (a.leftEyeOpen + a.rightEyeOpen) / 2 <= this.p.eyesClosedMax;
  }

  /** @param {{landmarks:number[][], box:{w:number}, imageWidth:number, attributes?:object, teeth?:number}|null} f */
  feed(f) {
    if (this.phase !== 'GESTURE') return this.phase;
    const now = this.nowMs();
    if (now - this.startedAt > this.p.timeoutMs) return (this.phase = 'TIMEOUT');
    if (now - this.stepStartedAt > this.p.gestureTimeoutMs) {
      this.repeats += 1;
      this.count = 0;
      this.recent = [];
      this.armed = false;
      this.stepStartedAt = now;
      if (this.repeats > this.p.maxRepeats * this.gestures.length) return (this.phase = 'TIMEOUT');
      this.notice = { type: 'REPEAT_GESTURE', gesture: this.gesture, index: this.index };
    }
    if (!f || f.box.w / f.imageWidth < 0.18) return this.phase;
    const present = this._present(f);
    if (!this.armed) {
      if (!present) this.armed = true;
      return this.phase;
    }
    this.recent.push(present);
    if (this.recent.length > this.p.windowFrames) this.recent.shift();
    this.count = this.recent.filter(Boolean).length;
    if (this.count >= this.p.framesNeeded) {
      this.count = 0;
      this.recent = [];
      this.armed = false;
      this.stepStartedAt = now;
      this.index += 1;
      if (this.index >= this.gestures.length) this.phase = 'DONE';
    }
    return this.phase;
  }
}
