import { pingPostgres } from '../config/database/postgres.js';
import { pingMongo } from '../config/database/mongodb.js';
import { pingRedis } from '../config/database/redis.js';
import { ping as pingOptimizer } from './optimizerClient.js';

const within = (promise, ms = 3500) =>
  Promise.race([promise, new Promise((resolve) => setTimeout(resolve, ms, false).unref())]);

export async function readiness() {
  const [postgres, mongodb, redis, optimization] = await Promise.all(
    [pingPostgres(), pingMongo(), pingRedis(), pingOptimizer()].map((check) => within(check)),
  );
  const up = (ok) => (ok ? 'up' : 'down');
  let status = mongodb && redis && optimization ? 'ok' : 'degraded';
  if (!postgres) status = 'unavailable';
  return {
    status,
    dependencies: {
      postgres: up(postgres),
      mongodb: up(mongodb),
      redis: up(redis),
      optimization: up(optimization),
    },
  };
}
