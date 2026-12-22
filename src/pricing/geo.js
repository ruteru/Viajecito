export const haversineKm = (a, b) => {
  const R = 6371;
  const rad = (x) => (x * Math.PI) / 180;
  const dLat = rad(b.lat - a.lat);
  const dLng = rad(b.lng - a.lng);
  const h =
    Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
};
/** A coarse region (about 28 km square) for the market: wide enough that many trips share it, narrow enough to be local. */
export const regionOf = ({ lat, lng }) => `${Math.round(lat * 4)},${Math.round(lng * 4)}`;
