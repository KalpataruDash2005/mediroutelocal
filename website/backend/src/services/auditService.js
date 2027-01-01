import { audit } from '../repositories/postgres/index.js';

/** Records an action by the request's actor. Pass the transaction client of the change it describes. */
export function record(ctx, action, fields = {}, db = undefined) {
  return audit.createAuditEvent(
    {
      tenantId: ctx.tenantId,
      actorId: ctx.userId ?? null,
      actorRole: ctx.role ?? null,
      requestId: ctx.requestId ?? null,
      action,
      ...fields,
    },
    db,
  );
}

export const presentEvent = (event) => ({
  id: event.id,
  action: event.action,
  actor: event.actor,
  reason: event.reason,
  details: event.details,
  createdAt: event.createdAt,
  incidentId: event.incidentId,
  targetType: event.targetType,
  targetId: event.targetId,
});

export const listEvents = async (ctx, { limit }) =>
  (await audit.listAuditEvents(ctx.tenantId, { limit })).map(presentEvent);
