// Road geometry changes rarely; caching spares the routing server. Redis trouble means a miss.
import { getRedis } from '../../config/database/redis.js';

export const ROUTE_CACHE_TTL_SECONDS = 10 * 60;
const key = (from, to) =>
  `cache:route:${[from, to].map((p) => `${p.latitude.toFixed(5)},${p.longitude.toFixed(5)}`).join(':')}`;

export async function getCachedRoute(from, to) {
  try {
    const cached = await getRedis().get(key(from, to));
    return cached ? JSON.parse(cached) : null;
  } catch {
    return null;
  }
}

export async function setCachedRoute(from, to, route) {
  try {
    await getRedis().set(key(from, to), JSON.stringify(route), 'EX', ROUTE_CACHE_TTL_SECONDS);
  } catch {
    // caching is optional
  }
}
