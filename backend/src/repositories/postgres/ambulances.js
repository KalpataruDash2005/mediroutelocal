import { pool } from '../../config/database/postgres.js';
import { assignments, lockClause, many, one } from './sql.js';

const SELECT = `
  SELECT a.id, a.call_sign, a.vehicle_type, a.status, a.is_synthetic,
         l.latitude, l.longitude, l.source, l.recorded_at
    FROM ambulances a
    LEFT JOIN LATERAL (
      SELECT latitude, longitude, source, recorded_at FROM ambulance_locations
       WHERE tenant_id = a.tenant_id AND ambulance_id = a.id
       ORDER BY recorded_at DESC LIMIT 1
    ) l ON true`;

const shape = (row) => {
  if (!row) return null;
  const { latitude, longitude, source, recordedAt, ...ambulance } = row;
  return { ...ambulance, location: recordedAt ? { latitude, longitude, source, recordedAt } : null };
};

/** Pass `ambulanceId` to restrict an ambulance operator to their own vehicle. */
export async function listAmbulances(tenantId, { ambulanceId } = {}, db = pool) {
  const result = await db.query(
    `${SELECT} WHERE a.tenant_id = $1 AND ($2::uuid IS NULL OR a.id = $2) ORDER BY a.call_sign`,
    [tenantId, ambulanceId ?? null],
  );
  return many(result).map(shape);
}

export async function findAmbulanceById(tenantId, ambulanceId, { lock } = {}, db = pool) {
  return shape(
    one(
      await db.query(`${SELECT} WHERE a.tenant_id = $1 AND a.id = $2 ${lockClause(lock, 'a')}`, [
        tenantId,
        ambulanceId,
      ]),
    ),
  );
}

/** Throws pg error 23505 when the call sign already exists in the tenant. */
export async function createAmbulance(tenantId, data, db = pool) {
  const result = await db.query(
    'INSERT INTO ambulances (tenant_id, call_sign, vehicle_type, is_synthetic) VALUES ($1, $2, $3, $4) RETURNING id',
    [tenantId, data.callSign, data.vehicleType, data.isSynthetic ?? false],
  );
  return findAmbulanceById(tenantId, result.rows[0].id, undefined, db);
}

export async function updateAmbulance(tenantId, ambulanceId, patch, db = pool) {
  const { sets, values } = assignments(patch, { vehicleType: 'vehicle_type', status: 'status' }, 3);
  if (sets.length) {
    const result = await db.query(
      `UPDATE ambulances SET ${sets.join(', ')}, updated_at = now() WHERE tenant_id = $1 AND id = $2`,
      [tenantId, ambulanceId, ...values],
    );
    if (result.rowCount === 0) return null;
  }
  return findAmbulanceById(tenantId, ambulanceId, undefined, db);
}

export async function addAmbulanceLocation(location, db = pool) {
  return one(
    await db.query(
      `INSERT INTO ambulance_locations (tenant_id, ambulance_id, latitude, longitude, source, recorded_by, recorded_at)
       VALUES ($1, $2, $3, $4, $5, $6, COALESCE($7, clock_timestamp()))
       RETURNING latitude, longitude, source, recorded_at`,
      [
        location.tenantId,
        location.ambulanceId,
        location.latitude,
        location.longitude,
        location.source,
        location.recordedBy ?? null,
        location.recordedAt ?? null,
      ],
    ),
  );
}
