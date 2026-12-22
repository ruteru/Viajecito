/**
 * The machine readable zone on the back of the ID card, from what a text recogniser read off a camera picture.
 * Text recognisers are good with letters and bad with the filler sign `<`, and mix up 0 and O, 1 and I and so on, so the lines are cleaned
 * first and then every check digit of the standard decides whether what was read is right (`parseMrzTd1`): a misread character does not pass
 * them, and the camera simply takes the next picture.
 */
import { namesCompatible, parseMrzTd1 } from './fields';

const NUMERIC = { O: '0', Q: '0', D: '0', I: '1', L: '1', Z: '2', S: '5', B: '8', G: '6' };
const ALPHA = { 0: 'O', 1: 'I', 2: 'Z', 5: 'S', 8: 'B', 6: 'G' };
const fixAt = (s, from, to, map) =>
  s.slice(0, from) + [...s.slice(from, to)].map((c) => map[c] ?? c).join('') + s.slice(to);

/** One recognised line to 30 characters of A-Z, 0-9 and <, or null when it cannot be a line of the zone. */
export function cleanMrzLine(raw) {
  let s = String(raw ?? '')
    .toUpperCase()
    .replace(/[\u00ab\u2039\u3008\u300a]/g, '<')
    .replace(/\s+/g, '')
    .replace(/[^A-Z0-9<]/g, '<');
  if (s.length < 26 || s.length > 34) return null;
  if (s.length > 30) s = s.slice(0, 30);
  return s.padEnd(30, '<');
}

/** The characters of each line that can only be digits or only be letters are put right before the check digits are tried. */
function fixLines([a, b, c]) {
  let l1 = fixAt(a, 5, 15, NUMERIC); // an Argentine document number is digits, and so is its check digit
  l1 = fixAt(l1, 2, 5, ALPHA); // the issuing state
  let l2 = fixAt(b, 0, 7, NUMERIC);
  l2 = fixAt(l2, 8, 15, NUMERIC);
  l2 = fixAt(l2, 29, 30, NUMERIC);
  l2 = fixAt(l2, 15, 18, ALPHA);
  return [l1, l2, fixAt(c, 0, 30, ALPHA)];
}

/**
 * @param {string[]} recognised  what the text recogniser returned (lines or blocks, any order, with other text of the card around)
 * @returns the parsed zone (see parseMrzTd1) or null when the three lines were not found with every check digit right
 */
export function mrzFromText(recognised, today) {
  const lines = (recognised ?? [])
    .flatMap((t) => String(t).split(/\r?\n/))
    .map(cleanMrzLine)
    .filter(Boolean)
    .slice(0, 10);
  for (let i = 0; i < lines.length; i++) {
    if (lines[i][0] !== 'I' && lines[i][0] !== 'A' && lines[i][0] !== 'C') continue;
    for (let j = i + 1; j < lines.length; j++)
      for (let k = j + 1; k < lines.length; k++) {
        const mrz = parseMrzTd1(fixLines([lines[i], lines[j], lines[k]]), today);
        if (mrz) return mrz;
      }
  }
  return null;
}

const asNumber = (s) =>
  String(s ?? '')
    .replace(/\D/g, '')
    .replace(/^0+/, '');

/**
 * Do the front (the barcode, read as `parseDniBarcode` does) and the back (the zone) belong to one card? Number, birth date, sex and name
 * have to be the same: two independent printings of the same data, one on each side, read by the camera.
 */
export function cardSidesAgree(card, mrz) {
  return (
    asNumber(card.documentNumber) === asNumber(mrz.documentNumber) &&
    card.birthDate === mrz.birthDate &&
    card.sex === mrz.sex &&
    namesCompatible(`${card.surname} ${card.givenNames}`, `${mrz.surname} ${mrz.givenNames}`)
  );
}
