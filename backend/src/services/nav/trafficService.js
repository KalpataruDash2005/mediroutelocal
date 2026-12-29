import { env } from '../../config/env.js';
import * as samples from '../../repositories/redis/traffic.js';
import { logger } from '../../utils/logger.js';
import { openTrafficTar } from './trafficTar.js';

const live = new Set(); // edges currently carrying one of our speeds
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

async function apply(edgeId) {
  const values = await samples.getSamples(edgeId);
  const kph = edgeSpeed(values);
  if (kph !== null) {
    if (file()?.write(edgeId, kph)) live.add(String(edgeId));
  } else if (live.delete(String(edgeId))) {
    file()?.write(edgeId, null);
  }
  if (!values.length) await samples.forgetEdge(edgeId);
}

export async function recordSpeed(edgeIds, tripId, kph) {
  await samples.addSample(edgeIds, tripId, Math.round(kph));
  for (const edgeId of edgeIds) await apply(edgeId);
}

/** Drops speeds that have gone stale. */
export async function sweep() {
  for (const edgeId of new Set([...(await samples.sampledEdges()), ...live])) await apply(edgeId);
}

/** At start-up the file may hold speeds from before a restart: clear it, then re-apply what is fresh. */
export async function reset() {
  file()?.clearAll();
  live.clear();
  await sweep();
}

export const status = () => ({ enabled: Boolean(file()), liveRoadSegments: live.size });
