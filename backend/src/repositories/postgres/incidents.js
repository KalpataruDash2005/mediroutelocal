import { pool } from '../../config/database/postgres.js';
import { CLOSED_INCIDENT_STATUSES } from '../../models/constants.js';
import { assignments, lockClause, many, one } from './sql.js';

const SELECT = `
  SELECT i.*, a.call_sign AS ambulance_call_sign, f.name AS destination_name,
         sr.status AS destination_request_status, fs.status AS destination_operational_status
    FROM incidents i
    LEFT JOIN ambulances a ON a.tenant_id = i.tenant_id AND a.id = i.ambulance_id
    LEFT JOIN facilities f ON f.tenant_id = i.tenant_id AND f.id = i.selected_facility_id
    LEFT JOIN LATERAL (
      SELECT status FROM receiving_requests
       WHERE tenant_id = i.tenant_id AND incident_id = i.id AND facility_id = i.selected_facility_id
       ORDER BY requested_at DESC LIMIT 1
    ) sr ON true
    LEFT JOIN LATERAL (
      SELECT status FROM facility_status_reports
       WHERE tenant_id = i.tenant_id AND facility_id = i.selected_facility_id
       ORDER BY reported_at DESC, seq DESC LIMIT 1
    ) fs ON true`;

const UPDATABLE = {
  status: 'status',
  ambulanceId: 'ambulance_id',
  selectedFacilityId: 'selected_facility_id',
  requirementsRecordedBy: 'requirements_recorded_by',
  requirementsRecordedAt: 'requirements_recorded_at',
  arrivedAt: 'arrived_at',
  patientOnBoardAt: 'patient_on_board_at',
  handoverCompletedAt: 'handover_completed_at',
  closedAt: 'closed_at',
};

export async function findIncidentById(tenantId, incidentId, { lock } = {}, db = pool) {
  return one(
    await db.query(`${SELECT} WHERE i.tenant_id = $1 AND i.id = $2 ${lockClause(lock, 'i')}`, [
      tenantId,
      incidentId,
    ]),
  );
}

export async function findIncidentByIdempotencyKey(tenantId, key, db = pool) {
  return one(await db.query(`${SELECT} WHERE i.tenant_id = $1 AND i.idempotency_key = $2`, [tenantId, key]));
}

/** `status`: 'active' | 'closed' | 'all'. Pass `ambulanceId` for ambulance operator scoping. */
export async function listIncidents(tenantId, { status = 'all', ambulanceId, limit = 200 } = {}, db = pool) {
  return many(
    await db.query(
      `${SELECT}
        WHERE i.tenant_id = $1
          AND ($2::text = 'all' OR (i.status = ANY($3::text[])) = ($2 = 'closed'))
          AND ($4::uuid IS NULL OR i.ambulance_id = $4)
        ORDER BY i.created_at DESC, i.id LIMIT $5`,
      [tenantId, status, CLOSED_INCIDENT_STATUSES, ambulanceId ?? null, limit],
    ),
  );
}

/** Idempotent on (tenantId, idempotencyKey). Returns `{ incident, created }`. */
export async function createIncident(data, db = pool) {
  const result = await db.query(
    `INSERT INTO incidents (tenant_id, pickup_latitude, pickup_longitude, pickup_description, occurred_at,
                            ambulance_id, created_by, idempotency_key, is_synthetic)
     VALUES ($1, $2, $3, $4, COALESCE($5, now()), $6, $7, $8, $9)
     ON CONFLICT (tenant_id, idempotency_key) DO NOTHING
     RETURNING id`,
    [
      data.tenantId,
      data.pickupLatitude,
      data.pickupLongitude,
      data.pickupDescription,
      data.occurredAt ?? null,
      data.ambulanceId ?? null,
      data.createdBy,
      data.idempotencyKey ?? null,
      data.isSynthetic ?? false,
    ],
  );
  const incident = result.rowCount
    ? await findIncidentById(data.tenantId, result.rows[0].id, undefined, db)
    : await findIncidentByIdempotencyKey(data.tenantId, data.idempotencyKey, db);
  return { incident, created: result.rowCount > 0 };
}

/**
 * Applies the patch and increments `version`. With `expectedVersion`, returns null when the version has
 * moved on (or the incident does not exist in this tenant). An empty patch only bumps the version.
 */
export async function updateIncident(tenantId, incidentId, patch, { expectedVersion } = {}, db = pool) {
  const { sets, values } = assignments(patch, UPDATABLE, 4);
  const result = await db.query(
    `UPDATE incidents SET ${[...sets, 'version = version + 1', 'updated_at = now()'].join(', ')}
      WHERE tenant_id = $1 AND id = $2 AND ($3::int IS NULL OR version = $3)`,
    [tenantId, incidentId, expectedVersion ?? null, ...values],
  );
  return result.rowCount ? findIncidentById(tenantId, incidentId, undefined, db) : null;
}

export async function listRequirements(tenantId, incidentId, db = pool) {
  return many(
    await db.query(
      `SELECT r.capability_code AS code, c.label, r.entered_by, r.entered_at
         FROM incident_requirements r JOIN capability_catalog c ON c.code = r.capability_code
        WHERE r.tenant_id = $1 AND r.incident_id = $2 ORDER BY c.label`,
      [tenantId, incidentId],
    ),
  );
}

/** Replaces the requirement set. Run inside `withTransaction` with the incident row locked. */
export async function replaceRequirements(tenantId, incidentId, codes, enteredBy, db = pool) {
  await db.query('DELETE FROM incident_requirements WHERE tenant_id = $1 AND incident_id = $2', [
    tenantId,
    incidentId,
  ]);
  await db.query(
    `INSERT INTO incident_requirements (tenant_id, incident_id, capability_code, entered_by)
     SELECT $1, $2, code, $4 FROM (SELECT DISTINCT unnest($3::text[]) AS code) codes`,
    [tenantId, incidentId, codes, enteredBy],
  );
}
