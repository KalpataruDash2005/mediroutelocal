export const isClosed = (status) => status === 'handed_over' || status === 'cancelled';

export const canEditIncident = (status) =>
  status === 'open' || status === 'awaiting_acceptance' || status === 'destination_confirmed';

/** Facilities with an accepted receiving request that are not already the destination. */
export function confirmableRequests(incident) {
  return incident.receivingRequests.filter(
    (request) => request.status === 'accepted' && request.facility.id !== incident.destination?.id
  );
}

export const hasOpenRequest = (incident, facilityId) =>
  incident.receivingRequests.some(
    (request) =>
      request.facility.id === facilityId && ['pending', 'accepted'].includes(request.status)
  );

/** A message from the driver, which says nothing about the destination itself. */
export const isDriverAlert = (alert) => Boolean(alert.code?.startsWith('DRIVER_'));

/**
 * A destination counts as confirmed only while the hospital's acceptance stands and no alert is
 * raised. The incident status alone is not enough: it stays `destination_confirmed` after the
 * hospital withdraws.
 */
export function destinationStands(incident) {
  const id = incident?.destination?.id;
  if (!id || incident.alerts.some((alert) => !isDriverAlert(alert))) return false;
  return incident.receivingRequests.some(
    (request) => request.facility.id === id && request.status === 'accepted'
  );
}

/** Status text for a full incident, or a list summary (which has no `alerts`). */
export function statusLabel(incident) {
  if (incident.status !== 'destination_confirmed') return null;
  const stands = incident.alerts ? destinationStands(incident) : !incident.destinationAtRisk;
  return stands ? null : 'Destination NOT confirmed: review alert';
}
