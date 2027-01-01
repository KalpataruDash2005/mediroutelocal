import { pingPostgres } from '../config/database/postgres.js';
import { pingRedis } from '../config/database/redis.js';
import { reachable as pingRouting } from './nav/valhallaClient.js';

const within = (promise, ms = 3500) =>
  Promise.race([promise, new Promise((resolve) => setTimeout(resolve, ms, false).unref())]);

export async function readiness() {
  const [postgres, redis, routing] = await Promise.all(
    [pingPostgres(), pingRedis(), pingRouting()].map((check) => within(check)),
  );
  const up = (ok) => (ok ? 'up' : 'down');
  let status = redis && routing ? 'ok' : 'degraded';
  if (!postgres) status = 'unavailable';
  return { status, dependencies: { postgres: up(postgres), redis: up(redis), routing: up(routing) } };
}
