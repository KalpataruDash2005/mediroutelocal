import { pool } from '../../config/database/postgres.js';
import { assignments, one } from './sql.js';

export async function createTenant({ name, type, region }, db = pool) {
  return one(
    await db.query('INSERT INTO tenants (name, type, region) VALUES ($1, $2, $3) RETURNING *', [
      name,
      type,
      region,
    ]),
  );
}

export async function findTenantById(tenantId, db = pool) {
  return one(await db.query('SELECT * FROM tenants WHERE id = $1', [tenantId]));
}

export async function updateTenant(tenantId, patch, db = pool) {
  const { sets, values } = assignments(patch, { name: 'name', region: 'region', controlPhone: 'control_phone' }, 2);
  if (sets.length === 0) return findTenantById(tenantId, db);
  return one(
    await db.query(`UPDATE tenants SET ${sets.join(', ')}, updated_at = now() WHERE id = $1 RETURNING *`, [
      tenantId,
      ...values,
    ]),
  );
}
