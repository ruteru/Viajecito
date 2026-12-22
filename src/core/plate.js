const OLD_FORMAT = /^[A-Z]{3}\d{3}$/; // ABC123
const MERCOSUR_FORMAT = /^[A-Z]{2}\d{3}[A-Z]{2}$/; // AB123CD
// Motorbikes: old 123ABC, Mercosur A123BCD
const MOTO_OLD_FORMAT = /^\d{3}[A-Z]{3}$/;
const MOTO_MERCOSUR_FORMAT = /^[A-Z]\d{3}[A-Z]{3}$/;
export function normalizePlate(raw) {
  return raw.toUpperCase().replace(/[\s-]/g, '');
}
/** @param {number} [vehicleType] 1 car, 2 motorbike; without it any Argentine format is accepted */
export function isValidArgentinePlate(raw, vehicleType) {
  const p = normalizePlate(raw);
  const car = OLD_FORMAT.test(p) || MERCOSUR_FORMAT.test(p);
  const moto = MOTO_OLD_FORMAT.test(p) || MOTO_MERCOSUR_FORMAT.test(p);
  if (vehicleType === 1) return car;
  if (vehicleType === 2) return moto;
  return car || moto;
}
export function platesMatch(a, b) {
  return normalizePlate(a) === normalizePlate(b);
}
