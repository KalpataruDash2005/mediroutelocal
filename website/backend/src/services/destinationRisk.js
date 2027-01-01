import { incidents } from '../repositories/postgres/index.js';
import { record } from './auditService.js';

/**
 * Writes an audit event for each active incident whose confirmed destination is `facilityId` and for which
 * `problemOf(incident)` names a danger. Run in the transaction of the change that caused it.
 */
export async function auditDestinationRisk(ctx, facilityId, problemOf, db) {
  const active = await incidents.listIncidents(ctx.tenantId, { status: 'active', limit: 1000 }, db);
  for (const incident of active) {
    if (incident.status !== 'destination_confirmed' || incident.selectedFacilityId !== facilityId) continue;
    const problem = await problemOf(incident);
    if (!problem) continue;
    await record(
      ctx,
      'incident.destination_at_risk',
      { incidentId: incident.id, targetType: 'facility', targetId: facilityId, details: { problem } },
      db,
    );
  }
}
