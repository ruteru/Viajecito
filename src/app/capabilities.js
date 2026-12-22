/**
 * Who can do what, in one place. The UI asks this instead of guessing, and the tests pin it down.
 * One person can be both a passenger and a driver; what changes is which profile they are using.
 */

export const SECTIONS = {
  rider: ['identity', 'paymentMethods', 'contacts', 'security', 'network'],
  driver: ['identity', 'vehicle', 'payouts', 'security', 'network'],
};

/**
 * @param {{settings:object, riderVerified:boolean, driverVerified:boolean}} o
 */
export function capabilities({ settings, riderVerified, driverVerified }) {
  const canRide = riderVerified;
  // Becoming a driver REQUIRES being a verified passenger first, then the driver verification on top.
  const canDrive = riderVerified && driverVerified && settings.driverEnabled;
  const mode = settings.mode === 'driver' && canDrive ? 'driver' : 'rider';
  return {
    canRide,
    canDrive,
    canBecomeDriver: riderVerified && !canDrive,
    /** Only a verified driver, acting as a driver, can be paid. A passenger cannot. */
    canCollect: canDrive && mode === 'driver',
    modes: canDrive ? ['rider', 'driver'] : ['rider'],
    mode,
    sections: SECTIONS[mode],
  };
}

export const canOpenSection = (caps, section) => caps.sections.includes(section);
