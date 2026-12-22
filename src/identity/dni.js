/**
 * The PDF417 barcode on the back of the DNI card carries the printed data as text separated by `@`:
 *   trámite @ apellido @ nombre @ sexo @ número @ ejemplar @ nacimiento(dd/mm/aaaa) @ emisión(dd/mm/aaaa) @ ...
 * It is NOT signed: anyone can print a barcode with any content, so reading it saves typing and gives a second source to compare with
 * what was typed, but it proves nothing by itself.
 */
import { isIsoDate, normalizeName } from './fields';

const toIso = (dmy) => {
  const m = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(dmy);
  if (!m) return null;
  const iso = `${m[3]}-${m[2]}-${m[1]}`;
  return isIsoDate(iso) ? iso : null;
};

/** @returns {{surname:string, givenNames:string, sex:'M'|'F'|'X', documentNumber:string, birthDate:string, issueDate:string|null, procedure:string} | null} */
export function parseDniBarcode(text) {
  const p = String(text ?? '')
    .trim()
    .split('@');
  if (p.length < 8) return null;
  const [procedure, surname, given, sex, number, , birth, issue] = p.map((s) => s.trim());
  const birthDate = toIso(birth);
  if (!birthDate || !['M', 'F', 'X'].includes(sex) || !/^\d{6,9}$/.test(number)) return null;
  const s = normalizeName(surname);
  const g = normalizeName(given);
  if (!s || !g) return null;
  return {
    surname: s,
    givenNames: g,
    sex,
    documentNumber: number,
    birthDate,
    issueDate: toIso(issue),
    procedure,
  };
}
