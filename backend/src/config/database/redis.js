import { Redis } from 'ioredis';
import { env } from '../env.js';

const retryStrategy = (attempt) => Math.min(attempt * 200, 2000);

function observe(connection) {
  let reported = false;
  connection.on('error', (error) => {
    if (!reported) console.error('redis unavailable:', error.message || error.code);
    reported = true;
  });
  connection.on('ready', () => {
    reported = false;
  });
  return connection;
}

let client;

/**
 * Shared client for application keys. It never queues commands while disconnected, so callers fail
 * fast and can fall back.
 */
export function getRedis() {
  client ??= observe(
    new Redis(env.REDIS_URL, {
      enableOfflineQueue: false,
      maxRetriesPerRequest: 1,
      connectTimeout: 2000,
      commandTimeout: 1000,
      retryStrategy,
    }),
  );
  return client;
}

/** Waits briefly for the shared client to be ready (call once at start-up). Never throws. */
export function connectRedis(timeoutMs = 2000) {
  const redis = getRedis();
  if (redis.status === 'ready') return Promise.resolve(true);
  return new Promise((resolve) => {
    const done = (result) => {
      clearTimeout(timer);
      redis.off('ready', onReady);
      resolve(result);
    };
    const onReady = () => done(true);
    const timer = setTimeout(() => done(false), timeoutMs);
    redis.once('ready', onReady);
  });
}

/**
 * New connection for BullMQ. Workers need `maxRetriesPerRequest: null`; producers keep the
 * fail-fast settings so an HTTP request never hangs on a Redis outage.
 */
export function createBullConnection({ worker = false } = {}) {
  return observe(
    new Redis(env.REDIS_URL, {
      maxRetriesPerRequest: worker ? null : 1,
      enableOfflineQueue: worker,
      connectTimeout: 2000,
      retryStrategy,
    }),
  );
}

export async function pingRedis() {
  try {
    return (await getRedis().ping()) === 'PONG';
  } catch {
    return false;
  }
}

export async function closeRedis() {
  if (!client) return;
  const closing = client;
  client = undefined;
  await closing.quit().catch(() => closing.disconnect());
}
