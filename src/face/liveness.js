/**
 * Active liveness: the person must look to ALL FOUR sides (left, right, up and down), once each, in an order that changes every time, coming
 * back to face the camera between turns, while the camera watches. It rests on one geometric fact. When a real head turns, the nose tip (which sticks out of the
 * face) moves sideways relative to the middle of the eyes. When a FLAT picture is turned or tilted, everything shrinks together and the nose
 * stays where it was relative to the eyes.
 *
 *   yaw proxy = (nose x - eye midpoint x) / distance between the eyes
 *
 * Up and down are measured the same way on the other axis: when a real head tips, the nose tip moves up or down relative to the line between
 * the eyes and the mouth (`pitchProxy`, against what it was when the person faced the camera). The ORDER of the four sides is drawn at random
 * each time so that a video recorded in advance cannot match it (24 orders), and every side is always asked: no check can be passed by
 * turning to the easy side. What it does NOT stop: someone steering a live deepfake or a puppet in real time, a mask that
 * can be turned, or a modified phone that feeds the camera. See docs/KYC.md for the layers that sit around it.
 */
export function yawProxy(landmarks) {
  const [re, le, nose] = landmarks;
  const d = Math.hypot(le[0] - re[0], le[1] - re[1]);
  return d > 0 ? (nose[0] - (re[0] + le[0]) / 2) / d : 0;
}

/**
 * Where the nose tip sits between the eyes and the mouth: 0 on the line of the eyes, 1 on the line of the mouth. It changes when the head
 * tips up (the nose goes towards the eyes) or down (towards the mouth); what counts is the change from the value facing the camera.
 */
export function pitchProxy(landmarks) {
  const [re, le, nose, rm, lm] = landmarks;
  const eyes = (re[1] + le[1]) / 2;
  const mouth = (rm[1] + lm[1]) / 2;
  const span = mouth - eyes;
  return span > 0 ? (nose[1] - eyes) / span : 0.5;
}

/** The four sides. `sign` is the sign of the yaw proxy (left, right) or of the rise of the nose (up, down) that counts as turned. */
export const SIDES = {
  LEFT: { name: 'LEFT', axis: 'yaw', sign: 1 },
  RIGHT: { name: 'RIGHT', axis: 'yaw', sign: -1 },
  UP: { name: 'UP', axis: 'pitch', sign: 1 },
  DOWN: { name: 'DOWN', axis: 'pitch', sign: -1 },
};

export const LIVENESS_DEFAULTS = {
  frontMax: 0.12, // |yaw proxy| at most this counts as facing the camera
  pitchFrontMax: 0.08, // and the nose at most this far from where it was facing the camera
  turnMin: 0.16, // at least this, towards the asked side, counts as turned
  pitchTurnMin: 0.07,
  framesNeeded: 2, // frames that must show a position...
  windowFrames: 4, // ...within the last this many (a pause of one frame does not start the count again)
  timeoutMs: 150_000, // all of it
  turnTimeoutMs: 9_000, // one turn: then the person is told to repeat it
  maxRepeats: 3, // times a turn is asked again before the check gives up
  minFaceWidthRatio: 0.18, // the face must fill at least this part of the picture
};

/** A random sequence of turn directions (+1 or -1), kept for the horizontal only checks and their tests. */
export function randomDirections(randomBytes, count = 3) {
  return Array.from(randomBytes(count), (b) => (b & 1 ? 1 : -1));
}

/** All four sides once each, in a random order drawn from random bytes (a Fisher-Yates shuffle). */
export function turnSequence(randomBytes) {
  const list = [SIDES.LEFT, SIDES.RIGHT, SIDES.UP, SIDES.DOWN];
  const r = randomBytes(list.length);
  for (let i = list.length - 1; i > 0; i--) {
    const j = r[i] % (i + 1);
    [list[i], list[j]] = [list[j], list[i]];
  }
  return list;
}

const asSide = (d) =>
  typeof d === 'number' ? { name: d === 1 ? 'LEFT' : 'RIGHT', axis: 'yaw', sign: d } : d;

/**
 * Feed one detection per camera frame. `directions` is the list of turns: sides (see SIDES) or, for the horizontal only form, +1 or -1.
 * `phase` is FRONT (the first hold), TURN (turn number `turnIndex`) or BACK (facing the camera after a turn), then DONE, or TIMEOUT.
 * A turn that does not happen in `turnTimeoutMs` is asked again (`takeNotice` says so, for the screen to tell the person) up to `maxRepeats`.
 */
export class LivenessChallenge {
  constructor({ directions, direction, nowMs = () => Date.now(), params = {} }) {
    this.directions = (directions ?? [direction]).map(asSide);
    this.nowMs = nowMs;
    this.p = { ...LIVENESS_DEFAULTS, ...params };
    this.phase = 'FRONT';
    this.turnIndex = 0;
    this.count = 0;
    this.recent = []; // for each of the last frames, whether it showed the position asked for
    this.startedAt = nowMs();
    this.stepStartedAt = this.startedAt; // when the person was last asked for something
    this.repeats = 0;
    this.notice = null;
    this.baselinePitch = null; // the nose position facing the camera, measured on the first hold
    this.holds = []; // frames facing the camera, with the turn they follow (-1 before the first turn)
    this.maxTurn = 0;
    this.turned = []; // landmarks of frames in the middle of a yaw turn, for the depth measurement
  }

  get direction() {
    return this.directions[this.turnIndex];
  }

  /** Count a frame for the position asked for: it is reached when enough of the last few frames show it. */
  _hit(shows) {
    this.recent.push(!!shows);
    if (this.recent.length > this.p.windowFrames) this.recent.shift();
    this.count = this.recent.filter(Boolean).length;
    return this.count >= this.p.framesNeeded;
  }

  _reset() {
    this.recent = [];
    this.count = 0;
  }

  /** What the screen should tell the person now (a repeat of a turn), once. */
  takeNotice() {
    const n = this.notice;
    this.notice = null;
    return n;
  }

  /** The person has been asked for the same thing for too long: ask again, or give up. */
  _stalled() {
    this.repeats += 1;
    this._reset();
    this.stepStartedAt = this.nowMs();
    if (this.repeats > this.p.maxRepeats * this.directions.length) return (this.phase = 'TIMEOUT');
    this.notice = {
      type: this.phase === 'TURN' ? 'REPEAT_TURN' : 'REPEAT_FRONT',
      side: this.direction?.name,
      index: this.turnIndex,
    };
    return this.phase;
  }

  /** @param {{landmarks:number[][], box:{w:number}, imageWidth:number, frameRef?:any}|null} f  null when no single face was found */
  feed(f) {
    if (this.phase === 'DONE' || this.phase === 'TIMEOUT') return this.phase;
    const now = this.nowMs();
    if (now - this.startedAt > this.p.timeoutMs) return (this.phase = 'TIMEOUT');
    if (now - this.stepStartedAt > this.p.turnTimeoutMs) {
      const r = this._stalled();
      if (r === 'TIMEOUT') return r;
    }
    if (!f || f.box.w / f.imageWidth < this.p.minFaceWidthRatio) return this.phase; // no face this frame: it neither counts nor breaks what was seen
    const y = yawProxy(f.landmarks);
    const t = pitchProxy(f.landmarks);
    // the nose rises when the head tips up: positive is up
    const rise = this.baselinePitch === null ? 0 : this.baselinePitch - t;
    const front = Math.abs(y) <= this.p.frontMax && Math.abs(rise) <= this.p.pitchFrontMax;
    const side = this.direction;
    const turned =
      side.axis === 'yaw'
        ? y * side.sign >= this.p.turnMin
        : rise * side.sign >= this.p.pitchTurnMin && Math.abs(y) <= 2 * this.p.frontMax;
    if (this.phase === 'TURN') {
      this.count = turned ? this.count + 1 : 0;
      if (turned) this.maxTurn = Math.max(this.maxTurn, Math.abs(side.axis === 'yaw' ? y : rise));
      if (side.axis === 'yaw' && y * side.sign >= 0.5 * this.p.turnMin)
        this.turned.push(f.landmarks);
      if (this.count >= this.p.framesNeeded) {
        this.phase = 'BACK';
        this.count = 0;
        this.stepStartedAt = now;
      }
    } else {
      // FRONT (before the first turn) or BACK (after a turn): hold facing the camera
      // the nose position facing the camera is taken from the first frames, before anything was asked
      if (this.phase === 'FRONT' && Math.abs(y) <= this.p.frontMax) {
        this.frontPitches = [...(this.frontPitches ?? []), t];
        const sorted = [...this.frontPitches].sort((a, b) => a - b);
        this.baselinePitch = sorted[Math.floor(sorted.length / 2)];
      }
      const ok = this.phase === 'FRONT' ? Math.abs(y) <= this.p.frontMax : front;
      const reached = this._hit(ok);
      if (ok)
        this.holds.push({
          after: this.phase === 'FRONT' ? -1 : this.turnIndex,
          frame: f.frameRef,
          landmarks: f.landmarks, // the depth measurement needs them (reliefInput)
          yaw: y,
          rise,
        });
      if (reached) {
        this._reset();
        this.stepStartedAt = now;
        if (this.phase === 'FRONT') this.phase = 'TURN';
        else if (this.turnIndex + 1 >= this.directions.length) this.phase = 'DONE';
        else {
          this.turnIndex += 1;
          this.phase = 'TURN';
        }
      }
    }
    return this.phase;
  }

  /** The landmarks for the depth measurement: facing the camera, and in the middle of a turn. */
  reliefInput() {
    return { front: this.holds.map((h) => h.landmarks), turned: this.turned };
  }

  get done() {
    return this.phase === 'DONE';
  }

  /**
   * Frames facing the camera to compare with the ID photo and to check for spoofing: before the first turn, after the last one, and one from
   * each hold in between (all of them are the same person if nobody was swapped in).
   */
  keyFrames() {
    const best = (list, n) =>
      [...list]
        .sort((a, b) => Math.abs(a.yaw) + Math.abs(a.rise) - Math.abs(b.yaw) - Math.abs(b.rise))
        .slice(0, n);
    const last = this.directions.length - 1;
    const middle = [];
    for (let t = 0; t < last; t++)
      middle.push(
        ...best(
          this.holds.filter((h) => h.after === t),
          1,
        ),
      );
    return {
      before: best(
        this.holds.filter((h) => h.after === -1),
        2,
      ),
      after: best(
        this.holds.filter((h) => h.after === last),
        2,
      ),
      middle,
    };
  }
}
