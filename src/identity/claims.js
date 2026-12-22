/**
 * The automatic checks on what a person declares, in one place, run by the phone before it signs the person's own identity statement.
 * Every check says PASS, FAIL or why it could not run; nothing is assumed.
 *
 *   CUIL valid, of a person, agreeing with the declared sex, carrying the document number
 *   BCRA  the registry name for that CUIL is the declared name
 *   DNI   the data read from the card's barcode (number, sex, name, birth date) agrees with what was declared
 *   FACE  the face on the document is the face of the person in front of the camera, who also passed a liveness challenge (src/face).
 *         Reported as pending until it has run, so nobody mistakes the other checks for it.
 *
 * None of these proves that the person holding the phone is the person on the document. They prove the declared data is consistent
 * with itself, with the public registry and with the card. See docs/KYC.md.
 */
import { namesCompatible } from './fields';
import { cuilMatchesDocument, parseCuil, prefixAgreesWithSex } from './cuil';
import { bcraNameMatches, lookupBcra } from './bcra';

const PASS = 'PASS';
const FAIL = 'FAIL';
const WARN = 'WARN'; // does not block, but is shown

/**
 * @param {{surname:string, givenNames:string, sex:string, cuil:string, documentNumber:string, birthDate:string}} claim  what the person typed
 * @param {{bcra?: object|null, dni?: object|null, requireDni?: boolean}} evidence
 *   `bcra` is the result of lookupBcra, `dni` the result of parseDniBarcode
 * @returns {{ok:boolean, retry:boolean, checks:{id:string, state:string}[], failures:string[], pending:string[]}}
 */
export function checkIdentityClaims(
  claim,
  {
    bcra = null,
    dni = null,
    face = null,
    requireDni = true,
    requireFace = false,
    cuilSexBlocks = true,
  } = {},
) {
  const checks = [];
  const add = (id, state) => checks.push({ id, state });
  const c = parseCuil(claim.cuil);

  add('CUIL_VALID', c.ok && c.kind === 'PERSON' ? PASS : FAIL);
  // The prefix of a CUIL is an inference about sex, and ANSES records can be wrong. The card is the authority on sex: when the card that was
  // read says the same as the declaration, a disagreeing prefix is a warning to fix at ANSES, not a reason to turn a real person away.
  const prefixOk = c.ok && prefixAgreesWithSex(c.prefix, claim.sex);
  const cardAgrees = !!dni && dni.sex === claim.sex;
  add('CUIL_SEX', prefixOk ? PASS : c.ok && (cardAgrees || !cuilSexBlocks) ? WARN : FAIL);
  add('CUIL_DNI', c.ok && cuilMatchesDocument(c.cuil, claim.documentNumber) ? PASS : FAIL);

  if (!c.ok || c.kind !== 'PERSON') add('BCRA', 'SKIPPED');
  else if (!bcra) add('BCRA', 'SKIPPED');
  else if (bcra.status === 'UNAVAILABLE') add('BCRA', 'UNAVAILABLE');
  else if (bcra.status === 'NOT_FOUND') add('BCRA', 'NOT_FOUND');
  else
    add('BCRA', bcraNameMatches(bcra.denominacion, claim.surname, claim.givenNames) ? PASS : FAIL);

  if (!dni) add('DNI_SCAN', requireDni ? 'MISSING' : 'SKIPPED');
  else {
    add('DNI_SCAN', PASS);
    add('DNI_NUMBER', dni.documentNumber === String(claim.documentNumber) ? PASS : FAIL);
    add('DNI_SEX', dni.sex === claim.sex ? PASS : FAIL);
    add(
      'DNI_NAME',
      namesCompatible(`${dni.surname} ${dni.givenNames}`, `${claim.surname} ${claim.givenNames}`)
        ? PASS
        : FAIL,
    );
    add('DNI_BIRTH', dni.birthDate === claim.birthDate ? PASS : FAIL);
  }

  // the face comparison and the liveness challenge, run on the phone (src/face): `face` is {match, liveness}
  if (!face) add('FACE', requireFace ? 'MISSING' : 'SKIPPED');
  else {
    add('FACE_LIVENESS', face.liveness ? PASS : FAIL);
    add('FACE_MATCH', face.match ? PASS : FAIL);
    if (face.real !== undefined) add('FACE_REAL', face.real ? PASS : FAIL); // a living face, not a picture of one
  }

  const bad = checks.filter((x) => x.state !== PASS && x.state !== WARN && x.state !== 'SKIPPED');
  const skippedBcra = checks.some((x) => x.id === 'BCRA' && x.state === 'SKIPPED') && c.ok;
  return {
    claim: { ...claim, cuil: c.ok ? c.cuil : String(claim.cuil ?? '') }, // what was checked, so a later edit cannot reuse this result
    ok: bad.length === 0 && !skippedBcra,
    retry: checks.some((x) => x.state === 'UNAVAILABLE'),
    checks,
    failures: bad.map((x) => (x.state === PASS ? x.id : `${x.id}_${x.state}`)),
    pending: face ? [] : ['FACE'],
  };
}
