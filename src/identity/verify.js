/**
 * What a phone checks when its counterpart presents an identity: every failure is a failure, nothing is assumed.
 */
import { toHex } from '../p2p/bytes';
import { daysToIso } from '../p2p/codec';
import { FIELD } from './fields';
import { verifyDisclosure } from './commit';
import { attestationHolds, parseBundle } from './attestation';

/**
 * @typedef {Object} KycPolicy
 * @property {number[]} [requiredFields]  fields the counterpart must reveal
 */
export const REQUIRED_FIELDS = [
  FIELD.SURNAME,
  FIELD.GIVEN_NAMES,
  FIELD.ADULT_FROM,
  FIELD.PHOTO_HASH,
];

/**
 * @param {Object} o
 * @param {Uint8Array} o.bytes  the bundle received
 * @param {Uint8Array} o.userPub  the long-term key the counterpart signs this trip with (the identity must be bound to IT)
 * @param {KycPolicy} [o.policy]
 * @param {number} o.todayDays
 */
export function verifyIdentityBundle({ bytes, userPub, policy = {}, todayDays }) {
  const fail = (...failures) => ({ ok: false, failures });
  try {
    const bundle = parseBundle(bytes);
    if (!bundle) return fail('MALFORMED');
    const d = verifyDisclosure(bundle.disclosure);
    if (!d.ok) return fail('BAD_DISCLOSURE');
    const required = policy.requiredFields ?? REQUIRED_FIELDS;
    if (required.some((i) => d.fields[i] === undefined)) return fail('MISSING_FIELD');
    if (required.includes(FIELD.PHOTO_HASH) && !d.photo) return fail('MISSING_PHOTO');

    // the statement must be by the key this trip is signed with, for this very identity
    if (!attestationHolds(bundle.attestation, userPub, d.root, 0)) return fail('BAD_ATTESTATION');
    if (!attestationHolds(bundle.attestation, userPub, d.root, todayDays))
      return fail('ATTESTATION_EXPIRED');

    const f = d.fields;
    const adultFrom = f[FIELD.ADULT_FROM];
    const adult = adultFrom !== undefined && adultFrom <= daysToIso(todayDays);
    return {
      ok: true,
      failures: [],
      adult,
      root: toHex(d.root),
      identity: {
        surname: f[FIELD.SURNAME],
        givenNames: f[FIELD.GIVEN_NAMES],
        fullName: `${f[FIELD.GIVEN_NAMES]} ${f[FIELD.SURNAME]}`,
        adultFrom,
        cuil: f[FIELD.CUIL],
        documentNumber: f[FIELD.DOC_NUMBER],
        birthDate: f[FIELD.BIRTH_DATE],
        sex: f[FIELD.SEX],
        photo: d.photo,
      },
    };
  } catch {
    return fail('MALFORMED');
  }
}
