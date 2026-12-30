// Display cache of facility rows. Unavailable Redis means a miss: read PostgreSQL. Safety checks must
// never use this cache.
//
// Keys carry a per-tenant version that every write increments. A reader takes the version before it
// queries PostgreSQL, so rows read before a write can only be stored under the superseded version.
import { getRedis } from '../../config/database/redis.js';

export const FACILITY_CACHE_TTL_SECONDS = 30;
// Far longer than the data TTL, so a version that restarts at 0 cannot meet old data.
export const FACILITY_VERSION_TTL_SECONDS = 24 * 60 * 60;
const versionKey = (tenantId) => `cache:facilities:${tenantId}:version`;
const dataKey = (tenantId, version) => `cache:facilities:${tenantId}:v${version}`;

// JSON turns Dates into strings; restore keys such as updatedAt / reportedAt.
const revive = (key, value) => (key.endsWith('At') && typeof value === 'string' ? new Date(value) : value);

/** `{ version, rows }`: rows is null on a miss; version is null when Redis is unavailable. */
export async function getCachedFacilities(tenantId) {
  try {
    const version = Number(await getRedis().get(versionKey(tenantId))) || 0;
    const cached = await getRedis().get(dataKey(tenantId, version));
    return { version, rows: cached ? JSON.parse(cached, revive) : null };
  } catch {
    return { version: null, rows: null };
  }
}

/** Pass the version returned by the read that preceded the database query. */
export async function setCachedFacilities(tenantId, version, rows) {
  if (version === null) return;
  try {
    await getRedis().set(dataKey(tenantId, version), JSON.stringify(rows), 'EX', FACILITY_CACHE_TTL_SECONDS);
  } catch {
    // caching is optional
  }
}

/** Call after the write transaction has committed. */
export async function invalidateFacilityCache(tenantId) {
  try {
    await getRedis()
      .multi()
      .incr(versionKey(tenantId))
      .expire(versionKey(tenantId), FACILITY_VERSION_TTL_SECONDS)
      .exec();
  } catch {
    // the 30 second data TTL bounds staleness
  }
}
