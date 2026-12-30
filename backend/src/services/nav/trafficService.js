import { env } from '../../config/env.js';
import * as samples from '../../repositories/redis/traffic.js';
import { logger } from '../../utils/logger.js';
import { openTrafficTar } from './trafficTar.js';

const live = new Map(); // edges carrying one of our speeds -> {kph, simulated}
let tar;

function file() {
  if (tar !== undefined) return tar;
  tar = null;
  if (env.TRAFFIC_TAR_PATH) {
    try {
      tar = openTrafficTar(env.TRAFFIC_TAR_PATH);
    } catch (error) {
      logger.warn('live traffic disabled', { error: error.message });
    }
  }
  return tar;
}

export function median(values) {
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
}

/** The speed an edge gets: the middle of what enough different trips saw, otherwise none. */
export const edgeSpeed = (values, minVehicles = env.TRAFFIC_MIN_VEHICLES) =>
  values.length >= minVehicles ? median(values) : null;

/** Picks the speed an edge gets, keeping real-trip consensus isolated from simulated samples. */
export function selectEdgeSpeed(values, minVehicles = env.TRAFFIC_MIN_VEHICLES) {
  const realKph = edgeSpeed(
    values.filter((value) => !value.simulated).map((value) => value.kph),
    minVehicles,
  );
  if (realKph !== null) return { kph: realKph, simulated: false };
  const simKph = edgeSpeed(
    values.filter((value) => value.simulated).map((value) => value.kph),
    minVehicles,
  );
  return simKph !== null ? { kph: simKph, simulated: true } : null;
}

async function apply(edgeId) {
  const values = await samples.getSamples(edgeId);
  const chosen = selectEdgeSpeed(values);
  if (chosen !== null) {
    if (file()?.write(edgeId, chosen.kph)) live.set(String(edgeId), chosen);
  } else if (live.delete(String(edgeId))) {
    file()?.write(edgeId, null);
  }
  if (!values.length) await samples.forgetEdge(edgeId);
}

export async function recordSpeed(segments, tripId, { kph, simulated }) {
  for (const segment of segments) if (segment.path) await samples.saveShape(segment);
  const edgeIds = segments.map((segment) => segment.id);
  await samples.addSample(edgeIds, tripId, { kph: Math.round(kph), simulated });
  for (const edgeId of edgeIds) await apply(edgeId);
}

/** Takes one trip's speeds off the roads at once. */
export async function forgetTrip(tripId) {
  for (const edgeId of await samples.sampledEdges()) {
    if (await samples.removeSample(edgeId, tripId)) await apply(edgeId);
  }
}

/** Drops speeds that have gone stale. */
export async function sweep() {
  for (const edgeId of new Set([...(await samples.sampledEdges()), ...live.keys()])) await apply(edgeId);
}

/** At start-up the file may hold speeds from before a restart: clear it, then re-apply what is fresh. */
export async function reset() {
  file()?.clearAll();
  live.clear();
  await sweep();
}

export const status = () => ({
  enabled: Boolean(file()),
  liveRoadSegments: live.size,
  simulatedRoadSegments: [...live.values()].filter((road) => road.simulated).length,
});

/** How slow a road is compared with its normal speed. */
export function levelOf(kph, normalKph) {
  const share = kph / normalKph;
  return share < 0.4 ? 'heavy' : share < 0.7 ? 'slow' : 'free';
}

/** Roads with a live speed inside the area, for drawing on a map. */
export async function roads({ south, north, west, east }, limit = 1000) {
  const found = [];
  for (const [edgeId, { kph, simulated }] of live) {
    if (found.length >= limit) break;
    const shape = await samples.getShape(edgeId);
    if (!shape?.path.some(([lat, lng]) => lat >= south && lat <= north && lng >= west && lng <= east)) continue;
    found.push({ path: shape.path, kph, level: levelOf(kph, shape.normalKph), simulated });
  }
  return found;
}
