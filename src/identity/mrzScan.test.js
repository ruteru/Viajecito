import { makeMrzTd1, parseMrzTd1 } from './fields';
import { cardSidesAgree, cleanMrzLine, mrzFromText } from './mrzScan';

const TODAY = '2026-12-22';
const PERSON = {
  documentNumber: '30123456',
  birthDate: '1990-05-10',
  sex: 'F',
  expiry: '2039-04-03',
  surname: 'GOMEZ',
  givenNames: 'ANA MARIA',
};

describe('the machine readable zone read by a text recogniser', () => {
  const lines = makeMrzTd1(PERSON);

  it('the test generator makes a zone the standard parser accepts', () => {
    expect(lines.every((l) => l.length === 30)).toBe(true);
    expect(parseMrzTd1(lines, TODAY)).toMatchObject({
      documentNumber: '30123456',
      birthDate: '1990-05-10',
      sex: 'F',
      surname: 'GOMEZ',
      givenNames: 'ANA MARIA',
    });
  });

  it('finds the three lines among other text of the card, in blocks or lines', () => {
    const noise = ['REPUBLICA ARGENTINA', 'Domicilio', 'CALLE FALSA 123'];
    expect(mrzFromText([...noise, ...lines], TODAY)?.surname).toBe('GOMEZ');
    expect(mrzFromText([...noise, lines.join('\n')], TODAY)?.surname).toBe('GOMEZ');
  });

  it('puts right what recognisers get wrong: spaces, 0 and O, filler signs that come out as letters or marks', () => {
    const [a, b, c] = lines;
    const damaged = [
      a.replace(/</g, '< ').replace('30123456', '3O123456'),
      b.replace('900510', '9OO51O'),
      c.replace(/<</, '\u00ab\u00ab').replace(/</g, '\u2039'),
    ];
    expect(mrzFromText(damaged, TODAY)?.documentNumber).toBe('30123456');
  });

  it('refuses a read with a wrong character the fixes cannot explain: the check digits decide', () => {
    const [a, b, c] = lines;
    expect(mrzFromText([a.replace('30123456', '30123457'), b, c], TODAY)).toBeNull();
    expect(mrzFromText([a, b.replace('900510', '900511'), c], TODAY)).toBeNull();
    expect(mrzFromText(['GARBAGE', 'MORE GARBAGE'], TODAY)).toBeNull();
    expect(mrzFromText(null, TODAY)).toBeNull();
  });

  it('cleans a line to 30 characters or says it cannot be one', () => {
    expect(cleanMrzLine('ab c')).toBeNull();
    expect(cleanMrzLine('I'.repeat(28))).toHaveLength(30);
    expect(cleanMrzLine('x'.repeat(60))).toBeNull();
  });
});

describe('the two sides of one card', () => {
  const mrz = parseMrzTd1(makeMrzTd1(PERSON), TODAY);
  const card = {
    surname: 'GOMEZ',
    givenNames: 'ANA MARIA',
    sex: 'F',
    documentNumber: '30123456',
    birthDate: '1990-05-10',
  };

  it('agree when number, birth date, sex and name are the same', () => {
    expect(cardSidesAgree(card, mrz)).toBe(true);
    expect(cardSidesAgree({ ...card, givenNames: 'ANA' }, mrz)).toBe(true); // fewer given names are the same person
  });

  it('do not agree when any of them differs: a front and a back that are not from the same card', () => {
    expect(cardSidesAgree({ ...card, documentNumber: '30123457' }, mrz)).toBe(false);
    expect(cardSidesAgree({ ...card, birthDate: '1990-05-11' }, mrz)).toBe(false);
    expect(cardSidesAgree({ ...card, sex: 'M' }, mrz)).toBe(false);
    expect(cardSidesAgree({ ...card, surname: 'LOPEZ' }, mrz)).toBe(false);
  });
});
