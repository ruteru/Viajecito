/**
 * Identity fields, normalisation and extraction helpers.
 *
 * IMPORTANT: extracting data from a document is NOT verifying it. A printed barcode or MRZ is unsigned text that
 * anybody can forge. The checks run on the phone (see docs/KYC.md).
 */

import { cuilMatchesDocument, parseCuil } from './cuil';

/** Fixed order: the position of a field is part of what the holder signs. */
export const FIELD = {
  CUIL: 0, // 11 digits. Its middle 8 digits are the DNI number, its prefix agrees with the sex (see cuil.js)
  DOC_NUMBER: 1,
  SURNAME: 2,
  GIVEN_NAMES: 3,
  BIRTH_DATE: 4,
  SEX: 5,
  ADULT_FROM: 6, // the date the person turns 18: lets us prove "adult" without revealing the birth date
  PHOTO_HASH: 7, // sha256 of the verified face photo (hex)
};
export const FIELD_COUNT = 8;
export const FIELD_NAMES = [
  'cuil',
  'documentNumber',
  'surname',
  'givenNames',
  'birthDate',
  'sex',
  'adultFrom',
  'photoHash',
];

const ISO = /^\d{4}-\d{2}-\d{2}$/;

export function isIsoDate(s) {
  if (typeof s !== 'string' || !ISO.test(s)) return false;
  const d = new Date(`${s}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
}

const ACCENTS = {
  á: 'a',
  à: 'a',
  â: 'a',
  ä: 'a',
  ã: 'a',
  é: 'e',
  è: 'e',
  ê: 'e',
  ë: 'e',
  í: 'i',
  ì: 'i',
  î: 'i',
  ï: 'i',
  ó: 'o',
  ò: 'o',
  ô: 'o',
  ö: 'o',
  õ: 'o',
  ú: 'u',
  ù: 'u',
  û: 'u',
  ü: 'u',
  ñ: 'n',
  ç: 'c',
};

/** Removes accents. Falls back to a table if the JavaScript engine has no `normalize` (not every mobile engine does). */
function stripAccents(s) {
  try {
    return s.normalize('NFD').replace(/[\u0300-\u036f]/g, '');
  } catch {
    return s.replace(/[\u00c0-\u017f]/g, (c) => ACCENTS[c.toLowerCase()] ?? c);
  }
}

/** Uppercase, no accents, letters and single spaces only. */
export function normalizeName(s) {
  return stripAccents(String(s ?? ''))
    .toUpperCase()
    .replace(/[^A-Z ]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Is the name on the identity the same person as the name on another document (for example the driver's vehicle credentials)?
 * Order does not matter and one side may show fewer given names, but at least two tokens must agree.
 */
export function namesCompatible(a, b) {
  const x = new Set(normalizeName(a).split(' ').filter(Boolean));
  const y = new Set(normalizeName(b).split(' ').filter(Boolean));
  const [small, big] = x.size <= y.size ? [x, y] : [y, x];
  return small.size >= 2 && [...small].every((t) => big.has(t));
}

/** The ISO date on which someone born on `birthIso` turns `years`. */
export function dateWhenAge(birthIso, years = 18) {
  const [y, m, d] = birthIso.split('-').map(Number);
  const t = new Date(Date.UTC(y + years, m - 1, d));
  if (t.getUTCMonth() !== m - 1) t.setUTCDate(0); // Feb 29 in a non-leap year: the last day of February
  return t.toISOString().slice(0, 10);
}

/**
 * @param {Object} f
 * @returns {string[]} failures (empty = plausible). Plausible is not verified.
 */
export function validateIdentityInput(f, todayIso = new Date().toISOString().slice(0, 10)) {
  const out = [];
  if (!/^\d{6,9}$/.test(f.documentNumber ?? '')) out.push('DOC_NUMBER');
  for (const k of ['surname', 'givenNames']) {
    const n = normalizeName(f[k]);
    if (n.length < 1 || n.length > 80) out.push(k.toUpperCase());
  }
  if (!isIsoDate(f.birthDate) || f.birthDate > todayIso || f.birthDate < '1900-01-01')
    out.push('BIRTH_DATE');
  if (!['M', 'F', 'X'].includes(f.sex)) out.push('SEX');
  // CUIL: valid, a person's, and carrying the document number. Whether its prefix agrees with the sex is NOT a reason to refuse: ANSES records
  // can carry the other sex's prefix for a real person, and the card is the authority on sex. checkIdentityClaims reports it as a warning.
  const c = parseCuil(f.cuil);
  if (!c.ok) out.push('CUIL');
  else {
    if (c.kind !== 'PERSON') out.push('CUIL_NOT_PERSON');
    if (/^\d{6,9}$/.test(f.documentNumber ?? '') && !cuilMatchesDocument(c.cuil, f.documentNumber))
      out.push('CUIL_DNI');
  }
  return out;
}

// ---- ICAO 9303 machine readable zone (TD1: three lines of 30 characters, the ID-card format) ---------------------

const WEIGHTS = [7, 3, 1];
function mrzValue(ch) {
  if (ch === '<') return 0;
  if (ch >= '0' && ch <= '9') return ch.charCodeAt(0) - 48;
  if (ch >= 'A' && ch <= 'Z') return ch.charCodeAt(0) - 55;
  return NaN;
}
/** ICAO check digit (weights 7, 3, 1). */
export function mrzCheckDigit(s) {
  let sum = 0;
  for (let i = 0; i < s.length; i++) sum += mrzValue(s[i]) * WEIGHTS[i % 3];
  return Number.isNaN(sum) ? NaN : sum % 10;
}

const yymmdd = (s, pivotYear, today) => {
  if (!/^\d{6}$/.test(s)) return null;
  const yy = Number(s.slice(0, 2));
  const century =
    pivotYear === 'birth' ? (2000 + yy > Number(today.slice(0, 4)) ? 1900 : 2000) : 2000;
  const iso = `${century + yy}-${s.slice(2, 4)}-${s.slice(4, 6)}`;
  return isIsoDate(iso) ? iso : null;
};

/**
 * Parse a TD1 MRZ and check EVERY check digit. Returns null when anything is off.
 * (Whether a given Argentine document carries a TD1 zone is not assumed: this is the ICAO standard, used when present.)
 * @param {string[]} lines three lines of 30 characters
 */
export function parseMrzTd1(lines, today = new Date().toISOString().slice(0, 10)) {
  if (
    !Array.isArray(lines) ||
    lines.length !== 3 ||
    lines.some((l) => typeof l !== 'string' || l.length !== 30)
  )
    return null;
  const [l1, l2, l3] = lines.map((l) => l.toUpperCase());
  const num = l1.slice(5, 14);
  const checks = [
    [num, l1[14]],
    [l2.slice(0, 6), l2[6]],
    [l2.slice(8, 14), l2[14]],
    [l1.slice(5, 30) + l2.slice(0, 7) + l2.slice(8, 15) + l2.slice(18, 29), l2[29]],
  ];
  for (const [value, cd] of checks) {
    if (!/^\d$/.test(cd) || mrzCheckDigit(value) !== Number(cd)) return null;
  }
  const birthDate = yymmdd(l2.slice(0, 6), 'birth', today);
  const expiry = yymmdd(l2.slice(8, 14), 'expiry', today);
  if (!birthDate || !expiry) return null;
  const [surname, given = ''] = l3.split('<<');
  return {
    documentCode: l1.slice(0, 2).replace(/</g, ''),
    issuingState: l1.slice(2, 5).replace(/</g, ''),
    documentNumber: num.replace(/</g, ''),
    birthDate,
    sex: l2[7] === '<' ? 'X' : l2[7],
    expiry,
    nationality: l2.slice(15, 18).replace(/</g, ''),
    surname: surname.replace(/</g, ' ').trim(),
    givenNames: given.replace(/</g, ' ').trim(),
  };
}

/**
 * A TD1 zone (three lines of 30 characters) with every check digit, for tests and tools. The app never makes one: it only reads them.
 * @param {{documentNumber:string, birthDate:string, sex:'M'|'F'|'X', expiry:string, surname:string, givenNames:string, nationality?:string}} p  dates as YYYY-MM-DD
 */
export function makeMrzTd1(p) {
  const pad = (s, n) => (s + '<'.repeat(n)).slice(0, n);
  const yymmdd = (iso) => iso.slice(2, 4) + iso.slice(5, 7) + iso.slice(8, 10);
  const num = pad(p.documentNumber, 9);
  const l1 = pad(`IDARG${num}${mrzCheckDigit(num)}`, 30);
  const birth = yymmdd(p.birthDate);
  const exp = yymmdd(p.expiry);
  const body = `${birth}${mrzCheckDigit(birth)}${p.sex === 'X' ? '<' : p.sex}${exp}${mrzCheckDigit(exp)}${p.nationality ?? 'ARG'}`;
  const l2a = pad(body, 29);
  const composite = mrzCheckDigit(
    l1.slice(5, 30) + l2a.slice(0, 7) + l2a.slice(8, 15) + l2a.slice(18, 29),
  );
  const names = (s) => s.toUpperCase().trim().replace(/\s+/g, '<');
  return [l1, `${l2a}${composite}`, pad(`${names(p.surname)}<<${names(p.givenNames)}`, 30)];
}
