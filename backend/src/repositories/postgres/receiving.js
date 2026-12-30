import { pool } from '../../config/database/postgres.js';
import { camel, lockClause, many, one } from './sql.js';

const SELECT = `
  SELECT r.id, r.incident_id, r.facility_id, r.status, r.requested_by, r.requested_at, r.expires_at,
         r.responded_at, i.reference AS incident_reference, f.name AS facility_name
    FROM receiving_requests r
    JOIN incidents i ON i.tenant_id = r.tenant_id AND i.id = r.incident_id
    JOIN facilities f ON f.tenant_id = r.tenant_id AND f.id = r.facility_id`;

async function shape(tenantId, rows, db) {
  if (rows.length === 0) return [];
  const requirements = await db.query(
    `SELECT q.incident_id, q.capability_code AS code, c.label
       FROM incident_requirements q JOIN capability_catalog c ON c.code = q.capability_code
      WHERE q.tenant_id = $1 AND q.incident_id = ANY($2::uuid[]) ORDER BY c.label`,
    [tenantId, rows.map((row) => row.incidentId)],
  );
  const responses = await db.query(
    `SELECT p.receiving_request_id, p.decision, p.reason, p.responder_name, p.channel, p.responded_at, p.responder_id, u.full_name
       FROM receiving_responses p JOIN users u ON u.tenant_id = p.tenant_id AND u.id = p.responder_id
      WHERE p.tenant_id = $1 AND p.receiving_request_id = ANY($2::uuid[]) ORDER BY p.responded_at`,
    [tenantId, rows.map((row) => row.id)],
  );
  return rows.map(({ facilityName, ...request }) => ({
    ...request,
    facility: { id: request.facilityId, name: facilityName },
    requiredCapabilities: requirements.rows
      .filter((q) => q.incident_id === request.incidentId)
      .map(({ code, label }) => ({ code, label })),
    responses: responses.rows
      .filter((p) => p.receiving_request_id === request.id)
      .map((p) => ({
        decision: p.decision,
        responder: { id: p.responder_id, fullName: p.full_name },
        responderName: p.responder_name,
        channel: p.channel,
        reason: p.reason,
        respondedAt: p.responded_at,
      })),
  }));
}

/** Filters: incidentId, facilityId (hospital inbox), statuses[]. */
export async function listReceivingRequests(
  tenantId,
  { incidentId, facilityId, statuses, limit = 500 } = {},
  db = pool,
) {
  const result = await db.query(
    `${SELECT}
      WHERE r.tenant_id = $1
        AND ($2::uuid IS NULL OR r.incident_id = $2)
        AND ($3::uuid IS NULL OR r.facility_id = $3)
        AND ($4::text[] IS NULL OR r.status = ANY($4))
      ORDER BY r.requested_at DESC, r.id LIMIT $5`,
    [tenantId, incidentId ?? null, facilityId ?? null, statuses ?? null, limit],
  );
  return shape(tenantId, many(result), db);
}

/** Lock the incident before the request when both are needed, to keep one lock order. */
export async function findReceivingRequestById(tenantId, requestId, { lock } = {}, db = pool) {
  const result = await db.query(`${SELECT} WHERE r.tenant_id = $1 AND r.id = $2 ${lockClause(lock, 'r')}`, [
    tenantId,
    requestId,
  ]);
  const [request] = await shape(tenantId, many(result), db);
  return request ?? null;
}

/** Returns null when an open (pending or accepted) request already exists for this incident and facility. */
export async function createReceivingRequest(data, db = pool) {
  return one(
    await db.query(
      `INSERT INTO receiving_requests (tenant_id, incident_id, facility_id, requested_by, expires_at)
       VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT (tenant_id, incident_id, facility_id) WHERE status IN ('pending','accepted') DO NOTHING
       RETURNING *`,
      [data.tenantId, data.incidentId, data.facilityId, data.requestedBy, data.expiresAt],
    ),
  );
}

/** Compare-and-set transition: only applies when the current status is one of `from`. Null otherwise. */
export async function transitionReceivingRequest(tenantId, requestId, { from, to }, db = pool) {
  return one(
    await db.query(
      `UPDATE receiving_requests
          SET status = $4,
              responded_at = CASE WHEN $4 IN ('accepted','declined','withdrawn') THEN clock_timestamp()
                                  ELSE responded_at END
        WHERE tenant_id = $1 AND id = $2 AND status = ANY($3::text[])
        RETURNING *`,
      [tenantId, requestId, from, to],
    ),
  );
}

export async function createReceivingResponse(response, db = pool) {
  return one(
    await db.query(
      `INSERT INTO receiving_responses (tenant_id, receiving_request_id, decision, responder_id, reason,
                                        responder_name, channel)
       VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING *`,
      [
        response.tenantId,
        response.receivingRequestId,
        response.decision,
        response.responderId,
        response.reason ?? null,
        response.responderName ?? null,
        response.channel ?? 'portal',
      ],
    ),
  );
}

/** Cancels the incident's open requests (optionally keeping one facility's). Returns the cancelled rows. */
export async function cancelOpenReceivingRequests(
  tenantId,
  incidentId,
  { exceptFacilityId } = {},
  db = pool,
) {
  return many(
    await db.query(
      `UPDATE receiving_requests SET status = 'cancelled'
        WHERE tenant_id = $1 AND incident_id = $2 AND status IN ('pending','accepted')
          AND ($3::uuid IS NULL OR facility_id <> $3)
        RETURNING *`,
      [tenantId, incidentId, exceptFacilityId ?? null],
    ),
  );
}

/**
 * Marks overdue pending requests expired. Omit `tenantId` only from the background expiry job
 * (system-wide); every returned row carries its tenantId for auditing.
 */
export async function expireDueReceivingRequests({ tenantId } = {}, db = pool) {
  const result = await db.query(
    `UPDATE receiving_requests SET status = 'expired'
      WHERE status = 'pending' AND expires_at <= clock_timestamp() AND ($1::uuid IS NULL OR tenant_id = $1)
      RETURNING *`,
    [tenantId ?? null],
  );
  return result.rows.map(camel);
}
