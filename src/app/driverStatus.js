/**
 * Is the driver still allowed to drive? The checks are done once, but the papers declared run out: the licence, the VTV and the
 * insurance each have a date, and so do the checks themselves (they are repeated every year). A rider's phone refuses a car with an expired document at
 * pickup (LICENSE_EXPIRED, VTV_EXPIRED, INSURANCE_EXPIRED); this makes the driver's own phone refuse first, say which one, and warn before.
 */
import { isoToDays } from '../p2p/codec';

export const DOCS = ['licenseExpires', 'vtvExpires', 'insuranceExpires'];
export const WARN_DAYS = 30;

/**
 * @param {{creds:object, validUntil:number}|null} driver
 * @param {string} todayIso
 * @returns {null | {ready:boolean, checksValid:boolean, checksDaysLeft:number|null, docs:{key:string, expires:string, daysLeft:number|null, state:'OK'|'SOON'|'EXPIRED'}[], expired:string[], soon:string[]}}
 *   `ready`: the checks hold and no document has expired. A document is valid through its expiry date.
 */
export function driverStatus(driver, todayIso, warnDays = WARN_DAYS) {
  if (!driver) return null;
  const today = isoToDays(todayIso);
  const docs = DOCS.map((key) => {
    const expires = driver.creds[key];
    let daysLeft = null;
    try {
      daysLeft = isoToDays(expires) - today;
    } catch {
      /* an unreadable date counts as expired */
    }
    const state =
      daysLeft === null || daysLeft < 0 ? 'EXPIRED' : daysLeft <= warnDays ? 'SOON' : 'OK';
    return { key, expires, daysLeft, state };
  });
  const checksValid = driver.validUntil >= today;
  const expired = docs.filter((d) => d.state === 'EXPIRED').map((d) => d.key);
  return {
    ready: checksValid && expired.length === 0,
    checksValid,
    checksDaysLeft: driver.validUntil - today,
    docs,
    expired,
    soon: docs.filter((d) => d.state === 'SOON').map((d) => d.key),
  };
}
