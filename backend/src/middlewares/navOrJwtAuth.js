import { pool } from '../config/database/postgres.js';
import * as navigation from '../repositories/postgres/navigation.js';
import { resolveSession } from '../services/authService.js';
import { hashKey, newKey } from '../services/nav/keys.js';
import { unauthenticated } from '../utils/errors.js';
import { verifyAccessToken } from '../utils/tokens.js';
import { tenantIsolation } from './tenantIsolation.js';

let defaultDriverCache = null;

async function getDefaultDriverClient() {
  if (defaultDriverCache) return defaultDriverCache;
  let client = await navigation.findDefaultDriverClient();
  if (!client) {
    client = await navigation.insertClient({
      name: 'Public Driver',
      keyHash: hashKey(newKey()),
      role: 'driver',
    });
  }
  defaultDriverCache = client;
  return client;
}

async function resolveNavClientForTenant(tenantId) {
  const { rows } = await pool.query(
    `SELECT c.id, c.name, c.simulated
     FROM tenants t
     JOIN nav_clients c ON c.id = t.nav_client_id
     WHERE t.id = $1 AND c.active`,
    [tenantId],
  );
  if (rows[0]) return rows[0];
  const fallback = await pool.query(
    'SELECT id, name, simulated FROM nav_clients WHERE active AND NOT simulated ORDER BY created_at ASC LIMIT 1',
  );
  return fallback.rows[0] ?? null;
}

/**
 * Supports JWT Bearer authentication (enforcing RBAC + tenantIsolation) as well as legacy X-API-Key
 * for navigation endpoints so existing API-key integrations and tests remain compatible.
 */
export async function navOrJwtAuth(req, res, next) {
  const authHeader = req.get('authorization') ?? '';
  if (authHeader.startsWith('Bearer ')) {
    const token = authHeader.slice(7).trim();
    if (!token) throw unauthenticated('Invalid access token.');
    req.auth = await resolveSession(verifyAccessToken(token));
    return tenantIsolation(req, res, async (err) => {
      if (err) return next(err);
      const client = await resolveNavClientForTenant(req.context.tenantId);
      if (!client) throw unauthenticated('Organization has no active routing client.');
      req.navClient = client;
      next();
    });
  }

  const key = req.get('x-api-key')?.trim();
  if (!key) {
    req.navClient = await getDefaultDriverClient();
    return next();
  }
  const client = key.length <= 200 ? await navigation.findClientByKeyHash(hashKey(key)) : null;
  if (!client) throw unauthenticated('Authentication or a valid X-API-Key is required.');
  req.navClient = client;
  next();
}
