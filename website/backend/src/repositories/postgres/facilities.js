import { pool } from '../../config/database/postgres.js';
import { assignments, camel, lockClause, many, one } from './sql.js';

const EDITABLE = {
  name: 'name',
  latitude: 'latitude',
  longitude: 'longitude',
  address: 'address',
  contactName: 'contact_name',
  contactPhone: 'contact_phone',
  dataOwner: 'data_owner',
  isActive: 'is_active',
};

async function attachDetails(tenantId, facilities, db) {
  if (facilities.length === 0) return facilities;
  const ids = facilities.map((facility) => facility.id);
  // Sequential on purpose: `db` may be a single transaction client.
  const capabilities = await db.query(
    `SELECT fc.facility_id, fc.capability_code AS code, c.label, fc.status, fc.source, fc.updated_at
       FROM facility_capabilities fc JOIN capability_catalog c ON c.code = fc.capability_code
      WHERE fc.tenant_id = $1 AND fc.facility_id = ANY($2::uuid[])
      ORDER BY c.label`,
    [tenantId, ids],
  );
  const statuses = await db.query(
    `SELECT DISTINCT ON (facility_id) facility_id, status, source, note, reported_at, open_bays
       FROM facility_status_reports
      WHERE tenant_id = $1 AND facility_id = ANY($2::uuid[])
      ORDER BY facility_id, reported_at DESC, seq DESC`,
    [tenantId, ids],
  );
  const byId = new Map(
    facilities.map((f) => [f.id, Object.assign(f, { capabilities: [], latestStatus: null })]),
  );
  for (const { facility_id: facilityId, ...row } of capabilities.rows)
    byId.get(facilityId).capabilities.push(camel(row));
  for (const { facility_id: facilityId, ...row } of statuses.rows)
    byId.get(facilityId).latestStatus = camel(row);
  return facilities;
}

/**
 * Facilities with `capabilities[]` and `latestStatus` (null when never reported). Freshness is computed
 * by the caller. Filters: `facilityId` (hospital scoping), `facilityIds`, `activeOnly`.
 */
export async function listFacilities(
  tenantId,
  { facilityId, facilityIds, activeOnly = false } = {},
  db = pool,
) {
  const ids = facilityIds ?? (facilityId ? [facilityId] : null);
  const result = await db.query(
    `SELECT * FROM facilities
      WHERE tenant_id = $1 AND ($2::uuid[] IS NULL OR id = ANY($2)) AND (NOT $3::boolean OR is_active)
      ORDER BY name, id`,
    [tenantId, ids, activeOnly],
  );
  return attachDetails(tenantId, many(result), db);
}

/**
 * One facility with details, or null. Use `{ lock: 'update' }` when writing status/capabilities and
 * `{ lock: 'share' }` when re-checking eligibility, so the two cannot interleave.
 */
export async function findFacilityById(tenantId, facilityId, { lock } = {}, db = pool) {
  const facility = one(
    await db.query(`SELECT * FROM facilities WHERE tenant_id = $1 AND id = $2 ${lockClause(lock)}`, [
      tenantId,
      facilityId,
    ]),
  );
  if (!facility) return null;
  await attachDetails(tenantId, [facility], db);
  return facility;
}

export async function createFacility(tenantId, data, db = pool) {
  const result = await db.query(
    `INSERT INTO facilities (tenant_id, name, latitude, longitude, address, contact_name, contact_phone,
                             data_owner, is_synthetic)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9) RETURNING id`,
    [
      tenantId,
      data.name,
      data.latitude,
      data.longitude,
      data.address,
      data.contactName,
      data.contactPhone,
      data.dataOwner,
      data.isSynthetic ?? false,
    ],
  );
  return findFacilityById(tenantId, result.rows[0].id, undefined, db);
}

export async function updateFacility(tenantId, facilityId, patch, db = pool) {
  const { sets, values } = assignments(patch, EDITABLE, 3);
  if (sets.length) {
    const result = await db.query(
      `UPDATE facilities SET ${sets.join(', ')}, updated_at = now() WHERE tenant_id = $1 AND id = $2`,
      [tenantId, facilityId, ...values],
    );
    if (result.rowCount === 0) return null;
  }
  return findFacilityById(tenantId, facilityId, undefined, db);
}

/**
 * Upserts the listed capabilities (others are left as they are) and records who verified the facility.
 * Run inside `withTransaction`.
 */
export async function upsertFacilityCapabilities(
  tenantId,
  facilityId,
  capabilities,
  { source, verifiedBy },
  db = pool,
) {
  for (const { code, status } of capabilities) {
    await db.query(
      `INSERT INTO facility_capabilities (tenant_id, facility_id, capability_code, status, source, verified_by)
       VALUES ($1, $2, $3, $4, $5, $6)
       ON CONFLICT (facility_id, capability_code) DO UPDATE
         SET status = EXCLUDED.status, source = EXCLUDED.source, verified_by = EXCLUDED.verified_by,
             updated_at = now()
       WHERE facility_capabilities.tenant_id = EXCLUDED.tenant_id`,
      [tenantId, facilityId, code, status, source, verifiedBy ?? null],
    );
  }
  await db.query(
    `UPDATE facilities SET verified_by = $3, verified_at = now(), updated_at = now()
      WHERE tenant_id = $1 AND id = $2`,
    [tenantId, facilityId, verifiedBy ?? null],
  );
}

export async function createStatusReport(report, db = pool) {
  return one(
    await db.query(
      `INSERT INTO facility_status_reports (tenant_id, facility_id, status, source, note, reported_by, reported_at,
                                            open_bays)
       VALUES ($1, $2, $3, $4, $5, $6, COALESCE($7, clock_timestamp()), $8)
       RETURNING id, facility_id, status, source, note, reported_by, reported_at, open_bays`,
      [
        report.tenantId,
        report.facilityId,
        report.status,
        report.source,
        report.note ?? null,
        report.reportedBy ?? null,
        report.reportedAt ?? null,
        report.openBays ?? null,
      ],
    ),
  );
}

export async function listStatusHistory(tenantId, facilityId, { limit = 100 } = {}, db = pool) {
  const result = await db.query(
    `SELECT s.id, s.status, s.source, s.note, s.reported_at, s.open_bays, s.reported_by AS reporter_id, u.full_name
       FROM facility_status_reports s
       LEFT JOIN users u ON u.tenant_id = s.tenant_id AND u.id = s.reported_by
      WHERE s.tenant_id = $1 AND s.facility_id = $2
      ORDER BY s.reported_at DESC, s.seq DESC LIMIT $3`,
    [tenantId, facilityId, limit],
  );
  return many(result).map(({ reporterId, fullName, ...report }) => ({
    ...report,
    reportedBy: reporterId ? { id: reporterId, fullName } : null,
  }));
}
