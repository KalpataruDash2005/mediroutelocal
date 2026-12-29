import { POSITION_MAX_AGE_MS } from '../constants/index.js';
import { ambulances } from '../repositories/postgres/index.js';

/** The ambulance's last position and whether it is recent enough to route from; null if none. */
export async function ambulancePosition(tenantId, incident, now = Date.now()) {
  if (!incident.ambulanceId) return null;
  const ambulance = await ambulances.findAmbulanceById(tenantId, incident.ambulanceId);
  const location = ambulance?.location;
  if (!location) return null;
  const { latitude, longitude, source, recordedAt } = location;
  const ageMs = now - recordedAt.getTime();
  return { latitude, longitude, source, recordedAt, ageMs, stale: ageMs > POSITION_MAX_AGE_MS };
}

/**
 * Where a route to a hospital starts, for ranking, confirmation and the driver map alike: the
 * pickup, or the ambulance's recent position once the patient is on board.
 */
export async function routeOrigin(tenantId, incident) {
  const pickup = {
    latitude: incident.pickupLatitude,
    longitude: incident.pickupLongitude,
    note: 'Route starts at the incident pickup location.',
    positionStale: false,
  };
  if (!incident.patientOnBoardAt) return pickup;
  const position = await ambulancePosition(tenantId, incident);
  if (!position) return pickup;
  if (position.stale) {
    const minutes = Math.round(position.ageMs / 60_000);
    return {
      ...pickup,
      note: `The ambulance position is ${minutes} min old and was not used. ${pickup.note}`,
      positionStale: true,
    };
  }
  const { latitude, longitude, source, recordedAt } = position;
  return {
    latitude,
    longitude,
    note: `Route starts at the ambulance position (${source}) recorded at ${recordedAt.toISOString()}.`,
    positionStale: false,
  };
}
