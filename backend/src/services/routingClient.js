// Road route from an OSRM-compatible server. Any failure yields a straight line that says it is one.
import { z } from 'zod';
import { env } from '../config/env.js';
import { logger } from '../utils/logger.js';

const TIMEOUT_MS = 6000;
const STRAIGHT = { roadFactor: 1.3, speedKmh: 40 };

const lonLat = z.tuple([z.number(), z.number()]);

// The server moves each point to its nearest road, however far: outside the map it would answer for a
// different place. `distance` is how far a point was moved, in metres.
const MAX_SNAP_M = 1000;
const nearRoad = z.array(z.object({ distance: z.number().max(MAX_SNAP_M, 'point is outside the road map') }));
const responseSchema = z.object({
  code: z.literal('Ok'),
  waypoints: nearRoad,
  routes: z
    .array(
      z.object({
        distance: z.number().nonnegative(),
        duration: z.number().nonnegative(),
        geometry: z.object({ coordinates: z.array(lonLat).min(2) }),
        legs: z.array(
          z.object({
            steps: z.array(
              z.object({
                distance: z.number().nonnegative(),
                name: z.string().default(''),
                maneuver: z.object({ type: z.string(), modifier: z.string().optional() }),
              }),
            ),
          }),
        ),
      }),
    )
    .min(1),
});

/** OSRM answer → `[latitude, longitude]` geometry and steps placed by distance from the start. */
export function parseRoute(payload) {
  const [route] = responseSchema.parse(payload).routes;
  let travelled = 0;
  const steps = route.legs.flatMap((leg) =>
    leg.steps.map((step) => {
      const at = travelled;
      travelled += step.distance / 1000;
      return {
        type: step.maneuver.type,
        modifier: step.maneuver.modifier ?? null,
        street: step.name || null,
        atKm: at,
      };
    }),
  );
  return {
    source: 'osrm',
    distanceKm: route.distance / 1000,
    durationMinutes: route.duration / 60,
    geometry: route.geometry.coordinates.map(([longitude, latitude]) => [latitude, longitude]),
    steps,
  };
}

export function straightLine(from, to) {
  const radians = (degrees) => (degrees * Math.PI) / 180;
  const lat = radians(to.latitude - from.latitude);
  const lon = radians(to.longitude - from.longitude);
  const a =
    Math.sin(lat / 2) ** 2 +
    Math.cos(radians(from.latitude)) * Math.cos(radians(to.latitude)) * Math.sin(lon / 2) ** 2;
  const distanceKm = 2 * 6371 * Math.asin(Math.sqrt(a)) * STRAIGHT.roadFactor;
  return {
    source: 'straight_line',
    distanceKm,
    durationMinutes: (distanceKm / STRAIGHT.speedKmh) * 60,
    geometry: [
      [from.latitude, from.longitude],
      [to.latitude, to.longitude],
    ],
    steps: [],
  };
}

// The public OSRM server accepts 100 coordinates per table request: the origin and 99 destinations.
const TABLE_BATCH = 99;
const tableSchema = z.object({
  code: z.literal('Ok'),
  sources: nearRoad,
  destinations: nearRoad,
  durations: z.tuple([z.array(z.number().nonnegative())]),
  distances: z.tuple([z.array(z.number().nonnegative())]),
});

export const ROAD_SOURCE = Object.freeze({
  name: 'osrm',
  description: 'OpenStreetMap road routing (OSRM) without live traffic.',
});

/**
 * Road distance and time from one origin to every destination, or null if any of them is unavailable:
 * the caller then ranks all of them by straight line instead of mixing the two.
 */
export async function fetchRoadFigures(
  from,
  destinations,
  { fetcher = fetch, baseUrl = env.ROUTING_URL } = {},
) {
  if (baseUrl === 'off' || !destinations.length) return null;
  try {
    const figures = [];
    for (let start = 0; start < destinations.length; start += TABLE_BATCH) {
      const batch = destinations.slice(start, start + TABLE_BATCH);
      const points = [from, ...batch].map((p) => `${p.longitude},${p.latitude}`).join(';');
      const url = `${baseUrl.replace(/\/$/, '')}/table/v1/driving/${points}?sources=0&destinations=${batch
        .map((_, i) => i + 1)
        .join(';')}&annotations=duration,distance`;
      const response = await fetcher(url, {
        headers: { 'User-Agent': 'MediRoute-demo' },
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      if (!response.ok) throw new Error(`routing server responded ${response.status}`);
      const { durations, distances } = tableSchema.parse(await response.json());
      if (durations[0].length !== batch.length || distances[0].length !== batch.length) {
        throw new Error('routing server answered for the wrong number of destinations');
      }
      batch.forEach((_, i) =>
        figures.push({
          distanceMeters: Math.round(distances[0][i]),
          durationSeconds: Math.round(durations[0][i]),
        }),
      );
    }
    return figures;
  } catch (error) {
    logger.warn('road figures unavailable, using straight lines', { error: error.message });
    return null;
  }
}

export async function fetchRoute(from, to, { fetcher = fetch, baseUrl = env.ROUTING_URL } = {}) {
  if (baseUrl === 'off') return straightLine(from, to);
  const pair = [from, to].map((p) => `${p.longitude},${p.latitude}`).join(';');
  const url = `${baseUrl.replace(/\/$/, '')}/route/v1/driving/${pair}?overview=full&geometries=geojson&steps=true`;
  try {
    const response = await fetcher(url, {
      headers: { 'User-Agent': 'MediRoute-demo' },
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!response.ok) throw new Error(`routing server responded ${response.status}`);
    return parseRoute(await response.json());
  } catch (error) {
    logger.warn('road routing failed, using a straight line', { error: error.message });
    return straightLine(from, to);
  }
}
