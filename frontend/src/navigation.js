// Pure geometry and wording for turn-by-turn display along a `[latitude, longitude]` path.
import { distanceKm } from './geo.js';

const point = ([latitude, longitude]) => ({ latitude, longitude });

/** The path with the distance from the start to each of its points. */
export function measure(geometry) {
  const km = [0];
  for (let i = 1; i < geometry.length; i += 1) {
    km.push(km[i - 1] + distanceKm(point(geometry[i - 1]), point(geometry[i])));
  }
  return { geometry, km, length: km.at(-1) };
}

function bearing([latA, lonA], [latB, lonB]) {
  const east = (lonB - lonA) * Math.cos((latA * Math.PI) / 180);
  return ((Math.atan2(east, latB - latA) * 180) / Math.PI + 360) % 360;
}

/** Position, heading and next vertex at a share (0..1) of the path. */
export function pointAt({ geometry, km, length }, progress) {
  const target = Math.min(1, Math.max(0, progress)) * length;
  let next = 1;
  while (next < geometry.length - 1 && km[next] < target) next += 1;
  const a = geometry[next - 1];
  const b = geometry[next];
  const span = km[next] - km[next - 1];
  const share = span ? Math.min(1, (target - km[next - 1]) / span) : 0;
  return {
    latitude: a[0] + (b[0] - a[0]) * share,
    longitude: a[1] + (b[1] - a[1]) * share,
    heading: bearing(a, b),
    next
  };
}

// The routing API's `turn` values: what to call them and which arrow to show.
const TURNS = {
  arrive: ['Arrive', 'flag'],
  left: ['Turn Left', 'corner-up-left'],
  right: ['Turn Right', 'corner-up-right'],
  slight_left: ['Keep Left', 'corner-up-left'],
  slight_right: ['Keep Right', 'corner-up-right'],
  uturn: ['Make a U-turn', 'undo-2'],
  roundabout: ['Roundabout', 'rotate-cw'],
  straight: ['Continue', 'arrow-up']
};

/** The next instruction after `travelledKm` along the route's own distances. */
export function nextManeuver(steps, travelledKm, totalKm) {
  const step = steps.find((s) => s.atKm > travelledKm + 0.005);
  const [title, icon] = TURNS[step?.turn ?? 'arrive'] ?? TURNS.straight;
  const km = Math.max(0, (step ? step.atKm : totalKm) - travelledKm);
  return { title, icon, street: step?.street ?? null, km };
}

export const formatMeters = (km) =>
  km < 1 ? `${Math.max(0, Math.round((km * 1000) / 10) * 10)} m` : `${km.toFixed(1)} km`;

/** The nearest point of the path to a position: share travelled, distance off the path, next vertex. */
export function snap({ geometry, km, length }, { latitude, longitude }) {
  const shrink = Math.cos((latitude * Math.PI) / 180);
  let best = { offKm: Infinity, progress: 0, next: 1 };
  for (let i = 1; i < geometry.length; i += 1) {
    const [aLat, aLon] = geometry[i - 1];
    const [bLat, bLon] = geometry[i];
    const dx = (bLon - aLon) * shrink;
    const dy = bLat - aLat;
    const span = dx * dx + dy * dy;
    const t = span
      ? Math.min(1, Math.max(0, ((longitude - aLon) * shrink * dx + (latitude - aLat) * dy) / span))
      : 0;
    const offKm = distanceKm(
      { latitude, longitude },
      { latitude: aLat + (bLat - aLat) * t, longitude: aLon + (bLon - aLon) * t }
    );
    if (offKm < best.offKm) {
      const along = km[i - 1] + (km[i] - km[i - 1]) * t;
      best = { offKm, progress: length ? along / length : 0, next: i };
    }
  }
  return best;
}
