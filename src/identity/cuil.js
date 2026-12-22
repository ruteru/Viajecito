/**
 * CUIL / CUIT: 11 digits, `PP DDDDDDDD V`.
 *  - PP, the prefix: 20 man, 27 woman, 23 and 24 either (used when the check digit of 20 or 27 would not exist), 30, 33, 34 companies.
 *  - DDDDDDDD: the DNI number of the person, padded with zeros to 8 digits.
 *  - V: a modulus 11 check digit.
 * So a CUIL is not a secret and not an authenticator: anybody who knows a DNI number and a sex can compute it. What it gives us is
 * CONSISTENCY: the sex and the document number a person declares must agree with the CUIL they declare.
 */
const WEIGHTS = [5, 4, 3, 2, 7, 6, 5, 4, 3, 2];
const PERSON_PREFIXES = ['20', '23', '24', '27'];
const COMPANY_PREFIXES = ['30', '33', '34'];

/** Digits only, or null when it is not exactly 11 of them. Accepts `20-12345678-6` and `20 12345678 6`. */
export function normalizeCuil(input) {
  const d = String(input ?? '').replace(/[\s.-]/g, '');
  return /^\d{11}$/.test(d) ? d : null;
}

/** The modulus 11 digit for the first 10 digits, or null when none exists (the prefix has to change to 23). */
export function cuilCheckDigit(first10) {
  let sum = 0;
  for (let i = 0; i < 10; i++) sum += Number(first10[i]) * WEIGHTS[i];
  const r = 11 - (sum % 11);
  if (r === 11) return 0;
  return r === 10 ? null : r;
}

/** The CUIL a person with this DNI number and sex would have. Used by tests and by tools; never as proof of anything. */
export function makeCuil(documentNumber, sex) {
  const dni = String(documentNumber).padStart(8, '0');
  const base = sex === 'F' ? '27' : '20';
  const dv = cuilCheckDigit(base + dni);
  if (dv !== null) return base + dni + dv;
  return `23${dni}${sex === 'F' ? 4 : 9}`;
}

/**
 * Every CUIL a person with this document number could have, most likely first: the prefixes that agree with the sex on the card, then the
 * others. The card does not print the CUIL, but the CUIL is built from the document number: a prefix (20 man, 27 woman, 23 and 24 either) plus
 * the check digit. The prefix is NOT trusted to agree with the sex: ANSES records can be wrong, and a real person's CUIL can carry the other
 * sex's prefix, so all four are tried and the registry lookup that follows decides which one (if any) belongs to this name.
 */
export function cuilCandidates(documentNumber, sex) {
  const dni = String(documentNumber).padStart(8, '0');
  const first =
    sex === 'M' ? ['20', '23', '24'] : sex === 'F' ? ['27', '23', '24'] : PERSON_PREFIXES;
  const prefixes = [...first, ...PERSON_PREFIXES.filter((p) => !first.includes(p))];
  const out = [];
  for (const prefix of prefixes) {
    const dv = cuilCheckDigit(prefix + dni);
    if (dv !== null) out.push(prefix + dni + dv);
  }
  return out;
}

/**
 * @returns {{ok:true, cuil:string, prefix:string, dni:string, kind:'PERSON'|'COMPANY'} | {ok:false, reason:'FORMAT'|'CHECK_DIGIT'|'PREFIX'}}
 */
export function parseCuil(input) {
  const cuil = normalizeCuil(input);
  if (!cuil) return { ok: false, reason: 'FORMAT' };
  const prefix = cuil.slice(0, 2);
  const kind = PERSON_PREFIXES.includes(prefix)
    ? 'PERSON'
    : COMPANY_PREFIXES.includes(prefix)
      ? 'COMPANY'
      : null;
  if (!kind) return { ok: false, reason: 'PREFIX' };
  const dv = cuilCheckDigit(cuil.slice(0, 10));
  if (dv === null) {
    // only 23 (or 24) legitimately carries a digit chosen by rule, so a computed "10" is never valid
    return { ok: false, reason: 'CHECK_DIGIT' };
  }
  if (dv !== Number(cuil[10])) return { ok: false, reason: 'CHECK_DIGIT' };
  return { ok: true, cuil, prefix, dni: cuil.slice(2, 10), kind };
}

/** Does the prefix agree with the declared sex (M, F, X)? 23 and 24 can be either; X (non binary) accepts any person prefix. */
export function prefixAgreesWithSex(prefix, sex) {
  if (!PERSON_PREFIXES.includes(prefix)) return false;
  if (sex === 'X') return true;
  if (prefix === '20') return sex === 'M';
  if (prefix === '27') return sex === 'F';
  return sex === 'M' || sex === 'F'; // 23 and 24
}

/** Does the DNI number inside the CUIL equal the document number? */
export const cuilMatchesDocument = (cuil, documentNumber) =>
  /^\d{6,9}$/.test(String(documentNumber)) &&
  cuil.slice(2, 10) === String(documentNumber).padStart(8, '0');
