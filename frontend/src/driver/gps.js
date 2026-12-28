// The device's position, and what it is good enough for.
import { distanceKm } from '../utils/geo.js';

export const MAX_ACCURACY_M = 100; // worse fixes are shown but neither recorded nor navigated by
export const STALE_MS = 30_000;
const POST_MIN_MS = 10_000;
const POST_IDLE_MS = 30_000;
const MOVED_KM = 0.015;

export const usable = (fix) => Boolean(fix) && fix.accuracy <= MAX_ACCURACY_M;
export const isStale = (fix, now = Date.now()) => Boolean(fix) && now - fix.at > STALE_MS;

/** Record at most every 10 s while moving, and every 30 s while standing. */
export function shouldRecord(fix, last, now = Date.now()) {
  if (!usable(fix)) return false;
  if (!last) return true;
  const age = now - last.at;
  return age >= POST_IDLE_MS || (age >= POST_MIN_MS && distanceKm(last, fix) >= MOVED_KM);
}

const finite = (value) => (Number.isFinite(value) ? value : null);

/** Why tracking cannot start on this page, or null. */
export function unavailableReason() {
  if (!window.isSecureContext) return 'GPS needs an https address (or localhost).';
  if (!navigator.geolocation) return 'This device has no GPS or location service.';
  return null;
}

/** Calls back with each position until the returned function is called. */
export function watchPosition(onFix, onError) {
  const id = navigator.geolocation.watchPosition(
    ({ coords }) =>
      onFix({
        latitude: coords.latitude,
        longitude: coords.longitude,
        accuracy: coords.accuracy,
        speed: finite(coords.speed),
        heading: finite(coords.heading),
        at: Date.now()
      }),
    (error) =>
      onError({
        denied: error.code === error.PERMISSION_DENIED,
        message:
          error.code === error.PERMISSION_DENIED
            ? 'Location permission was refused. Allow it for this site and press Start GPS again.'
            : 'GPS position is not available right now.'
      }),
    { enableHighAccuracy: true, maximumAge: 2000, timeout: 20_000 }
  );
  return () => navigator.geolocation.clearWatch(id);
}
