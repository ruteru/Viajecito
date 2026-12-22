/**
 * The holder's own signed statement: "the checks of this app passed for the person who controls THIS key, and the identity committed in
 * THIS root is theirs". Nobody else signs. It carries no personal data (a root, an expiry and a signature by the key itself), so it can be
 * shown to anyone.
 *
 * What makes it worth anything is not who signs but what ran before: the official build (admitted by the signed release registry and,
 * in production, proved by the phone's hardware attestation) ran the automatic checks (CUIL, BCRA, DNI card, live face) on a real phone.
 * What those checks cannot prove is corrected by the people themselves: a wrong person, car or plate is reported, and the next person
 * who takes a trip with that account is told and looks (docs/REPUTATION.md).
 */
import { Reader, Writer, concat, utf8 } from '../p2p/bytes';
import { sign, verify } from '../p2p/crypto';
import { isoToDays } from '../p2p/codec';

const DOMAIN = utf8('viajecito/idatt/v2');
const message = (userPub, root, validUntil) =>
  concat(DOMAIN, userPub, root, new Writer().u16(validUntil).finish());

/** One year, in days: how long the checks hold before the app asks for them again. */
export const IDENTITY_VALID_DAYS = 365;

/** @returns {{validUntil:number, sig:Uint8Array}} signed by the holder's own key */
export function attestIdentity(userKey, root, validUntilIso) {
  const validUntil = isoToDays(validUntilIso);
  return { validUntil, sig: sign(userKey, message(userKey.pub, root, validUntil)) };
}

/** Valid signature by THIS key, for THIS root, and not expired. */
export const attestationHolds = (a, userPub, root, todayDays) =>
  !!a && a.validUntil >= todayDays && verify(userPub, message(userPub, root, a.validUntil), a.sig);

// ---- what a phone sends its counterpart: disclosure + the signed statement ----------------------------------------------------

export function buildBundle(disclosureBytes, attestation) {
  return new Writer()
    .u8(2)
    .blob(disclosureBytes)
    .u16(attestation.validUntil)
    .raw(attestation.sig)
    .finish();
}

export function parseBundle(bytes) {
  try {
    const r = new Reader(bytes);
    if (r.u8() !== 2) return null;
    const disclosure = r.blob(40_000);
    const attestation = { validUntil: r.u16(), sig: r.raw(64) };
    r.end();
    return { disclosure, attestation };
  } catch {
    return null;
  }
}
