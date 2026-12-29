// Recent vehicle speeds per road edge. Temporary by design: they expire, and nothing else holds them.
import { getRedis } from '../../config/database/redis.js';

export const SAMPLE_TTL_SECONDS = 10 * 60;
const INDEX = 'nav:edges';
const keyFor = (edgeId) => `nav:edge:${edgeId}`;

/** One entry per trip and edge, so a single vehicle cannot count twice. */
export async function addSample(edgeIds, tripId, { kph, simulated }, now = Date.now()) {
  if (!edgeIds.length) return;
  const multi = getRedis().multi();
  for (const edgeId of edgeIds) {
    multi.hset(keyFor(edgeId), tripId, `${kph}:${now}:${simulated ? 1 : 0}`).expire(keyFor(edgeId), SAMPLE_TTL_SECONDS);
  }
  multi.sadd(INDEX, ...edgeIds);
  await multi.exec();
}

export async function getSamples(edgeId, now = Date.now()) {
  const values = await getRedis().hvals(keyFor(edgeId));
  return values
    .map((value) => value.split(':').map(Number))
    .filter(([, at]) => now - at < SAMPLE_TTL_SECONDS * 1000)
    .map(([kph, , simulated]) => ({ kph, simulated: simulated === 1 }));
}

export const removeSample = (edgeId, tripId) => getRedis().hdel(keyFor(edgeId), tripId);
export const sampledEdges = () => getRedis().smembers(INDEX);
export const forgetEdge = (edgeId) => getRedis().srem(INDEX, edgeId);
