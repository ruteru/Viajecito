/**
 * Loads everything the UI needs to know about WHO this person is on this phone: settings, the verified passenger identity, the driver
 * verification, and what they are therefore allowed to do. Pure data in, plain objects out (no React), so it is tested without a screen.
 */
import { daysToIso, isoToDays } from '../p2p/codec';
import { FIELD, attestationHolds, parseCuil } from '../identity';
import { decodeDriverProfile } from './kycFlow';
import { capabilities } from './capabilities';
import { driverStatus } from './driverStatus';

export const todayIso = (nowSec) => new Date(nowSec * 1000).toISOString().slice(0, 10);

/** A short, human summary of a credential. Never includes the document number or birth date. */
export function identityView(kyc, userPub, nowSec) {
  if (!kyc) return null;
  const today = isoToDays(todayIso(nowSec));
  const valid = attestationHolds(kyc.attestation, userPub, kyc.credential.root, today);
  const f = kyc.credential.fields;
  return {
    fullName: `${f[FIELD.GIVEN_NAMES]} ${f[FIELD.SURNAME]}`.trim(),
    photo: kyc.credential.photo,
    verified: valid,
    validUntilIso: valid ? daysToIso(kyc.attestation.validUntil) : null,
    daysLeft: valid ? kyc.attestation.validUntil - today : null,
  };
}

/** @returns {Promise<object>} everything the shell needs, recomputed from storage */
export async function loadProfile(core, nowSec) {
  const settings = await core.storage.settings();
  let kyc = await core.vault.load();
  // A credential made before the CUIL checks existed has no valid CUIL: it is not verified under the current rules and is not reused.
  if (kyc && !parseCuil(kyc.credential.fields[FIELD.CUIL]).ok) kyc = null;
  const identity = identityView(kyc, core.identity.pub, nowSec);
  const riderVerified = !!identity?.verified;

  let driver = null;
  const raw = await core.driverStore.load();
  if (raw) {
    try {
      driver = decodeDriverProfile(raw);
    } catch {
      driver = null; // damaged: treat as not verified instead of crashing
    }
  }
  const today = isoToDays(todayIso(nowSec));
  const status = driverStatus(driver, todayIso(nowSec)); // null when there is no driver profile
  // verified AND still in date: an expired VTV, licence or insurance takes the driver profile away until it is renewed
  const driverVerified = !!status?.ready;
  const caps = capabilities({ settings, riderVerified, driverVerified });
  return {
    settings,
    kyc,
    identity,
    riderVerified,
    driver,
    driverVerified,
    driverStatus: status,
    caps,
  };
}
