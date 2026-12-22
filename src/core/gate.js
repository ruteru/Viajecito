import { isValidArgentinePlate, platesMatch } from './plate';
import { pinsMatch } from './pin';
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

/**
 * A document is valid through its expiry date. Anything that is not a well-formed
 * ISO date counts as expired: this must fail closed (`undefined < '2026-..'` is false in JS!).
 * @param {unknown} isoDate
 * @param {string} today
 */
function isExpired(isoDate, today) {
  if (typeof isoDate !== 'string' || !ISO_DATE.test(isoDate)) return true;
  return isoDate < today; // ISO yyyy-mm-dd compares lexicographically
}
/**
 * The ride may only start when EVERY check passes (SAF-001..SAF-006).
 * Fails closed: any missing or unparseable input is a failure, never a pass.
 */
/**
 * @param {import('./types').GateInput} input
 * @returns {import('./types').GateResult}
 */
export function evaluateRideStart(input) {
  try {
    return evaluate(input);
  } catch {
    // Malformed input (missing fields, wrong types) must never let a ride start.
    return { ok: false, failures: ['INVALID_INPUT'] };
  }
}

function evaluate(input) {
  if (!ISO_DATE.test(input.today)) return { ok: false, failures: ['INVALID_INPUT'] };
  const { credentials: c } = input;
  const failures = [];
  if (input.trustedContacts.length === 0) failures.push('NO_TRUSTED_CONTACT');
  // Identity: the driver's identity must be verified, adult, and the same person as the vehicle credentials. Fails closed.
  const id = input.identity;
  if (!id || id.counterpartVerified !== true) failures.push('IDENTITY_NOT_VERIFIED');
  else {
    if (id.counterpartAdult !== true) failures.push('COUNTERPART_NOT_ADULT');
    if (id.nameMatchesCredentials !== true) failures.push('DRIVER_NAME_MISMATCH');
  }
  // Money: the fare must be agreed by both before the trip starts, and prepaid fares must be confirmed by the driver.
  const f = input.fare;
  if (!f || f.agreed !== true) failures.push('FARE_NOT_AGREED');
  else if (f.prepaid && f.prepaidConfirmed !== true) failures.push('PREPAYMENT_NOT_CONFIRMED');
  // a car needs the professional class D, a motorbike class A
  const moto = c.vehicleType === 2;
  if (!(moto ? /^A/i : /^D/i).test(c.licenseClass.trim()))
    failures.push('LICENSE_NOT_PROFESSIONAL');
  if (isExpired(c.licenseExpires, input.today)) failures.push('LICENSE_EXPIRED');
  if (isExpired(c.vtvExpires, input.today)) failures.push('VTV_EXPIRED');
  if (isExpired(c.insuranceExpires, input.today)) failures.push('INSURANCE_EXPIRED');
  if (!isValidArgentinePlate(c.plate, moto ? 2 : 1)) failures.push('PLATE_INVALID');
  if (!platesMatch(c.plate, input.observedPlate)) failures.push('PLATE_MISMATCH');
  if (!pinsMatch(input.expectedPin, input.givenPin)) failures.push('PIN_MISMATCH');
  return failures.length === 0 ? { ok: true } : { ok: false, failures };
}
