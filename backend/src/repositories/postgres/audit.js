import { pool } from '../../config/database/postgres.js';
import { many, one } from './sql.js';

/** Write audit rows with the same transaction client as the action they record. */
export async function createAuditEvent(event, db = pool) {
  return one(
    await db.query(
      `INSERT INTO audit_events (tenant_id, actor_id, actor_role, action, incident_id, target_type, target_id,
                                 reason, details, request_id)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10) RETURNING id, created_at`,
      [
        event.tenantId,
        event.actorId ?? null,
        event.actorRole ?? null,
        event.action,
        event.incidentId ?? null,
        event.targetType ?? null,
        event.targetId ?? null,
        event.reason ?? null,
        JSON.stringify(event.details ?? {}),
        event.requestId ?? null,
      ],
    ),
  );
}

const SELECT = `
  SELECT e.id, e.action, e.reason, e.details, e.created_at, e.incident_id, e.target_type, e.target_id,
         e.actor_id, e.actor_role, u.full_name
    FROM audit_events e
    LEFT JOIN users u ON u.tenant_id = e.tenant_id AND u.id = e.actor_id`;

const shape = ({ actorId, actorRole, fullName, ...event }) => ({
  ...event,
  actor: actorId ? { id: actorId, fullName, role: actorRole } : null,
});

/** Oldest first. */
export async function listIncidentTimeline(tenantId, incidentId, db = pool) {
  const result = await db.query(
    `${SELECT} WHERE e.tenant_id = $1 AND e.incident_id = $2 ORDER BY e.created_at, e.seq`,
    [tenantId, incidentId],
  );
  return many(result).map(shape);
}

/** Driver reports made since the last acknowledgement, oldest first. */
export async function listOpenDriverReports(tenantId, incidentId, db = pool) {
  const result = await db.query(
    `SELECT action, reason, created_at FROM audit_events
      WHERE tenant_id = $1 AND incident_id = $2
        AND action IN ('incident.driver_obstruction', 'incident.driver_contact_request')
        AND seq > COALESCE((SELECT max(seq) FROM audit_events
                             WHERE tenant_id = $1 AND incident_id = $2
                               AND action = 'incident.driver_reports_acknowledged'), 0)
      ORDER BY seq`,
    [tenantId, incidentId],
  );
  return many(result);
}

/** Newest first. */
export async function listAuditEvents(tenantId, { limit = 100 } = {}, db = pool) {
  const result = await db.query(
    `${SELECT} WHERE e.tenant_id = $1 ORDER BY e.created_at DESC, e.seq DESC LIMIT $2`,
    [tenantId, limit],
  );
  return many(result).map(shape);
}
