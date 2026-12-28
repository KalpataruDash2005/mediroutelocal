// Pure figures for the driver screen: how far, how long, how fast. All of it is simulated.
import { distanceKm } from '../utils/geo.js';

const DEMO_SPEED_KMH = 40;
const ROAD_FACTOR = 1.3;

/**
 * Distance and ETA for the whole simulated route, taken from the destination decision and
 * reduced when the unit is already closer to the hospital than the pickup point was.
 */
export function routeTotals(decision, from, to, pickup) {
  const left = distanceKm(from, to);
  const whole = distanceKm(pickup, to);
  const factor = whole > 0 ? Math.min(1, left / whole) : 1;
  const km =
    typeof decision?.distanceKm === 'number' ? decision.distanceKm * factor : left * ROAD_FACTOR;
  const minutes = typeof decision?.etaMinutes === 'number' ? decision.etaMinutes * factor : null;
  const speed = minutes > 0 ? (km / minutes) * 60 : DEMO_SPEED_KMH;
  return { km, minutes, speed };
}

export const formatMeters = (km) =>
  km < 1 ? `${Math.max(0, Math.round((km * 1000) / 10) * 10)} m` : `${km.toFixed(1)} km`;
