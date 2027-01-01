import { pool } from '../../config/database/postgres.js';
import { many, one } from './sql.js';

export async function createDestinationDecision(d, db = pool) {
  return one(
    await db.query(
      `INSERT INTO destination_decisions (tenant_id, incident_id, facility_id, previous_facility_id, decision_type,
         confirmed_by, reason, receiving_request_id, optimization_run_id, distance_km, eta_minutes,
         route_provider, route_data_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13) RETURNING *`,
      [
        d.tenantId,
        d.incidentId,
        d.facilityId,
        d.previousFacilityId ?? null,
        d.decisionType,
        d.confirmedBy,
        d.reason ?? null,
        d.receivingRequestId,
        d.optimizationRunId ?? null,
        d.distanceKm ?? null,
        d.etaMinutes ?? null,
        d.routeProvider ?? null,
        d.routeDataAt ?? null,
      ],
    ),
  );
}

export async function listDestinationDecisions(tenantId, incidentId, db = pool) {
  const result = await db.query(
    `SELECT d.*, f.name AS facility_name, p.name AS previous_facility_name, u.full_name AS confirmer_name
       FROM destination_decisions d
       JOIN facilities f ON f.tenant_id = d.tenant_id AND f.id = d.facility_id
       LEFT JOIN facilities p ON p.tenant_id = d.tenant_id AND p.id = d.previous_facility_id
       JOIN users u ON u.tenant_id = d.tenant_id AND u.id = d.confirmed_by
      WHERE d.tenant_id = $1 AND d.incident_id = $2 ORDER BY d.confirmed_at`,
    [tenantId, incidentId],
  );
  return many(result).map(
    ({
      facilityId,
      facilityName,
      previousFacilityId,
      previousFacilityName,
      confirmedBy,
      confirmerName,
      ...d
    }) => ({
      ...d,
      facility: { id: facilityId, name: facilityName },
      previousFacility: previousFacilityId ? { id: previousFacilityId, name: previousFacilityName } : null,
      confirmedBy: { id: confirmedBy, fullName: confirmerName },
    }),
  );
}
