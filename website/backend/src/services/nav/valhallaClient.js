import { env } from '../../config/env.js';
import { AppError } from '../../utils/errors.js';
import { logger } from '../../utils/logger.js';
import { decodePolyline } from './geo.js';

const TIMEOUT_MS = 15000;
const OSRM_BASE = 'https://router.project-osrm.org/route/v1/driving';
// Valhalla's codes for "no road near a point", "no path between them", and "exclude polygon/location conflict".
const NO_ROUTE_CODES = new Set([167, 170, 171, 442]);
// Valhalla maneuver types that a driver sees as something other than "carry on".
const TURNS = {
  4: 'arrive', 5: 'arrive', 6: 'arrive',
  9: 'slight_right', 10: 'right', 11: 'right', 14: 'left', 15: 'left', 16: 'slight_left',
  12: 'uturn', 13: 'uturn', 18: 'slight_right', 19: 'slight_left', 20: 'slight_right', 21: 'slight_left',
  23: 'slight_right', 24: 'slight_left', 26: 'roundabout', 27: 'roundabout',
};
const at = ({ latitude, longitude }) => ({ lat: latitude, lon: longitude });

// Small ~30m square polygon around an obstacle so Valhalla avoids the road in both directions.
const avoidPolygon = ({ latitude, longitude }, d = 0.00028) => [
  [longitude - d, latitude - d],
  [longitude + d, latitude - d],
  [longitude + d, latitude + d],
  [longitude - d, latitude + d],
  [longitude - d, latitude - d],
];

async function call(action, body) {
  let response;
  try {
    response = await fetch(`${env.VALHALLA_URL.replace(/\/$/, '')}/${action}`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'User-Agent': 'MediRoute/1.0',
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch (error) {
    logger.warn('routing server unreachable', { error: error.message });
    throw new AppError('ROUTING_UNAVAILABLE', 'The routing server is not available.');
  }
  const payload = await response.json().catch(() => null);
  if (response.ok && payload) return payload;
  if (NO_ROUTE_CODES.has(payload?.error_code)) {
    throw new AppError('NO_ROUTE', 'No road route was found between these points for this vehicle.');
  }
  logger.warn('routing server error', { status: response.status, code: payload?.error_code });
  throw new AppError('ROUTING_UNAVAILABLE', 'The routing server could not answer.');
}

function parseTrip(trip) {
  const { legs, summary } = trip;
  const geometry = [];
  const steps = [];
  let offset = 0;
  for (const leg of legs) {
    const shape = decodePolyline(leg.shape);
    for (const maneuver of leg.maneuvers) {
      steps.push({
        turn: TURNS[maneuver.type] ?? 'straight',
        instruction: maneuver.instruction,
        street: maneuver.street_names?.[0] ?? null,
        atKm: Math.round(offset * 1000) / 1000,
      });
      offset += maneuver.length;
    }
    geometry.push(...shape);
  }
  return {
    distanceKm: Math.round(summary.length * 1000) / 1000,
    durationSeconds: Math.round(summary.time),
    geometry,
    steps,
  };
}

/**
 * Best route through `points` under current live speeds. `via` points are passed through, which is how
 * the time of a route already being driven is measured. `avoid` lists blocked places.
 */
async function osrmFallback(points, { alternatives = true } = {}) {
  const coords = points.map((p) => `${p.longitude},${p.latitude}`).join(';');
  const url = `${OSRM_BASE}/${coords}?overview=full&geometries=polyline6&steps=true&alternatives=${alternatives ? '3' : 'false'}`;
  const response = await fetch(url, {
    headers: { 'User-Agent': 'MediRoute/1.0' },
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  const payload = await response.json().catch(() => null);
  if (!response.ok || payload?.code !== 'Ok' || !Array.isArray(payload?.routes) || !payload.routes.length) {
    throw new AppError('ROUTING_UNAVAILABLE', 'The routing server is not available.');
  }
  return payload.routes.map((r) => {
    const steps = [];
    let offset = 0;
    for (const leg of r.legs ?? []) {
      for (const s of leg.steps ?? []) {
        const mod = s.maneuver?.modifier ? `${s.maneuver.type} ${s.maneuver.modifier}` : (s.maneuver?.type || 'straight');
        steps.push({
          turn: s.maneuver?.type === 'arrive' ? 'arrive' : mod,
          instruction: `${mod}${s.name ? ` onto ${s.name}` : ''}`.trim(),
          street: s.name || null,
          atKm: Math.round(offset * 1000) / 1000,
        });
        offset += (s.distance ?? 0) / 1000;
      }
    }
    return {
      distanceKm: Math.round(((r.distance ?? 0) / 1000) * 1000) / 1000,
      durationSeconds: Math.round(r.duration ?? 0),
      geometry: decodePolyline(r.geometry ?? ''),
      steps,
    };
  });
}

export async function route(points, costing, { via = [], avoid = [] } = {}) {
  const [from, to] = points;
  const avoidSlice = avoid.slice(0, 50);
  try {
    const payload = await call('route', {
      locations: [at(from), ...via.map((p) => ({ ...at(p), type: 'through' })), at(to)],
      ...costing,
      date_time: { type: 0 }, // "now": the setting that makes live speeds apply
      ...(avoidSlice.length && {
        exclude_locations: avoidSlice.map(at),
        exclude_polygons: avoidSlice.map(avoidPolygon),
      }),
    });
    return parseTrip(payload.trip);
  } catch (error) {
    if (error.code === 'NO_ROUTE') throw error;
    logger.warn('Valhalla route failed, falling back to OSRM', { error: error.message });
    const list = await osrmFallback([from, ...via, to], { alternatives: false });
    return list[0];
  }
}

/**
 * Returns the live-speed main route plus up to `alternates` real road alternatives from Valhalla.
 * Valhalla omits `alternates` when `date_time` is present, so we fetch alternates in parallel.
 */
export async function routeCandidates(points, costing, { avoid = [], alternates = 3 } = {}) {
  const [from, to] = points;
  const avoidSlice = avoid.slice(0, 50);
  const base = {
    locations: [at(from), at(to)],
    ...costing,
    ...(avoidSlice.length && {
      exclude_locations: avoidSlice.map(at),
      exclude_polygons: avoidSlice.map(avoidPolygon),
    }),
  };
  try {
    const [livePayload, altPayload] = await Promise.all([
      call('route', { ...base, date_time: { type: 0 } }),
      alternates > 0 ? call('route', { ...base, alternates }).catch(() => null) : Promise.resolve(null),
    ]);
    const list = [parseTrip(livePayload.trip)];
    const seen = new Set([`${list[0].distanceKm}:${list[0].steps.length}`]);
    const extraTrips = [
      ...(altPayload?.trip ? [altPayload.trip] : []),
      ...(altPayload?.alternates ?? []).map((a) => a?.trip).filter(Boolean),
    ];
    for (const t of extraTrips) {
      const parsed = parseTrip(t);
      const sig = `${parsed.distanceKm}:${parsed.steps.length}`;
      if (!seen.has(sig)) {
        seen.add(sig);
        list.push(parsed);
      }
    }
    return list;
  } catch (error) {
    if (error.code === 'NO_ROUTE') throw error;
    logger.warn('Valhalla candidates failed, falling back to OSRM', { error: error.message });
    return osrmFallback([from, to], { alternatives: alternates > 0 });
  }
}

export async function reachable() {
  try {
    return (await fetch(`${env.VALHALLA_URL.replace(/\/$/, '')}/status`, { signal: AbortSignal.timeout(5000) })).ok;
  } catch {
    return false;
  }
}

/** The road edges between two positions (id, shape, normal speed), or `[]` where they cannot be matched. */
export async function matchEdges(from, to) {
  try {
    const { edges, shape } = await call('trace_attributes', {
      shape: [at(from), at(to)],
      costing: 'auto',
      shape_match: 'map_snap',
    });
    const points = shape ? decodePolyline(shape) : [];
    return edges.map((edge) => ({
      id: edge.id,
      normalKph: edge.speed,
      path: points.slice(edge.begin_shape_index, edge.end_shape_index + 1),
    }));
  } catch {
    return [];
  }
}
