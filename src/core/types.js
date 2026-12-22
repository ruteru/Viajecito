/**
 * Shared shapes, documented with JSDoc (the project is plain JavaScript, no TypeScript).
 * Import in other files with: `@typedef {import('./types').LatLng} LatLng`
 */

/**
 * @typedef {Object} LatLng
 * @property {number} lat
 * @property {number} lng
 */

/**
 * @typedef {Object} TrustedContact
 * @property {string} name
 * @property {string} phone International format, e.g. +5491155550000
 */

/**
 * Credentials a driver publishes, signed by the driver's own key. The app cannot tell whether a licence, a VTV or a policy is genuine: the
 * rider sees them and the car at pickup, and a wrong person, car or plate is reported (docs/REPUTATION.md). Dates are ISO yyyy-mm-dd.
 *
 * @typedef {Object} DriverCredentials
 * @property {string} driverId
 * @property {string} fullName
 * @property {string} plate Argentine plate, old (ABC123) or Mercosur (AB123CD).
 * @property {string} licenseClass Professional class (clase D) is required to carry passengers for hire in a car, class A on a motorbike.
 * @property {number} [vehicleType] 1 car (default), 2 motorbike
 * @property {string} [make] @property {string} [model]
 * @property {string} licenseExpires
 * @property {string} vtvExpires VTV: Verificación Técnica Vehicular.
 * @property {string} insuranceExpires
 */

/**
 * @typedef {'INVALID_INPUT'
 *   | 'NO_TRUSTED_CONTACT'
 *   | 'FARE_NOT_AGREED'
 *   | 'IDENTITY_NOT_VERIFIED'
 *   | 'COUNTERPART_NOT_ADULT'
 *   | 'DRIVER_NAME_MISMATCH'
 *   | 'PREPAYMENT_NOT_CONFIRMED'
 *   | 'LICENSE_NOT_PROFESSIONAL'
 *   | 'LICENSE_EXPIRED'
 *   | 'VTV_EXPIRED'
 *   | 'INSURANCE_EXPIRED'
 *   | 'PLATE_INVALID'
 *   | 'PLATE_MISMATCH'
 *   | 'PIN_MISMATCH'} GateFailure
 */

/**
 * @typedef {{ ok: true } | { ok: false, failures: GateFailure[] }} GateResult
 */

/**
 * @typedef {Object} GateInput
 * @property {string} today ISO yyyy-mm-dd
 * @property {DriverCredentials} credentials
 * @property {{counterpartVerified:boolean, counterpartAdult:boolean, nameMatchesCredentials:boolean}} identity Missing means not verified.
 * @property {{agreed:boolean, prepaid:boolean, prepaidConfirmed:boolean}} fare Missing or not agreed blocks the ride.
 * @property {TrustedContact[]} trustedContacts
 * @property {string} observedPlate Plate the rider reads off the actual car at pickup.
 * @property {string} expectedPin
 * @property {string} givenPin
 */

/**
 * @typedef {Object} TripSample
 * @property {number} at Epoch ms
 * @property {LatLng} position
 */

/**
 * @typedef {{ kind: 'ROUTE_DEVIATION', meters: number }
 *   | { kind: 'STOPPED_TOO_LONG', seconds: number }
 *   | { kind: 'NO_LOCATION_UPDATES', seconds: number }
 *   | { kind: 'CHECK_IN_MISSED' }} TripAlert
 */

/**
 * @typedef {Object} RideRequest
 * @property {string} id
 * @property {string} riderKey
 * @property {LatLng} pickup
 * @property {LatLng} dropoff
 * @property {number} createdAt
 */

/**
 * @typedef {Object} RideOffer
 * @property {string} requestId
 * @property {DriverCredentials} credentials
 * @property {string} driverKey
 */

export {};
