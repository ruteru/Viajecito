/**
 * The two verification flows, as plain functions the screens call. Nobody verifies anybody: the phone runs the checks and the person signs
 * their own statement (src/identity/attestation.js). What the checks cannot prove is corrected by the people, through reports of a wrong
 * person, car or plate (docs/REPUTATION.md).
 *
 *  Passenger: the card was read by the camera (front and back), the live face check matched the photo on the card, and the automatic checks
 *  (CUIL, BCRA, card barcode) passed for exactly the data read. Nobody types any of it (`checkRiderIdentity`). Then the credential is built on the phone and signed by the person's own key. Nothing leaves the device.
 *  Driver: on top of a verified passenger identity: the vehicle, the licence and the documents' dates, a licence photo and a new live
 *  face check against both the licence and the identity. The profile is kept on the phone and its credentials are signed by the driver
 *  key whenever an offer is made.
 */
import { Reader, Writer } from '../p2p/bytes';
import { isoToDays, daysToIso } from '../p2p/codec';
import { isValidArgentinePlate } from '../core/plate';
import {
  IDENTITY_VALID_DAYS,
  attestIdentity,
  bcraNameMatches,
  cardSidesAgree,
  buildCredential,
  checkIdentityClaims,
  cuilCandidates,
  lookupBcra,
  normalizeCuil,
  namesCompatible,
  normalizeName,
  parseDniBarcode,
  validateIdentityInput,
} from '../identity';

// ---- passenger ---------------------------------------------------------------------------------------------------------

/** What the face check says, in the shape the identity checks take. */
export const faceEvidence = (result) => ({
  match: result.decision.sameFace ?? result.decision.match,
  liveness: true,
  real: result.decision.real ?? result.decision.match,
});

/**
 * The last step of the passenger verification, all automatic. Nothing is typed: the data come from the barcode of the card that the camera
 * read, the CUIL is derived from the document number and the sex, and the public registry decides whether a CUIL with that name exists.
 * Together with the live face check (already done) every check must pass for exactly these data.
 *
 * @param {{barcode:string, mrz:object, face:object, fetchFn:Function, todayIso:string}} o  `face` is the result of the face step; `barcode` is the
 *   text of the code on one side of the card and `mrz` the parsed machine readable zone on the back: BOTH sides are required and must agree
 * @returns {Promise<{ok:true, input:object, report:object} | {ok:false, reason:'INVALID'|'MISMATCH'|'EXPIRED'|'NOT_FOUND'|'NAME'|'UNAVAILABLE'|'CLAIMS'|'FACE_NOT_VERIFIED', report?:object}>}
 */
export async function checkRiderIdentity({ barcode, mrz, face, fetchFn, todayIso }) {
  if (face?.ok !== true) return { ok: false, reason: 'FACE_NOT_VERIFIED' };
  const card = parseDniBarcode(barcode);
  if (!card || !mrz) return { ok: false, reason: 'INVALID' };
  if (!cardSidesAgree(card, mrz)) return { ok: false, reason: 'MISMATCH' };
  if (!(mrz.expiry >= todayIso)) return { ok: false, reason: 'EXPIRED' };
  const base = {
    surname: card.surname,
    givenNames: card.givenNames,
    sex: card.sex,
    documentNumber: card.documentNumber,
    birthDate: card.birthDate,
  };
  let found = null;
  let sawOtherName = false;
  let unavailable = false;
  for (const cuil of cuilCandidates(card.documentNumber, card.sex)) {
    const r = await lookupBcra(cuil, { fetchFn });
    if (r.status === 'UNAVAILABLE') {
      unavailable = true;
      break;
    }
    if (r.status !== 'FOUND') continue;
    if (bcraNameMatches(r.denominacion, card.surname, card.givenNames)) {
      found = { cuil, bcra: r };
      break;
    }
    sawOtherName = true;
  }
  if (!found)
    return { ok: false, reason: unavailable ? 'UNAVAILABLE' : sawOtherName ? 'NAME' : 'NOT_FOUND' };
  const input = { ...base, cuil: found.cuil };
  if (validateIdentityInput(input, todayIso).length) return { ok: false, reason: 'INVALID' };
  const report = checkIdentityClaims(input, {
    bcra: found.bcra,
    dni: card,
    face: faceEvidence(face),
    requireFace: true,
  });
  return report.ok ? { ok: true, input, report } : { ok: false, reason: 'CLAIMS', report };
}

/**
 * Build the credential on the phone and sign it with the person's own key. Throws when the checks have not all passed.
 * @param {{ input:object, photo:Uint8Array, report:object, face:{ok:boolean}, userKey:object, random:Function, todayIso:string }} o
 * @returns {{credential:object, attestation:{validUntil:number, sig:Uint8Array}}}
 */
export function completeRiderKyc({ input, photo, report, face, userKey, random, todayIso }) {
  // The automatic checks (CUIL, BCRA, DNI barcode) must have passed for EXACTLY these data.
  if (!report?.ok) throw new Error('CLAIMS_NOT_VERIFIED');
  for (const k of ['cuil', 'documentNumber', 'sex', 'surname', 'givenNames', 'birthDate'])
    if (String(report.claim?.[k]) !== String(k === 'cuil' ? normalizeCuil(input[k]) : input[k]))
      throw new Error('CLAIMS_CHANGED');
  // and the live face (with its liveness and anti-spoofing checks) must have matched the photo on the card
  if (face?.ok !== true) throw new Error('FACE_NOT_VERIFIED');
  const credential = buildCredential({ ...input, photo }, random, todayIso); // throws on implausible input: show it to the user
  const validUntil = daysToIso(isoToDays(todayIso) + IDENTITY_VALID_DAYS);
  return { credential, attestation: attestIdentity(userKey, credential.root, validUntil) };
}

// ---- driver ------------------------------------------------------------------------------------------------------------

/** The credentials as they rest on the phone. The vehicle type is chosen first, the details after. */
const writeCreds = (w, c) =>
  w
    .str(c.name)
    .u8(c.vehicleType)
    .str(c.make)
    .str(c.model)
    .str(c.plate)
    .str(c.licenseClass)
    .str(c.licenseExpires)
    .str(c.vtvExpires)
    .str(c.insuranceExpires);
const readCreds = (r) => ({
  name: r.str(80),
  vehicleType: r.u8(),
  make: r.str(32),
  model: r.str(32),
  plate: r.str(16),
  licenseClass: r.str(8),
  licenseExpires: r.str(10),
  vtvExpires: r.str(10),
  insuranceExpires: r.str(10),
});
/** "toyota   corolla" to "TOYOTA COROLLA" */
export const normalizeVehicleText = (s) =>
  String(s ?? '')
    .trim()
    .replace(/\s+/g, ' ')
    .toUpperCase();

/**
 * The documents a driver declares (professional clase D licence for a car, clase A for a motorbike; VTV; insurance) and the vehicle they
 * are tied to. The vehicle type (car or motorbike) is chosen first and decides which class and plate formats are valid.
 */
export function validateDriverInput(c, todayIso) {
  const out = [];
  const type = c?.vehicleType;
  if (type !== 1 && type !== 2) out.push('VEHICLE_TYPE');
  // the professional class D for a car, class A for a motorbike
  const classOk = type === 2 ? /^A(\.?\d){0,2}$/i : /^D\d?$/i;
  if (!c || !classOk.test((c.licenseClass ?? '').trim())) out.push('LICENSE_CLASS');
  if (!isValidArgentinePlate(String(c?.plate ?? ''), type)) out.push('PLATE');
  for (const [k, code] of [
    ['make', 'MAKE'],
    ['model', 'MODEL'],
  ]) {
    const v = normalizeVehicleText(c?.[k]);
    if (v.length < 2 || v.length > 24 || !/[A-Z0-9]/.test(v)) out.push(code);
  }
  for (const [k, code] of [
    ['licenseExpires', 'LICENSE_EXPIRED'],
    ['vtvExpires', 'VTV_EXPIRED'],
    ['insuranceExpires', 'INSURANCE_EXPIRED'],
  ]) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(c?.[k] ?? '') || c[k] < todayIso) out.push(code);
  }
  return out;
}

/** The driver's name on the documents must be the same person as the verified passenger identity. Checked here for early feedback; riders re-check it at pickup. */
export const namesMatchIdentity = (identityFullName, docName) =>
  namesCompatible(identityFullName, docName);

/**
 * Accepts the driver's declaration. Refused unless the documents are in date and fit the vehicle, and the live face check matched both the
 * licence photo and the verified passenger identity.
 * @returns {{ok:true, creds:object, validUntil:number} | {ok:false, problems:string[]}}
 */
export function completeDriverKyc({ creds, todayIso, face }) {
  const problems = validateDriverInput(creds, todayIso);
  if (problems.length) return { ok: false, problems };
  if (!face?.ok) return { ok: false, problems: ['FACE_NOT_VERIFIED'] };
  const c = {
    ...creds,
    name: normalizeName(creds.name),
    plate: creds.plate.toUpperCase().replace(/[\s-]/g, ''),
    make: normalizeVehicleText(creds.make),
    model: normalizeVehicleText(creds.model),
    licenseClass: creds.licenseClass.toUpperCase().trim(),
  };
  return { ok: true, creds: c, validUntil: isoToDays(todayIso) + IDENTITY_VALID_DAYS };
}

/** The driver profile rests on the phone, sealed. `validUntil` (days) is when the checks must be repeated. */
export function encodeDriverProfile(creds, validUntil) {
  return writeCreds(new Writer().u8(3), creds).u16(validUntil).finish();
}
export function decodeDriverProfile(bytes) {
  const r = new Reader(bytes);
  if (r.u8() !== 3) throw new RangeError('unknown driver profile version'); // an older profile is verified again
  const creds = readCreds(r);
  const validUntil = r.u16();
  r.end();
  return { creds, validUntil };
}
