import { CLOSED_INCIDENT_STATUSES } from '../models/constants.js';
import { audit, facilities, incidents, receiving } from '../repositories/postgres/index.js';

const DRIVER_ALERTS = {
  'incident.driver_obstruction': ['DRIVER_OBSTRUCTION', 'The driver reported an obstruction.'],
  'incident.driver_contact_request': ['DRIVER_CONTACT_REQUEST', 'The driver asks control to make contact.'],
};

/** Current warnings for one incident that is not closed. */
export function alertsOf({ incident, facility, requirements, requests, reports = [] }) {
  const alerts = [];
  const add = (code, message) => alerts.push({ code, message });
  // One alert per kind, with the latest note.
  for (const [action, [code, message]] of Object.entries(DRIVER_ALERTS)) {
    const latest = reports.findLast((r) => r.action === action);
    if (latest) add(code, latest.reason ? `${message} "${latest.reason}"` : message);
  }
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
    if (CLOSED_INCIDENT_STATUSES.includes(incident.status)) continue;
    const requests = await receiving.listReceivingRequests(tenantId, { incidentId: incident.id });
    const requirements = await incidents.listRequirements(tenantId, incident.id);
    const facility = incident.selectedFacilityId
      ? await facilities.findFacilityById(tenantId, incident.selectedFacilityId)
      : null;
    const reports = await audit.listOpenDriverReports(tenantId, incident.id);
    result.set(incident.id, alertsOf({ incident, facility, requirements, requests, reports }));
  }
  return result;
}
