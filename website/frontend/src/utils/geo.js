const EARTH_KM = 6371;
const radians = (degrees) => (degrees * Math.PI) / 180;

export function distanceKm(from, to) {
  const lat = radians(to.latitude - from.latitude);
  const lon = radians(to.longitude - from.longitude);
  const a =
    Math.sin(lat / 2) ** 2 +
    Math.cos(radians(from.latitude)) * Math.cos(radians(to.latitude)) * Math.sin(lon / 2) ** 2;
  return 2 * EARTH_KM * Math.asin(Math.sqrt(a));
}

export const interpolate = (from, to, fraction) => ({
  latitude: from.latitude + (to.latitude - from.latitude) * fraction,
  longitude: from.longitude + (to.longitude - from.longitude) * fraction
});

/**
 * Position of `point` relative to the straight line start→end: `forward` and `right` are
 * fractions of that line's length.
 */
export function relativeTo(start, end, point) {
  const shrink = Math.cos(radians(start.latitude));
  const flat = (p) => [(p.longitude - start.longitude) * shrink, p.latitude - start.latitude];
  const [ex, ey] = flat(end);
  const [px, py] = flat(point);
  const length = ex * ex + ey * ey;
  if (!length) return { forward: 0, right: 0 };
  return { forward: (px * ex + py * ey) / length, right: (px * ey - py * ex) / length };
}
