// The device's position, and what it is good enough for.
export const MAX_ACCURACY_M = 100; // worse fixes are shown but neither sent nor navigated by
export const MAX_INITIAL_ACCURACY_M = 1000; // coarse indoor/Wi-Fi fixes can still start an initial route
export const STALE_MS = 30_000;
const MOVING_EVERY_MS = 3500; // the server measures road speed between positions at least 3 s apart
const STANDING_EVERY_MS = 10_000;
const STANDING_MPS = 0.5;

export const validCoordinates = (fix) =>
  Boolean(fix) &&
  Number.isFinite(fix.latitude) &&
  Number.isFinite(fix.longitude) &&
  Math.abs(fix.latitude) <= 90 &&
  Math.abs(fix.longitude) <= 180;

export const usable = (fix) => Boolean(fix) && fix.accuracy <= MAX_ACCURACY_M;
export const initialUsable = (fix) => validCoordinates(fix) && fix.accuracy <= MAX_INITIAL_ACCURACY_M;
export const isStale = (fix, now = Date.now()) => Boolean(fix) && now - fix.at > STALE_MS;

/**
 * Whether to send `fix`; `last` is `{at, sentAt}` of the previous one. A fix is repeated only when it
 * says the vehicle is standing: repeating one without a speed would look like a traffic jam.
 */
export function shouldSend(fix, last, now = Date.now()) {
  if (!usable(fix) || isStale(fix, now)) return false;
  if (!last) return true;
  const since = now - last.sentAt;
  if (fix.at > last.at) return since >= MOVING_EVERY_MS;
  return fix.speed !== null && fix.speed < STANDING_MPS && since >= STANDING_EVERY_MS;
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
  let gotHighAccuracy = false;
  const toFix = (coords) => ({
    latitude: coords.latitude,
    longitude: coords.longitude,
    accuracy: Number.isFinite(coords.accuracy) ? coords.accuracy : MAX_INITIAL_ACCURACY_M,
    speed: finite(coords.speed),
    heading: finite(coords.heading),
    at: Date.now()
  });
  const mapError = (error) => {
    const denied = error.code === error.PERMISSION_DENIED;
    const timeout = error.code === error.TIMEOUT;
    return {
      kind: denied ? 'denied' : timeout ? 'timeout' : 'unavailable',
      denied,
      message: denied
        ? 'Location permission was refused. Enable Location in your browser site settings (HTTPS required) and press Start GPS.'
        : timeout
          ? 'GPS request timed out. Move near a window or outdoors and try again.'
          : 'GPS position is unavailable right now.'
    };
  };

  // Fast initial network/cached fix so indoor or desktop devices do not stall waiting for satellite lock.
  navigator.geolocation.getCurrentPosition(
    ({ coords }) => {
      if (!gotHighAccuracy) onFix(toFix(coords));
    },
    () => {},
    { enableHighAccuracy: false, maximumAge: 10_000, timeout: 8_000 }
  );

  const id = navigator.geolocation.watchPosition(
    ({ coords }) => {
      if (coords.accuracy <= MAX_ACCURACY_M) gotHighAccuracy = true;
      onFix(toFix(coords));
    },
    (error) => onError(mapError(error)),
    { enableHighAccuracy: true, maximumAge: 2000, timeout: 20_000 }
  );
  return () => navigator.geolocation.clearWatch(id);
}
