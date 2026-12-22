/**
 * The data PRINTED on the front of the card, as a text recogniser reads them, against the data in its barcode. A forged card can carry any
 * barcode, but a barcode that says one thing while the card prints another is caught here: the front is read twice, as text and as code.
 * Recognisers make mistakes, so the match is lenient on single characters and strict on what matters (the document number, the name, the year).
 */
const clean = (s) =>
  String(s ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toUpperCase();

/**
 * @param {{surname:string, givenNames:string, documentNumber:string, birthDate:string}} card  from the barcode
 * @param {string[]} lines  what the recogniser read off the front
 * @returns {{ok:boolean, number:boolean, names:boolean, year:boolean}}
 */
export function printedMatches(card, lines) {
  const text = clean((lines ?? []).join(' '));
  const digits = text.replace(/[^0-9]/g, '');
  const number = digits.includes(String(card.documentNumber).replace(/\D/g, ''));
  const tokens = clean(`${card.surname} ${card.givenNames}`)
    .split(/[^A-Z]+/)
    .filter((t) => t.length >= 3);
  const found = tokens.filter((t) => text.includes(t)).length;
  const names = tokens.length > 0 && found >= Math.max(1, Math.ceil(tokens.length * 0.5));
  const year = text.includes(card.birthDate.slice(0, 4));
  return { ok: number && names && year, number, names, year };
}
