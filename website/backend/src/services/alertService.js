import { facilities, incidents, receiving } from '../repositories/postgres/index.js';

/** Current warnings for one active incident. */
export function alertsOf({ incident, facility, requirements, requests }) {
  const alerts = [];
  const add = (code, message) => alerts.push({ code, message });
  if (incident.status === 'awaiting_acceptance') {
    if (!requests.some((r) => r.status === 'pending' || r.status === 'accepted')) {
      add('NO_OPEN_REQUESTS', 'No receiving request is open. Ask another facility.');
    }
    return alerts;
  }
  if (incident.status !== 'destination_confirmed' || !facility) return alerts;
  const name = facility.name;
  if (incident.destinationRequestStatus === 'withdrawn') {
    add('DESTINATION_WITHDRAWN', `${name} withdrew its acceptance. Choose another destination.`);
  }
  if (facility.latestStatus?.status === 'not_accepting') {
    add('DESTINATION_NOT_ACCEPTING', `${name} now reports that it is not accepting.`);
  }
  if (!facility.isActive) add('DESTINATION_INACTIVE', `${name} has been marked inactive.`);
  const statuses = new Map(facility.capabilities.map((c) => [c.code, c.status]));
  if (requirements.some((r) => statuses.get(r.code) !== 'available')) {
    add('DESTINATION_CAPABILITY_UNAVAILABLE', `${name} no longer reports every required capability.`);
  }
  // Both timestamps come from the database clock.
  const accepted = requests.find((r) => r.facility.id === facility.id && r.status === 'accepted');
  if (accepted && requirements.some((r) => r.enteredAt > accepted.respondedAt)) {
    add('REQUIREMENTS_CHANGED', `Requirements changed after ${name} accepted. Inform the facility.`);
  }
  return alerts;
}

/** Alerts per incident id for a list of incident rows. */
export async function alertsFor(tenantId, rows) {
  const result = new Map();
  for (const incident of rows) {
    if (incident.status !== 'awaiting_acceptance' && incident.status !== 'destination_confirmed') continue;
    const requests = await receiving.listReceivingRequests(tenantId, { incidentId: incident.id });
    const requirements = await incidents.listRequirements(tenantId, incident.id);
    const facility = incident.selectedFacilityId
      ? await facilities.findFacilityById(tenantId, incident.selectedFacilityId)
      : null;
    result.set(incident.id, alertsOf({ incident, facility, requirements, requests }));
  }
  return result;
}
