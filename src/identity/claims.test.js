import {
  makeCuil,
  normalizeCuil,
  parseCuil,
  prefixAgreesWithSex,
  cuilMatchesDocument,
} from './cuil';
import { bcraNameMatches, lookupBcra } from './bcra';
import { parseDniBarcode } from './dni';
import { checkIdentityClaims } from './claims';
import { FIELD } from './fields';
import { validateIdentityInput } from './fields';

const DNI = '30123456';
const CLAIM = {
  surname: 'Gomez',
  givenNames: 'Ana Maria',
  sex: 'F',
  documentNumber: DNI,
  cuil: makeCuil(DNI, 'F'),
  birthDate: '1990-05-10',
};
const FOUND = { status: 'FOUND', denominacion: 'GOMEZ ANA MARIA' };
const BARCODE = '00123456789@GOMEZ@ANA MARIA@F@30123456@A@10/05/1990@01/02/2020@205';

describe('CUIL', () => {
  it('builds and validates the check digit, with or without separators', () => {
    const c = makeCuil('12345678', 'M');
    expect(c).toMatch(/^20\d{8}\d$/);
    expect(parseCuil(c).ok).toBe(true);
    expect(parseCuil(`${c.slice(0, 2)}-${c.slice(2, 10)}-${c.slice(10)}`).ok).toBe(true);
    expect(normalizeCuil('20 12345678 6')).toBe('20123456786');
  });

  it('rejects wrong digits, wrong length, unknown prefixes and companies as persons', () => {
    const c = makeCuil('12345678', 'M');
    const wrong = c.slice(0, 10) + ((Number(c[10]) + 1) % 10);
    expect(parseCuil(wrong)).toEqual({ ok: false, reason: 'CHECK_DIGIT' });
    expect(parseCuil('123')).toEqual({ ok: false, reason: 'FORMAT' });
    expect(parseCuil('99123456780').reason).toBe('PREFIX');
    expect(parseCuil('30500010912')).toMatchObject({ ok: true, kind: 'COMPANY' });
  });

  it('uses prefix 23 when the digit of 20 or 27 would not exist, and it still validates', () => {
    let found = 0;
    for (let n = 10000000; n < 10000400 && found < 3; n++) {
      const c = makeCuil(String(n), 'M');
      if (c.startsWith('23')) {
        found++;
        expect(parseCuil(c).ok).toBe(true);
        expect(prefixAgreesWithSex('23', 'M') && prefixAgreesWithSex('23', 'F')).toBe(true);
      }
    }
    expect(found).toBeGreaterThan(0);
  });

  it('ties sex and document number to the CUIL', () => {
    expect(prefixAgreesWithSex('20', 'M')).toBe(true);
    expect(prefixAgreesWithSex('20', 'F')).toBe(false);
    expect(prefixAgreesWithSex('27', 'F')).toBe(true);
    expect(prefixAgreesWithSex('27', 'M')).toBe(false);
    expect(prefixAgreesWithSex('30', 'M')).toBe(false);
    expect(cuilMatchesDocument(CLAIM.cuil, DNI)).toBe(true);
    expect(cuilMatchesDocument(CLAIM.cuil, '30123457')).toBe(false);
    expect(cuilMatchesDocument(makeCuil('5123456', 'F'), '5123456')).toBe(true); // 7 digit DNI is padded
  });
});

describe('BCRA lookup', () => {
  const reply = (status, body) => async () => ({
    status,
    ok: status >= 200 && status < 300,
    json: async () => body,
  });

  it('reads only the name, and only when the answer is about the CUIL we asked', async () => {
    const f = reply(200, {
      status: 200,
      results: {
        identificacion: Number(CLAIM.cuil),
        denominacion: 'GOMEZ ANA MARIA',
        periodos: [{ entidades: [{ monto: 1 }] }],
      },
    });
    const r = await lookupBcra(CLAIM.cuil, { fetchFn: f });
    expect(r).toEqual({ status: 'FOUND', denominacion: 'GOMEZ ANA MARIA' }); // the debts are not in the result
    const other = reply(200, {
      results: { identificacion: 20111111112, denominacion: 'OTRA PERSONA' },
    });
    expect(await lookupBcra(CLAIM.cuil, { fetchFn: other })).toEqual({
      status: 'UNAVAILABLE',
      reason: 'BAD_RESPONSE',
    });
  });

  it('tells apart not found, server trouble and no network', async () => {
    expect(await lookupBcra(CLAIM.cuil, { fetchFn: reply(404, { errorMessages: ['x'] }) })).toEqual(
      { status: 'NOT_FOUND' },
    );
    expect(await lookupBcra(CLAIM.cuil, { fetchFn: reply(503, {}) })).toEqual({
      status: 'UNAVAILABLE',
      reason: 'HTTP_503',
    });
    const down = async () => {
      throw new TypeError('Network request failed');
    };
    expect(await lookupBcra(CLAIM.cuil, { fetchFn: down })).toEqual({
      status: 'UNAVAILABLE',
      reason: 'NETWORK',
    });
  });

  it('matches names regardless of order and extra given names, never a different person', () => {
    expect(bcraNameMatches('GOMEZ ANA MARIA', 'Gomez', 'Ana Maria')).toBe(true);
    expect(bcraNameMatches('GOMEZ ANA MARIA LUISA', 'Gomez', 'Ana Maria')).toBe(true);
    expect(bcraNameMatches('GOMEZ ANA MARIA', 'Perez', 'Ana Maria')).toBe(false);
    expect(bcraNameMatches('GOMEZ ANA MARIA', 'Gomez', 'Lucia')).toBe(false);
  });
});

describe('DNI barcode', () => {
  it('reads the eight field form printed on the current card (synthetic data)', () => {
    const p = parseDniBarcode(
      '00987654321@LOPEZ RUIZ@MARTA ELENA@F@30555111@B@02/03/1980@15/06/2021',
    );
    expect(p).toMatchObject({
      surname: 'LOPEZ RUIZ',
      givenNames: 'MARTA ELENA',
      sex: 'F',
      documentNumber: '30555111',
      birthDate: '1980-03-02',
      issueDate: '2021-06-15',
    });
  });

  it('reads the printed data and refuses anything malformed', () => {
    expect(parseDniBarcode(BARCODE)).toMatchObject({
      surname: 'GOMEZ',
      givenNames: 'ANA MARIA',
      sex: 'F',
      documentNumber: DNI,
      birthDate: '1990-05-10',
    });
    expect(parseDniBarcode('hola')).toBeNull();
    expect(parseDniBarcode(BARCODE.replace('@F@', '@Z@'))).toBeNull();
    expect(parseDniBarcode(BARCODE.replace('10/05/1990', '32/13/1990'))).toBeNull();
  });
});

describe('claims', () => {
  const dni = parseDniBarcode(BARCODE);

  it('passes when everything agrees, and still reports the face as pending', () => {
    const r = checkIdentityClaims(CLAIM, { bcra: FOUND, dni });
    expect(r.ok).toBe(true);
    expect(r.failures).toEqual([]);
    expect(r.pending).toEqual(['FACE']);
  });

  it.each([
    ['a CUIL of another document number', { cuil: makeCuil('30999999', 'F') }, 'CUIL_DNI'],
    ['a name that is not the registered one', { surname: 'Lopez' }, 'BCRA'],
    ['a different sex than the card', { sex: 'M', cuil: makeCuil(DNI, 'M') }, 'DNI_SEX'],
    ['a different birth date than the card', { birthDate: '1991-05-10' }, 'DNI_BIRTH'],
  ])('fails with %s', (_, over, id) => {
    const r = checkIdentityClaims({ ...CLAIM, ...over }, { bcra: FOUND, dni });
    expect(r.ok).toBe(false);
    expect(r.failures.join(' ')).toContain(id);
  });

  it('adds the face comparison and the liveness challenge, and requires them when asked', () => {
    const base = { bcra: FOUND, dni, requireFace: true };
    expect(checkIdentityClaims(CLAIM, base).failures).toContain('FACE_MISSING');
    const good = checkIdentityClaims(CLAIM, { ...base, face: { match: true, liveness: true } });
    expect(good.ok).toBe(true);
    expect(good.pending).toEqual([]);
    expect(
      checkIdentityClaims(CLAIM, { ...base, face: { match: false, liveness: true } }).failures,
    ).toContain('FACE_MATCH_FAIL');
    expect(
      checkIdentityClaims(CLAIM, { ...base, face: { match: true, liveness: false } }).failures,
    ).toContain('FACE_LIVENESS_FAIL');
  });

  it('a CUIL whose prefix disagrees with the sex is a warning when the card agrees with the declaration, a failure when nothing arbitrates', () => {
    const odd = { ...CLAIM, cuil: makeCuil(DNI, 'M') }; // a man's prefix on a record that is declared and printed as female
    const withCard = checkIdentityClaims(odd, { bcra: FOUND, dni });
    expect(withCard.checks.find((x) => x.id === 'CUIL_SEX').state).toBe('WARN');
    expect(withCard.ok).toBe(true);
    const noCard = checkIdentityClaims(odd, { bcra: FOUND, requireDni: false });
    expect(noCard.ok).toBe(false);
    expect(noCard.failures).toContain('CUIL_SEX_FAIL');
    // and a card that says the opposite of the declaration never passes
    expect(checkIdentityClaims({ ...odd, sex: 'M' }, { bcra: FOUND, dni }).failures).toContain(
      'DNI_SEX_FAIL',
    );
  });

  it('cannot pass without the BCRA answer or without the card, and flags a retryable outage', () => {
    expect(checkIdentityClaims(CLAIM, { dni }).ok).toBe(false);
    expect(checkIdentityClaims(CLAIM, { bcra: { status: 'NOT_FOUND' }, dni }).failures).toContain(
      'BCRA_NOT_FOUND',
    );
    const out = checkIdentityClaims(CLAIM, {
      bcra: { status: 'UNAVAILABLE', reason: 'NETWORK' },
      dni,
    });
    expect(out.ok).toBe(false);
    expect(out.retry).toBe(true);
    expect(checkIdentityClaims(CLAIM, { bcra: FOUND }).failures).toContain('DNI_SCAN_MISSING');
    expect(checkIdentityClaims(CLAIM, { bcra: FOUND, requireDni: false }).ok).toBe(true);
  });

  it('feeds the credential input validation', () => {
    const base = {
      cuil: CLAIM.cuil,
      documentNumber: DNI,
      surname: 'Gomez',
      givenNames: 'Ana',
      birthDate: '1990-05-10',
      sex: 'F',
    };
    expect(validateIdentityInput(base, '2026-12-21')).toEqual([]);
    expect(validateIdentityInput({ ...base, cuil: '' }, '2026-12-21')).toContain('CUIL');
    // a prefix of the other sex is a warning in the claims check, never a reason to refuse the identity itself
    expect(validateIdentityInput({ ...base, sex: 'M' }, '2026-12-21')).toEqual([]);
    expect(validateIdentityInput({ ...base, documentNumber: '30123457' }, '2026-12-21')).toContain(
      'CUIL_DNI',
    );
  });
});
