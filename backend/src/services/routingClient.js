// Road route from an OSRM-compatible server. Any failure yields a straight line that says it is one.
import { z } from 'zod';
import { env } from '../config/env.js';
import { logger } from '../utils/logger.js';

const TIMEOUT_MS = 6000;
const STRAIGHT = { roadFactor: 1.3, speedKmh: 40 };

const lonLat = z.tuple([z.number(), z.number()]);
const responseSchema = z.object({
  code: z.literal('Ok'),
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
