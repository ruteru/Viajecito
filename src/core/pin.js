/**
 * Ride PIN: the rider shows a 4-digit code that the driver must read back
 * (or enter) before the trip starts. It stops someone from getting into a car
 * that is not theirs, and stops a driver from picking up the wrong person.
 *
 * `random` must be a cryptographically secure source returning bytes
 * (on device: expo-crypto `getRandomBytes`).
 */
export function generatePin(randomBytes) {
  // Rejection sampling: 60000 is the largest multiple of 10000 <= 65536, so no modulo bias.
  for (;;) {
    const b = randomBytes(2);
    const n = (b[0] << 8) | b[1]; // 0..65535
    if (n < 60000) return String(n % 10000).padStart(4, '0');
  }
}
/** Constant-time comparison so timing can't leak digits. */
export function pinsMatch(expected, given) {
  if (expected.length !== given.length) return false;
  let diff = 0;
  for (let i = 0; i < expected.length; i++) {
    diff |= expected.charCodeAt(i) ^ given.charCodeAt(i);
  }
  return diff === 0;
}
