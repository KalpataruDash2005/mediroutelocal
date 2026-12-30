import { createHash } from 'node:crypto';
import { getRedis } from '../../config/database/redis.js';
import { createMemoryCounter } from './memoryCounter.js';

export const LOCKOUT_SECONDS = 15 * 60;
const fallback = createMemoryCounter();
const keyFor = (email) =>
  `login:fail:${createHash('sha256').update(email.trim().toLowerCase()).digest('hex')}`;

// Failures recorded in memory during an outage still count after Redis returns.
export async function getLoginFailures(email) {
  const key = keyFor(email);
  const local = fallback.get(key).count;
  try {
    return Math.max(Number(await getRedis().get(key)) || 0, local);
  } catch {
    return local;
  }
}

/** Each failure restarts the 15 minute window. Returns the new count. */
export async function recordLoginFailure(email) {
  const key = keyFor(email);
  try {
    const results = await getRedis().multi().incr(key).expire(key, LOCKOUT_SECONDS).exec();
    const [error, count] = results[0];
    if (error) throw error;
    return count;
  } catch {
    return fallback.increment(key, LOCKOUT_SECONDS, { refresh: true }).count;
  }
}

export async function clearLoginFailures(email) {
  const key = keyFor(email);
  fallback.delete(key);
  try {
    await getRedis().del(key);
  } catch {
    // the key expires on its own
  }
}
