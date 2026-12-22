/**
 * The face models and the runtime that executes them. They are bundled with the app and their SHA-256 is pinned here and checked before
 * use: a swapped model would silently change who passes verification.
 *
 *  - yunet.onnx  YuNet face detector with 5 landmarks. MIT. https://github.com/opencv/opencv_zoo (face_detection_yunet_2023mar)
 *  - sface.onnx  SFace face recognition (128 numbers per face), int8. Apache 2.0. opencv_zoo (face_recognition_sface_2021dec_int8)
 *  - fasv2.onnx, fasv1se.onnx  MiniFASNet V2 and V1SE anti spoofing (real face or picture of one). Apache 2.0. Silent-Face-Anti-Spoofing, ONNX
 *    conversion from https://github.com/yakhyo/face-anti-spoofing (release `weights`)
 *  - faceattr.onnx  FaceAttribNet (Qualcomm AI Hub): eyes open, eyeglasses, mask, sunglasses from a 128 x 128 face. BSD-3-Clause. Mirror and ONNX
 *    export by https://github.com/yakhyo/face-attribute, quantized to int8 here (decisions agree with the float model on 98 to 99.9% of faces)
 *  - ort.js.txt, ort.wasm  ONNX Runtime Web 1.17.3 (WebAssembly, no network, one thread). MIT.
 * `scripts/fetch-face-models.js` re-downloads and verifies them.
 */
export const FACE_FILES = {
  yunet: {
    file: 'yunet.onnx',
    sha256: '8f2383e4dd3cfbb4553ea8718107fc0423210dc964f9f4280604804ed2552fa4',
  },
  sface: {
    file: 'sface.onnx',
    sha256: '2b0e941e6f16cc048c20aee0c8e31f569118f65d702914540f7bfdc14048d78a',
  },
  fasv2: {
    file: 'fasv2.onnx',
    sha256: 'b32929adc2d9c34b9486f8c4c7bc97c1b69bc0ea9befefc380e4faae4e463907',
  },
  fasv1se: {
    file: 'fasv1se.onnx',
    sha256: 'ebab7f90c7833fbccd46d3a555410e78d969db5438e169b6524be444862b3676',
  },
  faceattr: {
    file: 'faceattr.onnx',
    sha256: '81597096b936e538b7b7dcf990ff4dd52659b2b49abfbd7ad8ecf216f6cdce5e',
  },
  ortjs: {
    file: 'ort.js.txt',
    sha256: '654435ead2d823e56d5893ec53be49f6ddb7e827096561aae63501071470cf23',
  },
  ortwasm: {
    file: 'ort.wasm',
    sha256: '6783fcd6647ce1b426a527c31412a9c40894552faa609e9c931b3239a3438071',
  },
};

/**
 * Cosine similarity of two SFace embeddings at which two photos are taken as the same person. OpenCV publishes 0.363. On public photos
 * (LFW, 1008 faces) 0.40 accepted a wrong person 0.017% of the time and rejected the right one 2.1%. An ID card photo against a selfie is a
 * harder case (small, printed, security patterns), so the right person scores lower than on LFW: the owner's pair scored 0.56.
 * Not calibrated on ID cards: collect data before trusting the rates for that case.
 */
export const MATCH_THRESHOLD = 0.4;

/**
 * Anti spoofing: the mean "real" probability of the frames used for the comparison must reach REAL_THRESHOLD, and no frame may fall below
 * REAL_FLOOR. Seen so far: a live selfie 0.998, a face printed on an ID card 0.25. Not calibrated on other cameras or lights.
 */
export const REAL_THRESHOLD = 0.7;
export const REAL_FLOOR = 0.4;

/**
 * The light response challenge (reflectance.js) is measured and shown but does not block until it has been calibrated on real phones.
 * Set to true once the threshold is known to separate real faces from the cases it is meant to catch without turning real people away.
 */
export const REQUIRE_LIGHT_RESPONSE = false;

/**
 * Face attributes (faceattr.js): the picture is refused when any of these is likely present on the frames facing the camera. Five independent
 * probabilities, never an argmax. On 1008 public faces, clean: eyeglasses flagged on 18% (about the share of people who wear them), mask 3.9%,
 * sunglasses 0.7%; with sunglasses or masks drawn on, 99.7% to 100% flagged. The mask threshold is 0.8: at 0.5 it flagged 5.9% of clean faces.
 */
/**
 * `mask` is also what notices something hanging on the lower face: glasses worn on the mouth or the chin are not on the eyes, so `glasses`
 * does not see them, but the same model gave 0.46 for them against 0 for a clear face (two real pictures, one each), so the bar is 0.3. Tune
 * with more pictures from real phones; surgical masks and scarves score far above it.
 */
export const ATTRIBUTES = { glasses: 0.5, mask: 0.3, sunglasses: 0.5, eyeOpen: 0.5 };
/** Changes of colour in the light test (half red, half blue). Each colour needs at least 2 faces read, so one lost picture of each is allowed. */
export const LIGHT_CHANGES = 6;
/** Block the check when the light is bad (lighting.js). Set to false only for tests and development. */
export const REQUIRE_GOOD_LIGHT = true;
/** Ask for the two expressions (eyes closed, smile) after the head turns. Off for now: the check goes from the turns straight to the photo. */
export const REQUIRE_GESTURES = false;

/**
 * Depth from the head turn (depth.js) is measured and reported on every check. It only blocks when this is true: a flat picture is already
 * stopped by the head turn and the anti spoofing models, and the measurement has not been checked on real phones yet. It never detects a 3D mask.
 */
export const REQUIRE_RELIEF = false;
