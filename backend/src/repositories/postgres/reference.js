// Global reference data (not tenant-owned).
import { pool } from '../../config/database/postgres.js';
import { many } from './sql.js';

export async function listPermissionsForRole(role, db = pool) {
  const result = await db.query(
    'SELECT permission_key FROM role_permissions WHERE role_key = $1 ORDER BY permission_key',
    [role],
  );
  return result.rows.map((row) => row.permission_key);
}

export async function listCapabilities(db = pool) {
  return many(await db.query('SELECT code, label FROM capability_catalog ORDER BY label'));
}
