import { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Modal, View } from 'react-native';
import { CameraView, useCameraPermissions } from 'expo-camera';
import * as Device from 'expo-device';
import { space } from '../app/theme';
import { MAX_PHOTO_BYTES, mrzFromText, parseDniBarcode, printedMatches } from '../identity';
import { todayIso } from '../app/profile';
import FaceRuntime from '../face/FaceRuntime';
import { uriImage, shrinkJpeg } from '../face/phoneImage';
import { jpegImage } from '../face/image';
import { lookAtDocument } from '../face/document';
import { DETECT_SIDE, MIN_FACE_PIXELS, analyzeFace, detect, inspectFace } from '../face/pipeline';
import { attributeProblems, faceAttributes } from '../face/attributes';
import {
  GestureChallenge,
  gestureSequence,
  neutralSmile,
  smileRatio,
  teethFraction,
} from '../face/expressions';
import { lightingReport } from '../face/lighting';
import { faceRelief } from '../face/depth';
import { LIGHT_CHANGES, REQUIRE_GESTURES, REQUIRE_GOOD_LIGHT } from '../face/models';
import { LivenessChallenge, pitchProxy, turnSequence, yawProxy } from '../face/liveness';
import { portraitOf } from '../face/portrait';
import { log } from '../app/log';
import { lightPlan, lightResponse, meanColor, skinRegion } from '../face/reflectance';
import { combineDecisions, decideFaceMatch } from '../face/verify';
import { Banner, Button, H1, Muted, Small, T } from './kit';
import CardFlip from './CardFlip';
import { ui } from './copy';
import { useApp } from './context';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
/** A promise that gives up: a native step that does not answer must not hold the whole check for ever. */
const within = (ms, promise, label) =>
  Promise.race([
    promise,
    new Promise((_, reject) => setTimeout(() => reject(new Error(`TIMEOUT:${label}`)), ms)),
  ]);
const area = (f) => f.w * f.h;
const largest = (faces) =>
  faces.length ? faces.reduce((a, b) => (area(b) > area(a) ? b : a)) : null;

/**
 * Face check, on the phone only, and fully automatic: the camera looks, and each step moves on by itself when it has what it needs.
 * Layers, in order:
 *  - the device: an emulator or a rooted phone is where a fake camera feed is easiest to inject, so they are refused (a heuristic: the real
 *    defence is hardware attestation, SAF-082)
 *  - the front of the document (or, in `enrolledPhoto` mode, the photo already in the credential: used to re-check the owner), captured when
 *    a face is seen on it, steady, in good light
 *  - a RANDOM sequence of head turns, so a recording made in advance cannot match
 *  - a light response test: the screen turns red and blue in random order and the face must follow it, with the screen at full brightness
 *  - anti spoofing models and the face comparison on the frames facing the camera
 * Nothing leaves the phone. Calls `onDone({ok, score, decision, selfieJpeg, light, barcode, mrz})`.
 *
 * `mode: 'identity'` is the whole passenger capture in one camera session, camera only (there is no gallery and no pasting): the front of
 * the ID card (its face is the reference, and on the current card its barcode), the back of the card (the machine readable zone, read by a
 * text recogniser), the barcode again if it was not seen yet, and the live face challenge. BOTH sides are required: the data of one are
 * checked against the other later (`checkRiderIdentity`). `barcode` is the raw text, `mrz` the parsed zone.
 */
/** One thing the person can do about it, most important first: accessories and light before anything about the face itself. */
function reasonMessage(d, mode) {
  const r = d.reasons;
  const first = ['SUNGLASSES', 'GLASSES', 'MASK', 'EYES_CLOSED'].find((x) => r.includes(x));
  if (first) return ui.face.problems[first];
  const light = r.find((x) => x.startsWith('LIGHT_'));
  if (light) return ui.face.problems[light];
  if (mode === 'licence' && d.failedRef === 0 && !r.includes('SPOOF_SUSPECTED'))
    return ui.face.licenceMismatch;
  if (mode === 'licence' && d.failedRef === 1 && !r.includes('SPOOF_SUSPECTED'))
    return ui.face.enrolledMismatch;
  if (r.includes('SPOOF_SUSPECTED')) return ui.face.spoof(d.realScore);
  if (r.includes('FLAT_FACE')) return ui.face.flat;
  if (r.includes('NO_LIGHT_RESPONSE')) return ui.face.noLight;
  if (r.includes('SWAPPED')) return ui.face.swapped;
  return ui.face.bad(d.score);
}

export default function FaceStep({ onDone, enrolledPhoto = null, mode: modeProp }) {
  // identity: the passenger capture. recheck: the photo already in the credential is the reference. licence: the front of the driving licence
  // is photographed AND the person must also match the photo in the credential (the licence must belong to the verified person).
  const mode = modeProp ?? (enrolledPhoto ? 'recheck' : 'identity');
  const { core, services } = useApp();
  const [perm, askPerm] = useCameraPermissions();
  const [runner, setRunner] = useState(null);
  const [loadMsg, setLoadMsg] = useState(null);
  const [error, setError] = useState(null);
  const [risk, setRisk] = useState(null);
  const [phase, setPhase] = useState(mode === 'recheck' ? 'selfie' : 'id'); // id | back | barcode (identity only) | selfie
  const [idEmb, setIdEmb] = useState(null);
  const [enrolledEmb, setEnrolledEmb] = useState(null);
  const [prompt, setPrompt] = useState(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState(null);
  const [hint, setHint] = useState(null);
  const [gestureList, setGestureList] = useState([]);
  const [gestureIndex, setGestureIndex] = useState(0);
  const [backState, setBackState] = useState(null); // what the camera sees while the back is asked for: searching | front | back
  const [notice, setNotice] = useState(null); // what to repeat, said by the challenge itself
  const [stuck, setStuck] = useState(false); // the document has not been read for a while: offer to start again
  const [attempt, setAttempt] = useState(0); // a new attempt restarts the document steps from the first
  const [done, setDone] = useState([]); // what was read already, for the person to see
  const [directions, setDirections] = useState([]);
  const [turnIndex, setTurnIndex] = useState(0);
  const [flash, setFlash] = useState(null);
  const cam = useRef(null);
  const camReady = useRef(false);
  const [camKey, setCamKey] = useState(0); // a new key restarts the camera when it stops answering
  const alive = useRef(true);
  const barcode = useRef(null); // the card's barcode text, once read (identity mode)
  const mrz = useRef(null); // the card's parsed machine readable zone, once read (identity mode)
  const autoStarted = useRef(false);
  useEffect(
    () => () => {
      alive.current = false;
    },
    [],
  );

  useEffect(() => {
    (async () => {
      const emulator = !Device.isDevice;
      let rooted = false;
      try {
        rooted = await Device.isRootedExperimentalAsync();
      } catch {
        rooted = false;
      }
      if ((emulator || rooted) && !__DEV__) setRisk({ emulator, rooted });
    })();
  }, []);

  // The face check needs the screen as a light on the face: full brightness while the person is in front of the camera for it.
  useEffect(() => {
    if (phase !== 'selfie') return undefined;
    services.screen?.max();
    return () => services.screen?.restore();
  }, [phase, services]);

  // the photo already in the credential, as a reference face (re-check, and the second reference when checking a licence)
  useEffect(() => {
    if (!runner || !enrolledPhoto || mode === 'identity') return;
    if (mode === 'recheck' ? idEmb : enrolledEmb) return;
    analyzeFace(runner, jpegImage(enrolledPhoto), { minFacePixels: 40 })
      .then((r) => {
        if (!r.ok) return setError('ENROLLED_PHOTO');
        return mode === 'recheck' ? setIdEmb(r.embedding) : setEnrolledEmb(r.embedding);
      })
      .catch((e) => setError(String(e?.message ?? e)));
  }, [runner, enrolledPhoto, mode, idEmb, enrolledEmb]);

  /** A picture, or null when there is no camera yet. A camera that does not answer is restarted instead of waited for forever. */
  const shoot = async (quality) => {
    for (let i = 0; i < 20 && !camReady.current; i++) await sleep(150); // not before the camera says it is ready
    if (!cam.current || !camReady.current) return null;
    let timer;
    const stuck = new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error('CAMERA_TIMEOUT')), 8000);
    });
    try {
      return await Promise.race([
        cam.current.takePictureAsync({ quality, shutterSound: false, skipProcessing: false }),
        stuck,
      ]);
    } catch (e) {
      if (e?.message === 'CAMERA_TIMEOUT') {
        camReady.current = false;
        setCamKey((k) => k + 1);
      }
      throw e;
    } finally {
      clearTimeout(timer);
    }
  };

  const documentPhase = phase === 'id' || phase === 'back' || phase === 'barcode';
  const ready = runner && (documentPhase || idEmb) && (mode !== 'licence' || enrolledEmb);

  /** A barcode seen by the camera: only a readable ID card counts, anything else keeps the camera looking. */
  const onBarcode = (r) => {
    if (barcode.current || !parseDniBarcode(r.data)) return;
    barcode.current = r.data;
    setDone((d) => [...d, 'barcode']);
    if (phase === 'barcode') {
      setHint(null);
      setPhase('selfie');
    }
  };

  // The document steps wait on the person. When one of them takes long, the screen offers to start again from the first (the same
  // "Reintentar" the face check has), instead of leaving the person looking at a camera that seems to do nothing.
  useEffect(() => {
    if (!ready || !(phase === 'id' || phase === 'back' || phase === 'barcode')) return undefined;
    setStuck(false);
    const t = setTimeout(() => setStuck(true), phase === 'id' ? 25_000 : 40_000);
    return () => clearTimeout(t);
  }, [ready, phase, attempt, done.length]);

  /** Start the document again from the front: nothing read so far is kept. */
  const restartDocument = () => {
    barcode.current = null;
    mrz.current = null;
    autoStarted.current = false;
    camReady.current = false;
    setIdEmb(null);
    setDone([]);
    setHint(null);
    setMsg(null);
    setStuck(false);
    setPhase('id');
    setCamKey((k) => k + 1);
    setAttempt((a) => a + 1);
  };

  /**
   * The text of a camera picture with the card turned upright by `theta` radians. The turn and the shrinking are done by the phone's own image
   * tools and the recogniser reads the file they make, with a time limit: a step that takes too long is a failure, never a wait for ever.
   * @returns {Promise<string[]|null>} null when this build cannot read text
   */
  const readTurned = (pic, theta) =>
    within(
      25_000,
      services.text?.readTurned
        ? services.text.readTurned(pic.uri, (theta * 180) / Math.PI)
        : Promise.resolve(null),
      'text',
    );

  // ---- the front of the document: found at any angle and against any background, and captured by itself when its face is steady and in
  // good light and what is printed on it agrees with its barcode -------------------------------------------------------------------
  useEffect(() => {
    if (!ready || phase !== 'id') return undefined;
    let stop = false;
    (async () => {
      let good = 0;
      let errors = 0;
      while (!stop && alive.current) {
        try {
          const pic = await shoot(0.6);
          if (!pic) {
            await sleep(300);
            continue;
          }
          const img = uriImage(pic.uri, pic);
          const look = await lookAtDocument(runner, img);
          log('front', {
            card: !!look.card,
            complete: look.card?.complete,
            angle: look.card && Math.round((look.card.angle * 180) / Math.PI),
            face: !!look.face,
            facePx: Math.round(look.facePixels),
            good,
          });
          if (look.card && !look.card.complete) {
            good = 0;
            setHint(ui.face.hints.cardCut);
            await sleep(250);
            continue;
          }
          if (!look.face || look.facePixels < MIN_FACE_PIXELS) {
            good = 0;
            setHint(look.face ? ui.face.idErrors.TOO_SMALL : ui.face.hints.noCard);
            await sleep(250);
            continue;
          }
          if (++good < 2) continue; // the same thing in two pictures in a row: it is steady
          const r = await analyzeFace(runner, look.up, { inspect: 'light' });
          if (stop) return;
          if (!r.ok) {
            good = 0;
            setHint(ui.face.idErrors[r.reason] ?? ui.face.idErrors.NO_FACE);
            continue;
          }
          if (REQUIRE_GOOD_LIGHT && r.lighting && !r.lighting.ok) {
            good = 0;
            setHint(ui.face.problems[`LIGHT_${r.lighting.problem}`]);
            continue;
          }
          // the current card carries its barcode on the front: give the scanner a moment to read it before going on
          if (mode === 'identity')
            for (let i = 0; i < 12 && !barcode.current && !stop; i++) await sleep(250);
          // what is printed on the front must say what its barcode says
          const code =
            mode === 'identity' && barcode.current ? parseDniBarcode(barcode.current) : null;
          if (code) {
            const lines = await readTurned(pic, look.theta);
            if (lines) {
              const m = printedMatches(code, lines);
              log('front', 'printed', m);
              if (!m.ok) {
                good = 0;
                setHint(ui.face.hints.printed);
                continue;
              }
            }
          }
          setIdEmb(r.embedding);
          setDone((d) => [...d, 'front']);
          setHint(null);
          if (mode !== 'identity') return setPhase('selfie');
          return setPhase('back');
        } catch (e) {
          log('front', 'error', e);
          errors += 1;
          if (errors >= 3) setStuck(true);
          await sleep(500);
        }
      }
    })();
    return () => {
      stop = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, phase, attempt]);

  // ---- the back of the document: its machine readable zone is read by the text recogniser, picture after picture, at any angle ------------------
  useEffect(() => {
    if (!ready || phase !== 'back') return undefined;
    let stop = false;
    (async () => {
      // the front was just read: give the person time to turn the document over before looking at the back
      setHint(ui.face.hints.turn);
      await sleep(4000);
      let round = 0;
      setBackState('searching');
      while (!stop && alive.current) {
        try {
          round += 1;
          const t0 = Date.now();
          const pic = await shoot(0.8);
          if (!pic) {
            await sleep(300);
            continue;
          }
          const today = todayIso(core.nowSec());
          const img = uriImage(pic.uri, pic);
          const t1 = Date.now();
          // where the card is and whether its photo is showing (then it is still the front), looked at on the small copy
          const look = await lookAtDocument(runner, img);
          const t2 = Date.now();
          if (stop) return;
          const seen = !look.card
            ? 'searching'
            : look.face && look.facePixels >= MIN_FACE_PIXELS
              ? 'front'
              : 'back';
          setBackState(seen);
          // the picture as it is, then the card turned upright (its outline gives the angle) one way and the other: two readings a round
          const upright = look.card
            ? [look.card.rotation, look.card.rotation + Math.PI]
            : [Math.PI, Math.PI / 2, -Math.PI / 2];
          const turns = [0, ...upright];
          let zone = null;
          let lines = null;
          for (let k = 0; k < 2 && !zone; k++) {
            const turn =
              turns[(round === 1 ? k : 1 + ((round * 2 + k) % (turns.length - 1))) % turns.length];
            lines = await readTurned(pic, turn);
            if (stop) return;
            if (lines === null || lines === undefined) return setError('NO_TEXT_READER');
            zone = mrzFromText(lines, today);
            log('back', {
              round,
              turn: Math.round((turn * 180) / Math.PI),
              lines: lines.length,
              zone: !!zone,
              seen,
            });
          }
          log('back', 'timing', { photoMs: t1 - t0, lookMs: t2 - t1, readMs: Date.now() - t2 });
          if (stop) return;
          if (zone) {
            mrz.current = zone;
            setDone((d) => [...d, 'back']);
            setHint(null);
            setBackState(null);
            return setPhase(barcode.current ? 'selfie' : 'barcode');
          }
          setHint(
            seen === 'front'
              ? ui.face.hints.stillFront
              : seen === 'back'
                ? ui.face.hints.backSeen
                : ui.face.hints.noMrz,
          );
          await sleep(seen === 'front' ? 1000 : 200);
        } catch (e) {
          log('back', 'error', e);
          await sleep(500);
        }
      }
    })();
    return () => {
      stop = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, phase, attempt]);

  /** The light test: the screen turns red and blue in random order and the face must turn redder under red than under blue. */
  const runLight = async () => {
    const samples = [];
    try {
      for (const state of lightPlan(core.random, LIGHT_CHANGES)) {
        if (!alive.current) break;
        setFlash(state);
        await sleep(450); // let the camera's exposure follow
        const pic = await shoot(0.3);
        const small = await uriImage(pic.uri, pic).rgb(320);
        const main = largest(await detect(runner, small, { scoreThreshold: 0.6 }));
        if (main)
          samples.push({
            state,
            color: meanColor(small.data, small.width, small.height, skinRegion(main)),
          });
      }
    } catch (e) {
      log('light', 'error', e); // a failure here is reported as "no response", not a crash
    }
    setFlash(null);
    return lightResponse(samples);
  };

  /** Two quick looks before the real thing: bad light or something on the face means the check cannot work, so it does not start. */
  const preCheck = async () => {
    const seen = [];
    for (let i = 0; i < 2; i++) {
      const pic = await shoot(0.4);
      const r = await inspectFace(runner, uriImage(pic.uri, pic));
      if (!r.ok) return { problems: [r.reason] };
      seen.push(r);
    }
    const problems = [];
    const lp = seen.find((r) => !r.lighting.ok)?.lighting.problem;
    if (REQUIRE_GOOD_LIGHT && lp) problems.push(`LIGHT_${lp}`);
    problems.push(...attributeProblems(seen.map((r) => r.attributes)));
    return { problems };
  };

  /** The two expressions, one after the other, each asked again by itself when it did not happen. @returns {Promise<boolean>} done */
  const runGestures = async (ch) => {
    const gestures = gestureSequence(core.random);
    const gc = new GestureChallenge({
      gestures,
      neutralSmile: neutralSmile(ch.holds.map((h) => h.landmarks)),
      nowMs: () => Date.now(),
    });
    setGestureList(gestures);
    let at = -1;
    while (alive.current && gc.phase === 'GESTURE') {
      const pic = await shoot(0.4);
      const small = await uriImage(pic.uri, pic).rgb(320);
      const faces = await detect(runner, small, { scoreThreshold: 0.6 });
      const main = largest(faces);
      const usable = main && !faces.some((f) => f !== main && area(f) > 0.35 * area(main));
      const attributes =
        usable && gc.needsAttributes
          ? await faceAttributes(runner, small.data, small.width, small.height, main)
          : undefined;
      const teeth = usable
        ? teethFraction(small.data, small.width, small.height, main.landmarks)
        : 0;
      gc.feed(
        usable
          ? { landmarks: main.landmarks, box: main, imageWidth: small.width, attributes, teeth }
          : null,
      );
      if (usable)
        log('gesture', {
          g: gc.gesture,
          ratio: Math.round(smileRatio(main.landmarks) * 1000) / 1000,
          neutral: gc.neutral && Math.round(gc.neutral * 1000) / 1000,
          teeth: Math.round(teeth * 1000) / 1000,
          eyes:
            attributes &&
            Math.round(((attributes.leftEyeOpen + attributes.rightEyeOpen) / 2) * 100) / 100,
          armed: gc.armed,
        });
      const again = gc.takeNotice();
      if (again) {
        log('gesture', 'repeat', again);
        setNotice(ui.face.repeatGesture[again.gesture]);
      } else if (gc.index !== at) setNotice(null);
      at = gc.index;
      setGestureIndex(gc.index);
      setPrompt(usable ? 'GESTURE' : 'NOFACE');
    }
    setNotice(null);
    log('gesture', gc.phase, gestures);
    return gc.done;
  };

  /** A picture for the profile photo, taken when the face has been still and facing the camera for a few frames in a row. */
  const capturePortrait = async (baseline) => {
    const t0 = Date.now();
    let prev = null;
    let steady = 0;
    while (alive.current && Date.now() - t0 < 14_000) {
      const pic = await shoot(0.5);
      const small = await uriImage(pic.uri, pic).rgb(320);
      const main = largest(await detect(runner, small, { scoreThreshold: 0.6 }));
      if (!main || main.w / small.width < 0.25) {
        steady = 0;
        prev = null;
        continue;
      }
      const lm = main.landmarks;
      const eyes = Math.hypot(lm[1][0] - lm[0][0], lm[1][1] - lm[0][1]) || 1;
      const moved = prev
        ? lm.reduce((a, p, i) => a + Math.hypot(p[0] - prev[i][0], p[1] - prev[i][1]), 0) /
          lm.length /
          eyes
        : 1;
      prev = lm;
      const front =
        Math.abs(yawProxy(lm)) <= 0.07 &&
        (baseline == null || Math.abs(baseline - pitchProxy(lm)) <= 0.05);
      steady = front && moved <= 0.05 ? steady + 1 : 0;
      log('portrait', { steady, moved: Math.round(moved * 1000) / 1000, front });
      if (steady >= 3) {
        const final = await shoot(0.92);
        const fs = await uriImage(final.uri, final).rgb(DETECT_SIDE);
        const face = largest(await detect(runner, fs, { scoreThreshold: 0.6 }));
        if (face) return { pic: final, face, k: final.width / fs.width };
        steady = 0;
      }
    }
    return null;
  };

  const runChallenge = async () => {
    setBusy(true);
    setMsg(null);
    try {
      setPrompt('CHECKING');
      const pre = await preCheck();
      setPrompt(null);
      if (pre.problems.length) {
        setMsg(ui.face.problems[pre.problems[0]] ?? ui.face.problems.NO_FACE);
        setBusy(false);
        return;
      }
      const dirs = turnSequence(core.random);
      setDirections(dirs);
      setTurnIndex(0);
      const ch = new LivenessChallenge({ directions: dirs, nowMs: () => Date.now() });
      let step = '';
      while (alive.current && !ch.done && ch.phase !== 'TIMEOUT') {
        const pic = await shoot(0.3);
        const small = await uriImage(pic.uri, pic).rgb(320);
        const faces = await detect(runner, small, { scoreThreshold: 0.6 });
        const main = largest(faces);
        const crowded = main && faces.some((f) => f !== main && area(f) > 0.35 * area(main));
        const usable = main && !crowded;
        const lit =
          usable && REQUIRE_GOOD_LIGHT
            ? lightingReport(small.data, small.width, small.height, main)
            : null;
        const badLight = lit && !lit.ok ? lit.problem : null;
        const phaseNow = ch.feed(
          usable && !badLight
            ? {
                landmarks: main.landmarks,
                box: main,
                imageWidth: small.width,
                frameRef: { uri: pic.uri, width: pic.width, height: pic.height },
              }
            : null,
        );
        if (usable)
          log('turn', {
            phase: phaseNow,
            side: ch.direction?.name,
            yaw: Math.round(yawProxy(main.landmarks) * 1000) / 1000,
            rise:
              ch.baselinePitch == null
                ? null
                : Math.round((ch.baselinePitch - pitchProxy(main.landmarks)) * 1000) / 1000,
          });
        // a turn that did not happen is asked again by itself, and the person is told what to repeat
        const again = ch.takeNotice();
        if (again) {
          log('turn', 'repeat', again);
          setNotice(
            again.type === 'REPEAT_TURN' ? ui.face.repeat[again.side] : ui.face.repeat.FRONT,
          );
        } else if (`${ch.turnIndex}${phaseNow}` !== step) setNotice(null);
        step = `${ch.turnIndex}${phaseNow}`;
        setTurnIndex(ch.turnIndex);
        setPrompt(badLight ? `LIGHT_${badLight}` : usable ? phaseNow : 'NOFACE');
      }
      setNotice(null);
      if (!alive.current) return;
      if (!ch.done) {
        setMsg(ui.face.timeout);
        setPrompt(null);
        setBusy(false);
        return;
      }
      // two expressions asked at random, once the turns are done
      if (REQUIRE_GESTURES) {
        setPrompt('GESTURE');
        if (!(await runGestures(ch))) {
          setMsg(ui.face.gestureTimeout);
          setPrompt(null);
          setBusy(false);
          return;
        }
      }
      // the profile photo: while the person is still, facing the camera (before the screen starts to flash colours)
      setPrompt('PORTRAIT');
      const portrait = await capturePortrait(ch.baselinePitch);
      setPrompt('LIGHT');
      const light = await runLight();
      setPrompt('ANALYZING');
      const keys = ch.keyFrames();
      const embed = async (list) => {
        const out = [];
        for (const k of list) {
          // the anti spoofing check looks at the frame with its surroundings, so it runs on the same frames that are compared
          const r = await analyzeFace(runner, uriImage(k.frame.uri, k.frame), {
            requireSingle: true,
            spoofCheck: true,
            inspect: true,
          });
          if (r.ok)
            out.push({
              embedding: r.embedding,
              frame: k.frame,
              real: r.spoof.real,
              attributes: r.attributes,
              lighting: r.lighting,
            });
        }
        return out;
      };
      const before = await embed(keys.before);
      const after = [...(await embed(keys.after)), ...(await embed(keys.middle))];
      const common = {
        before: before.map((x) => x.embedding),
        after: after.map((x) => x.embedding),
        spoof: [...before, ...after].map((x) => x.real),
        attributes: [...before, ...after].map((x) => x.attributes),
        lighting: [...before, ...after].map((x) => x.lighting),
        relief: faceRelief(ch.reliefInput().front, ch.reliefInput().turned),
        light,
      };
      const refs = mode === 'licence' ? [idEmb, enrolledEmb] : [idEmb];
      const decision = combineDecisions(
        refs.map((e) => decideFaceMatch({ idEmbedding: e, ...common })),
      );
      let selfieJpeg = null;
      if (portrait) {
        const f = portrait.face;
        const k = portrait.k;
        selfieJpeg = await portraitOf(
          uriImage(portrait.pic.uri, portrait.pic),
          { x: f.x * k, y: f.y * k, w: f.w * k, h: f.h * k },
          MAX_PHOTO_BYTES,
        );
      }
      // without a steady picture, the best frame facing the camera, as it is
      if (!selfieJpeg && before.length)
        selfieJpeg = await shrinkJpeg(before[0].frame.uri, MAX_PHOTO_BYTES);
      setBusy(false);
      setPrompt(null);
      if (!decision.match) setMsg(reasonMessage(decision, mode));
      onDone({
        ok: decision.match && !!selfieJpeg,
        score: decision.score,
        decision,
        selfieJpeg,
        light,
        barcode: barcode.current,
        mrz: mrz.current,
      });
    } catch (e) {
      log('face', 'error', e);
      setMsg(String(e?.message ?? e));
      setPrompt(null);
      setBusy(false);
    }
  };

  // ---- the face: it starts by itself a moment after the camera turns to the person ------------------------------------------------------
  useEffect(() => {
    if (!ready || phase !== 'selfie' || autoStarted.current) return undefined;
    autoStarted.current = true;
    const t = setTimeout(() => alive.current && runChallenge(), 2000);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, phase]);

  if (risk)
    return (
      <Banner tone="danger" testID="face-device-risk">
        {risk.rooted ? ui.face.deviceRooted : ui.face.deviceEmulator}
      </Banner>
    );
  if (error)
    return (
      <Banner tone="danger" testID="face-load-error">
        {error === 'ENROLLED_PHOTO'
          ? ui.face.enrolledBad
          : error === 'NO_TEXT_READER'
            ? ui.face.noTextReader
            : `${ui.face.loadError} (${error})`}
      </Banner>
    );
  if (!perm) return null;
  if (!perm.granted)
    return (
      <View>
        <Banner tone="warning">{ui.face.noPermission}</Banner>
        <Button
          label={ui.kyc.permAsk}
          onPress={askPerm}
          testID="face-ask"
          style={{ marginTop: space.md }}
        />
      </View>
    );

  const side = directions[turnIndex];
  const promptText = !prompt
    ? null
    : prompt === 'NOFACE'
      ? ui.face.noFace
      : prompt === 'CHECKING'
        ? ui.face.checking
        : prompt.startsWith('LIGHT_')
          ? ui.face.problems[prompt]
          : prompt === 'ANALYZING'
            ? ui.face.analyzing
            : prompt === 'PORTRAIT'
              ? ui.face.portrait
              : prompt === 'LIGHT'
                ? ui.face.light
                : prompt === 'GESTURE' && gestureList[gestureIndex]
                  ? ui.face.gestureTo(
                      gestureList[gestureIndex],
                      gestureIndex + 1,
                      gestureList.length,
                    )
                  : prompt === 'TURN' && side
                    ? ui.face.turnTo(side.name, turnIndex + 1, directions.length)
                    : ui.face.prompts[prompt];
  const t = ui.face.modes[mode];
  const title =
    phase === 'id'
      ? t.idTitle
      : phase === 'back'
        ? t.backTitle
        : phase === 'barcode'
          ? t.barcodeTitle
          : t.selfieTitle;
  const body =
    phase === 'id'
      ? t.idBody
      : phase === 'back'
        ? t.backBody
        : phase === 'barcode'
          ? t.barcodeBody
          : t.selfieBody;
  const scanning = mode === 'identity' && phase !== 'selfie';

  return (
    <View testID="face-step">
      <FaceRuntime
        onRunner={setRunner}
        onError={setError}
        onProgress={(p) => setLoadMsg(`${p.step + 1}/${p.of}`)}
      />
      {!ready ? (
        <View testID="face-loading">
          <H1>{ui.face.loadTitle}</H1>
          <Muted style={{ marginTop: space.sm }}>{ui.face.loadBody}</Muted>
          {loadMsg ? <Small style={{ marginTop: space.sm }}>{loadMsg}</Small> : null}
        </View>
      ) : (
        <View>
          {mode === 'identity' ? (
            <Small testID="face-stage">
              {ui.face.stages[phase === 'barcode' ? 'id' : phase]}
              {done.length ? `  \u2713 ${done.map((d) => ui.face.read[d]).join(', ')}` : ''}
            </Small>
          ) : null}
          <H1>{title}</H1>
          <Muted style={{ marginTop: space.sm }}>{body}</Muted>
          <View
            style={{
              height: documentPhase ? 330 : 380,
              marginTop: space.md,
              borderRadius: 16,
              overflow: 'hidden',
              backgroundColor: '#000',
            }}
          >
            <CameraView
              key={`${phase === 'selfie' ? 'selfie' : 'document'}-${camKey}`}
              ref={cam}
              onCameraReady={() => {
                camReady.current = true;
              }}
              style={{ flex: 1 }}
              facing={phase === 'selfie' ? 'front' : 'back'}
              animateShutter={false}
              barcodeScannerSettings={scanning ? { barcodeTypes: ['pdf417'] } : undefined}
              onBarcodeScanned={scanning ? onBarcode : undefined}
            />
            {phase === 'back' && backState === 'back' ? (
              <View
                pointerEvents="none"
                testID="back-scanning"
                style={{
                  position: 'absolute',
                  left: 0,
                  right: 0,
                  top: 0,
                  bottom: 0,
                  alignItems: 'center',
                  justifyContent: 'center',
                }}
              >
                <View
                  style={{
                    width: 230,
                    height: 146,
                    borderRadius: 14,
                    borderWidth: 4,
                    borderColor: '#2ecc71',
                    alignItems: 'center',
                    justifyContent: 'flex-end',
                    paddingBottom: 10,
                  }}
                >
                  <ActivityIndicator color="#2ecc71" />
                </View>
              </View>
            ) : phase === 'back' || phase === 'barcode' ? (
              <CardFlip to={phase === 'back' ? 'back' : 'front'} />
            ) : null}
          </View>
          {promptText ? (
            <T
              style={{ fontWeight: '700', fontSize: 20, marginTop: space.md }}
              testID="face-prompt"
            >
              {promptText}
            </T>
          ) : null}
          {notice && phase === 'selfie' ? (
            <Banner tone="info" testID="face-notice">
              {notice}
            </Banner>
          ) : null}
          {documentPhase ? (
            <Button
              kind={stuck ? 'primary' : 'outline'}
              label={ui.face.restart}
              onPress={restartDocument}
              style={{ marginTop: space.md }}
              testID="face-restart"
            />
          ) : null}
          {hint && documentPhase ? (
            <Banner tone="info" testID="face-hint">
              {hint}
            </Banner>
          ) : null}
          {msg ? (
            <Banner tone="danger" testID="face-msg">
              {msg}
            </Banner>
          ) : null}
          {phase === 'selfie' && msg && !busy ? (
            <Button
              label={ui.face.retry}
              onPress={runChallenge}
              style={{ marginTop: space.md }}
              testID="face-start"
            />
          ) : null}
        </View>
      )}
      <Modal visible={!!flash} transparent animationType="none" statusBarTranslucent>
        <View
          style={{
            flex: 1,
            backgroundColor: flash === 'RED' ? '#ff0000' : '#0000ff',
            justifyContent: 'center',
            padding: space.xl,
          }}
          testID="face-flash"
        >
          <T style={{ color: '#fff', fontWeight: '700', fontSize: 22, textAlign: 'center' }}>
            {ui.face.lightHold}
          </T>
        </View>
      </Modal>
    </View>
  );
}
