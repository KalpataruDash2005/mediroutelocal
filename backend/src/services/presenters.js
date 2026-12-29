/** Contract `Request`; internal columns are dropped. */
export const presentRequest = (r) => ({
  id: r.id,
  incidentId: r.incidentId,
  incidentReference: r.incidentReference,
  facility: r.facility,
  status: r.status,
  requiredCapabilities: r.requiredCapabilities,
  requestedAt: r.requestedAt,
  expiresAt: r.expiresAt,
  respondedAt: r.respondedAt,
  responses: r.responses,
});

export function presentSummary(incident, alerts = []) {
  return {
    id: incident.id,
    reference: incident.reference,
    status: incident.status,
    pickupLatitude: incident.pickupLatitude,
    pickupLongitude: incident.pickupLongitude,
    pickupDescription: incident.pickupDescription,
    occurredAt: incident.occurredAt,
    ambulance: incident.ambulanceId
      ? { id: incident.ambulanceId, callSign: incident.ambulanceCallSign }
      : null,
    destination: incident.selectedFacilityId
      ? { id: incident.selectedFacilityId, name: incident.destinationName }
      : null,
    version: incident.version,
    isSynthetic: incident.isSynthetic,
    hasAlert: alerts.length > 0,
    // Driver reports are alerts too, but say nothing about whether the destination still stands.
    destinationAtRisk: alerts.some((a) => !a.code.startsWith('DRIVER_')),
  };
}
