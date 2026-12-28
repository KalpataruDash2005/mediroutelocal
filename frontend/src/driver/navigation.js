// Pure geometry and wording for turn-by-turn display along a `[latitude, longitude]` path.
import { distanceKm } from '../utils/geo.js';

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

function wording({ type, modifier }) {
  if (type === 'arrive') return ['Arrive', 'flag'];
  if (type === 'roundabout' || type === 'rotary') return ['Roundabout', 'rotate-cw'];
  if (modifier === 'uturn') return ['Make a U-turn', 'undo-2'];
  const side = ['left', 'right'].find((s) => modifier?.includes(s));
  if (!side) return ['Continue', 'arrow-up'];
  const verb = modifier.startsWith('slight') || type === 'fork' ? 'Keep' : 'Turn';
  return [`${verb} ${side === 'left' ? 'Left' : 'Right'}`, `corner-up-${side}`];
}

/**
 * The next instruction after `travelledKm` along the route's own distances. Without steps
 * (straight line) it only points at the destination.
 */
export function nextManeuver(steps, travelledKm, totalKm) {
  const step = steps.find((s) => s.type !== 'depart' && s.atKm > travelledKm + 0.005);
  if (!step) {
    return {
      title: 'Head to hospital',
      icon: 'arrow-up',
      street: null,
      km: Math.max(0, totalKm - travelledKm)
    };
  }
  const [title, icon] = wording(step);
  return { title, icon, street: step.street, km: step.atKm - travelledKm };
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
