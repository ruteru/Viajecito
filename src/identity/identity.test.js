import { random, T0 } from '../p2p/testkit';
import { newIdentity } from '../p2p/crypto';
import { toHex, utf8 } from '../p2p/bytes';
import { daysToIso } from '../p2p/codec';
import {
  FIELD,
  cuilCandidates,
  printedMatches,
  parseCuil,
  DEFAULT_DISCLOSURE,
  Vault,
  attestIdentity,
  buildBundle,
  buildCredential,
  credentialRoot,
  dateWhenAge,
  decodeCredential,
  disclose,
  attestationHolds,
  encodeCredential,
  isIsoDate,
  mrzCheckDigit,
  namesCompatible,
  normalizeName,
  openLocal,
  parseMrzTd1,
  sealLocal,
  validateIdentityInput,
  verifyDisclosure,
  verifyIdentityBundle,
  makeCuil,
} from './index';

const TODAY = '2026-12-21';
const TODAY_DAYS = Math.floor(T0 / 86_400) - 18_262;
const PHOTO = utf8('pretend this is a JPEG of the face');
const INPUT = {
  cuil: makeCuil('30123456', 'M'),
  documentNumber: '30123456',
  surname: 'Pérez',
  givenNames: 'Juan Carlos',
  birthDate: '1985-03-02',
  sex: 'M',
  photo: PHOTO,
};
const make = (over = {}) => buildCredential({ ...INPUT, ...over }, random, TODAY);

describe('extraction helpers (plausible is not verified)', () => {
  it('normalises names and compares them across documents', () => {
    expect(normalizeName('  Pérez   Núñez ')).toBe('PEREZ NUNEZ');
    expect(namesCompatible('Juan Perez', 'PEREZ JUAN CARLOS')).toBe(true); // one document shows fewer given names
    expect(namesCompatible('Juan Perez', 'Pedro Perez')).toBe(false);
    expect(namesCompatible('Perez', 'Perez')).toBe(false); // a single token proves nothing
  });

  it('still normalises names on an engine without String.prototype.normalize', () => {
    const original = String.prototype.normalize;
    String.prototype.normalize = () => {
      throw new Error('not supported');
    };
    try {
      expect(normalizeName('Pérez Núñez Ángel')).toBe('PEREZ NUNEZ ANGEL');
      expect(namesCompatible('Juan Pérez', 'PEREZ JUAN')).toBe(true);
    } finally {
      String.prototype.normalize = original;
    }
  });

  it('computes the date someone turns 18 without exposing the birth date, including leap days', () => {
    expect(dateWhenAge('2008-12-21')).toBe('2026-12-21');
    expect(dateWhenAge('2008-12-22')).toBe('2026-12-22');
    expect(dateWhenAge('2008-02-29')).toBe('2026-02-28');
    expect(isIsoDate('2026-02-30')).toBe(false);
  });

  it('rejects implausible identity input', () => {
    expect(validateIdentityInput(INPUT, TODAY)).toEqual([]);
    const bad = (o) => validateIdentityInput({ ...INPUT, ...o }, TODAY);
    expect(bad({ documentNumber: '12' })).toContain('DOC_NUMBER');
    expect(bad({ cuil: '20123456780' })).toContain('CUIL');
    expect(bad({ surname: '' })).toContain('SURNAME');
    expect(bad({ birthDate: '2030-01-01' })).toContain('BIRTH_DATE');
    expect(bad({ birthDate: '1850-01-01' })).toContain('BIRTH_DATE');
    expect(bad({ sex: 'Z' })).toContain('SEX');
  });

  describe('ICAO 9303 machine readable zone (TD1)', () => {
    const SPECIMEN = [
      'I<UTOD231458907<<<<<<<<<<<<<<<',
      '7408122F1204159UTO<<<<<<<<<<<6',
      'ERIKSSON<<ANNA<MARIA<<<<<<<<<<',
    ];

    it('parses the ICAO specimen and checks every check digit', () => {
      expect(mrzCheckDigit('520727')).toBe(3);
      expect(parseMrzTd1(SPECIMEN, TODAY)).toMatchObject({
        documentNumber: 'D23145890',
        birthDate: '1974-08-12',
        sex: 'F',
        expiry: '2012-04-15',
        nationality: 'UTO',
        surname: 'ERIKSSON',
        givenNames: 'ANNA MARIA',
      });
    });

    it('returns nothing if a single character was altered, or the shape is wrong', () => {
      for (let line = 0; line < 2; line++) {
        const bad = [...SPECIMEN];
        bad[line] = bad[line].slice(0, 6) + (bad[line][6] === '5' ? '6' : '5') + bad[line].slice(7);
        expect(parseMrzTd1(bad, TODAY)).toBeNull();
      }
      expect(parseMrzTd1(SPECIMEN.slice(0, 2), TODAY)).toBeNull();
      expect(parseMrzTd1(['x', 'y', 'z'], TODAY)).toBeNull();
    });
  });
});

describe('the commitment: reveal some fields, prove them, keep the rest secret', () => {
  it('the default disclosure shows name, adult-from and photo, and nothing else', () => {
    const c = make();
    const d = verifyDisclosure(disclose(c));
    expect(d.ok).toBe(true);
    expect(Object.keys(d.fields).map(Number).sort()).toEqual([...DEFAULT_DISCLOSURE].sort());
    expect(d.fields[FIELD.SURNAME]).toBe('PEREZ');
    expect(d.fields[FIELD.ADULT_FROM]).toBe('2003-03-02');
    expect(d.fields[FIELD.DOC_NUMBER]).toBeUndefined(); // not shared
    expect(d.fields[FIELD.BIRTH_DATE]).toBeUndefined();
    expect(Buffer.from(disclose(c)).includes(Buffer.from('30123456'))).toBe(false); // the number is not even in the bytes
    expect(d.photo).toEqual(PHOTO);
  });

  it('any subset of fields proves the SAME root, which is what the holder signed', () => {
    const c = make();
    const a = verifyDisclosure(disclose(c, [FIELD.SURNAME]));
    const b = verifyDisclosure(disclose(c, [FIELD.DOC_NUMBER, FIELD.BIRTH_DATE, FIELD.SEX]));
    expect(toHex(a.root)).toBe(toHex(b.root));
    expect(toHex(a.root)).toBe(toHex(c.root));
    expect(toHex(credentialRoot(c.fields, c.masterSalt))).toBe(toHex(c.root));
  });

  it('a different master salt gives an unrelated root, so a commitment cannot be linked or brute forced', () => {
    expect(toHex(make().root)).not.toBe(toHex(make().root));
  });

  it('rejects any tampering: value, salt, proof, photo, or fields mixed from two credentials', () => {
    const c = make();
    const good = disclose(c);
    expect(verifyDisclosure(good).ok).toBe(true);
    // flip every single byte of the disclosure: nothing may still verify to the same root
    const root = toHex(c.root);
    let survived = 0;
    for (let i = 0; i < good.length; i++) {
      const t = Uint8Array.from(good);
      t[i] ^= 1;
      const v = verifyDisclosure(t);
      if (v.ok && toHex(v.root) === root) survived++;
    }
    expect(survived).toBe(0);
    const other = make({ surname: 'Gomez' });
    const mixed = verifyDisclosure(disclose(other));
    expect(toHex(mixed.root)).not.toBe(root);
    expect(verifyDisclosure(good.slice(0, 40)).ok).toBe(false);
  });

  it('refuses a photo that is not the one whose hash the fields commit to', () => {
    const c = make();
    const swapped = { ...c, photo: utf8('somebody else') };
    expect(verifyDisclosure(disclose(swapped)).ok).toBe(false);
  });

  it('refuses invalid input when building a credential', () => {
    expect(() => make({ documentNumber: 'x' })).toThrow(/invalid identity/);
    expect(() => make({ photo: new Uint8Array(0) })).toThrow(/invalid photo/);
    expect(() => make({ photo: new Uint8Array(30_000) })).toThrow(/invalid photo/);
  });
});

describe('what a phone accepts from its counterpart (a statement the person signed with their own key)', () => {
  const user = newIdentity(random);
  const setup = (over = {}) => {
    const c = make(over.credential);
    const att = attestIdentity(over.signer ?? user, c.root, over.validUntil ?? '2027-12-31');
    return { c, att, bytes: buildBundle(disclose(c), att) };
  };
  const check = (bytes, extra = {}) =>
    verifyIdentityBundle({ bytes, userPub: user.pub, todayDays: TODAY_DAYS, ...extra });

  it('accepts a verified identity and exposes only what was disclosed', () => {
    const r = check(setup().bytes);
    expect(r).toMatchObject({ ok: true, adult: true });
    expect(r.identity).toMatchObject({ fullName: 'JUAN CARLOS PEREZ', adultFrom: '2003-03-02' });
    expect(r.identity.documentNumber).toBeUndefined();
    expect(r.identity.photo).toEqual(PHOTO);
    expect(r.verifiers).toBeUndefined(); // nobody else signs: there are no verifiers to name
  });

  it('is bound to the key: the same bundle presented by another key is worthless', () => {
    const r = verifyIdentityBundle({
      bytes: setup().bytes,
      userPub: newIdentity(random).pub,
      todayDays: TODAY_DAYS,
    });
    expect(r).toEqual({ ok: false, failures: ['BAD_ATTESTATION'] });
  });

  it('a statement signed by somebody else does not count, even if the fields are real', () => {
    const forged = setup({ signer: newIdentity(random) }); // signed by another key, presented as `user`
    expect(check(forged.bytes)).toEqual({ ok: false, failures: ['BAD_ATTESTATION'] });
  });

  it('is bound to the identity: a statement cannot be moved onto a different set of fields', () => {
    const a = setup();
    const impostor = make({ surname: 'Gomez', givenNames: 'Ana Maria' });
    const forged = buildBundle(disclose(impostor), a.att); // somebody else's fields with a real statement
    expect(check(forged)).toEqual({ ok: false, failures: ['BAD_ATTESTATION'] });
  });

  it('refuses an expired statement, and a damaged signature', () => {
    expect(check(setup({ validUntil: '2026-12-01' }).bytes)).toEqual({
      ok: false,
      failures: ['ATTESTATION_EXPIRED'],
    });
    const a = setup();
    a.att.sig[0] ^= 1;
    expect(check(buildBundle(disclose(a.c), a.att))).toEqual({
      ok: false,
      failures: ['BAD_ATTESTATION'],
    });
    expect(attestationHolds(a.att, user.pub, a.c.root, TODAY_DAYS)).toBe(false);
    expect(attestationHolds(null, user.pub, a.c.root, TODAY_DAYS)).toBe(false);
  });

  it('knows who is a minor, without ever learning the birth date', () => {
    const minor = setup({ credential: { birthDate: '2012-06-01' } });
    const r = check(minor.bytes);
    expect(r.ok).toBe(true);
    expect(r.adult).toBe(false);
    expect(r.identity.birthDate).toBeUndefined();
  });

  it('requires the fields the policy needs, and is not fooled by garbage', () => {
    const c = make();
    const att = attestIdentity(user, c.root, '2027-12-31');
    const nameOnly = buildBundle(disclose(c, [FIELD.SURNAME, FIELD.GIVEN_NAMES]), att);
    expect(check(nameOnly)).toEqual({ ok: false, failures: ['MISSING_FIELD'] });
    expect(check(Uint8Array.of(1, 2, 3))).toEqual({ ok: false, failures: ['MALFORMED'] });
    expect(check(new Uint8Array(0))).toEqual({ ok: false, failures: ['MALFORMED'] });
  });
});

describe('the vault: encrypted at rest, on this device only', () => {
  const mem = () => {
    const m = new Map();
    return { m, get: async (k) => m.get(k) ?? null, set: async (k, v) => void m.set(k, v) };
  };
  const att = attestIdentity(newIdentity(random), new Uint8Array(32), '2027-12-31');

  it('stores and restores the credential, and the stored bytes reveal nothing', async () => {
    const keyStore = mem();
    const dataStore = mem();
    const vault = new Vault({ keyStore, dataStore, random });
    const c = make();
    await vault.save(c, att);
    const raw = dataStore.m.get('viajecito.kyc.data.v1');
    expect(raw).not.toContain(Buffer.from('PEREZ').toString('hex'));
    const back = await vault.load();
    expect(back.credential.fields).toEqual(c.fields);
    expect(toHex(back.credential.root)).toBe(toHex(c.root));
    expect(back.attestation.validUntil).toBe(att.validUntil);
  });

  it('returns nothing (never partial data) if the key is gone or the data was altered', async () => {
    const keyStore = mem();
    const dataStore = mem();
    const vault = new Vault({ keyStore, dataStore, random });
    await vault.save(make(), att);
    const original = dataStore.m.get('viajecito.kyc.data.v1');
    dataStore.m.set(
      'viajecito.kyc.data.v1',
      original.slice(0, 40) + (original[40] === 'a' ? 'b' : 'a') + original.slice(41),
    );
    expect(await vault.load()).toBeNull();
    dataStore.m.set('viajecito.kyc.data.v1', original);
    expect(await vault.load()).not.toBeNull();
    keyStore.m.set('viajecito.kyc.key.v1', 'ab'.repeat(32)); // a different key
    expect(await vault.load()).toBeNull();
    await vault.erase();
    expect(await vault.load()).toBeNull();
  });

  it('sealing is authenticated and uses a fresh nonce', () => {
    const key = random(32);
    const a = sealLocal(key, utf8('x'), random);
    const b = sealLocal(key, utf8('x'), random);
    expect(toHex(a)).not.toBe(toHex(b));
    expect(openLocal(key, a)).toEqual(utf8('x'));
    expect(() => openLocal(random(32), a)).toThrow();
    expect(decodeCredential(encodeCredential(make(), att)).attestation.validUntil).toBe(
      att.validUntil,
    );
    expect(daysToIso(TODAY_DAYS)).toBe(TODAY);
  });
});

describe('the CUIL is derived from the card, never typed', () => {
  it('always includes the CUIL a person really has, whatever the document number', () => {
    for (let n = 1_000_000; n < 60_000_000; n += 137_731) {
      for (const sex of ['M', 'F']) {
        const c = cuilCandidates(String(n), sex);
        expect(c).toContain(makeCuil(String(n), sex));
        for (const x of c) expect(parseCuil(x).ok).toBe(true);
        expect(c.length).toBeLessThanOrEqual(4);
      }
    }
  });

  it('puts the usual prefix first, and keeps the document number inside', () => {
    expect(cuilCandidates('30123456', 'F')[0]).toBe(makeCuil('30123456', 'F'));
    expect(cuilCandidates('20111222', 'M')[0]).toBe(makeCuil('20111222', 'M'));
    for (const x of cuilCandidates('30123456', 'M')) expect(x.slice(2, 10)).toBe('30123456');
  });

  it('also tries the prefix of the other sex: a real CUIL can carry it, and the registry decides', () => {
    const man = cuilCandidates('30123456', 'M').map((x) => x.slice(0, 2));
    expect(man.slice(0, 1)).toEqual(['20']); // the usual one first
    expect(man).toContain('27');
    const woman = cuilCandidates('30123456', 'F').map((x) => x.slice(0, 2));
    expect(woman).toContain('20');
  });
});

describe('what is printed on the front against its barcode', () => {
  const card = {
    surname: 'GOMEZ PEREZ',
    givenNames: 'LAURA INES',
    documentNumber: '30123456',
    birthDate: '1990-05-10',
  };
  const read = [
    'REPUBLICA ARGENTINA - MERCOSUR',
    'Apellido / Surname',
    'GOMEZ PEREZ',
    'Nombre / Name',
    'LAURA INES',
    'Fecha de nacimiento / Date of birth',
    '10 MAY / MAY 1990',
    'Documento / Document',
    '30.123.456',
  ];

  it('agrees when the number, the name and the year are what the barcode says', () => {
    expect(printedMatches(card, read)).toMatchObject({
      ok: true,
      number: true,
      names: true,
      year: true,
    });
  });

  it('forgives a recogniser that lost a word or an accent, and is not fooled by another person', () => {
    expect(printedMatches({ ...card, givenNames: 'LAURA INÉS' }, read).ok).toBe(true);
    expect(
      printedMatches(
        card,
        read.filter((l) => l !== 'GOMEZ PEREZ'),
      ).ok,
    ).toBe(true); // a whole line missing, the other still names the person
    expect(
      printedMatches(
        card,
        read.map((l) => l.replace('30.123.456', '12.345.678')),
      ).ok,
    ).toBe(false);
    expect(
      printedMatches(
        card,
        read.map((l) => l.replace('GOMEZ PEREZ', 'LOPEZ DIAZ').replace('LAURA INES', 'MARTA ROSA')),
      ).ok,
    ).toBe(false);
    expect(
      printedMatches(
        card,
        read.map((l) => l.replace('1990', '1999')),
      ).ok,
    ).toBe(false);
    expect(printedMatches(card, []).ok).toBe(false);
  });
});
