import { getRedis } from '../../config/database/redis.js';
import { createMemoryCounter } from './memoryCounter.js';

const fallback = createMemoryCounter();

// Atomic increment that guarantees the key always has a TTL.
const HIT = `
local count = redis.call('INCR', KEYS[1])
if count == 1 or redis.call('TTL', KEYS[1]) < 0 then redis.call('EXPIRE', KEYS[1], ARGV[1]) end
return {count, redis.call('TTL', KEYS[1])}`;

/** Fixed window counter. Returns `{ count, resetSeconds }` including this hit. */
export async function hitRateLimit(scope, id, windowSeconds) {
  const key = `rl:${scope}:${id}`;
  try {
    const [count, ttl] = await getRedis().eval(HIT, 1, key, windowSeconds);
    return { count, resetSeconds: ttl };
  } catch {
    const { count, ttlSeconds } = fallback.increment(key, windowSeconds);
    return { count, resetSeconds: ttlSeconds };
  }
}
