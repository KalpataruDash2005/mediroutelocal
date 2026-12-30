import { withTransaction } from '../config/database/postgres.js';
import { receiving } from '../repositories/postgres/index.js';
import { record } from './auditService.js';

/** Expires overdue pending requests (one tenant, or all from the background job) with audit events. */
export function expireDueRequests({ tenantId } = {}) {
  return withTransaction(async (db) => {
    const expired = await receiving.expireDueReceivingRequests({ tenantId }, db);
    for (const request of expired) {
      await record(
        { tenantId: request.tenantId },
        'receiving.expired',
        {
          incidentId: request.incidentId,
          targetType: 'receiving_request',
          targetId: request.id,
          details: { facilityId: request.facilityId },
        },
        db,
      );
    }
    return expired.length;
  });
}
