import { ambulances, destinations } from '../repositories/postgres/index.js';

/**
 * Where a route starts, for ranking, confirmation and the driver map alike: the pickup, or the
 * ambulance's position once one has been recorded since the destination was first confirmed.
 */
export async function routeOrigin(tenantId, incident) {
  if (incident.selectedFacilityId && incident.ambulanceId) {
    const [ambulance, decisions] = await Promise.all([
      ambulances.findAmbulanceById(tenantId, incident.ambulanceId),
      destinations.listDestinationDecisions(tenantId, incident.id),
    ]);
    const confirmedAt = Math.min(...decisions.map((d) => d.confirmedAt.getTime()));
    const location = ambulance?.location;
    if (location && location.recordedAt.getTime() >= confirmedAt) {
      const { latitude, longitude, source, recordedAt } = location;
      return {
        latitude,
        longitude,
        note: `Route starts at the ambulance position (${source}) recorded at ${recordedAt.toISOString()}.`,
      };
    }
  }
  return {
    latitude: incident.pickupLatitude,
    longitude: incident.pickupLongitude,
    note: 'Route starts at the incident pickup location.',
  };
}
