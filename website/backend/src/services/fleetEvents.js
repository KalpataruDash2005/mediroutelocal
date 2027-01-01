import { EventEmitter } from 'node:events';

const emitter = new EventEmitter();
emitter.setMaxListeners(200);

/**
 * Emits a tenant-scoped live fleet event to connected Organization Admin SSE streams.
 * @param {string} tenantId
 * @param {string} type - e.g. 'gps_updated' | 'trip_started' | 'trip_ended' | 'rerouted' | 'incident_reported' | 'network_updated'
 * @param {object} payload
 */
export function emitFleetEvent(tenantId, type, payload = {}) {
  if (!tenantId) return;
  emitter.emit(`tenant:${tenantId}`, {
    type,
    at: new Date().toISOString(),
    ...payload,
  });
}

export function subscribeFleetEvents(tenantId, listener) {
  const channel = `tenant:${tenantId}`;
  emitter.on(channel, listener);
  return () => emitter.off(channel, listener);
}
