import { facilities } from '../repositories/postgres/index.js';
import { getCachedRoute, setCachedRoute } from '../repositories/redis/routeCache.js';
import { conflict, notFound } from '../utils/errors.js';
import { assertActive, requireIncident } from './incidentService.js';
import { routeOrigin } from './routeOrigin.js';
import { fetchRoute } from './routingClient.js';

/** Route from the shared origin to the confirmed destination. */
export async function routeToDestination(ctx, incidentId) {
  const incident = await requireIncident(ctx, incidentId);
  assertActive(incident);
  if (!incident.selectedFacilityId) throw conflict('No destination has been confirmed yet.');
  const facility = await facilities.findFacilityById(ctx.tenantId, incident.selectedFacilityId);
  if (!facility) throw notFound('Facility');
  const from = await routeOrigin(ctx.tenantId, incident);
  const origin = { latitude: from.latitude, longitude: from.longitude };
  const to = { latitude: facility.latitude, longitude: facility.longitude };

  let route = await getCachedRoute(origin, to);
  if (!route) {
    route = await fetchRoute(origin, to);
    // A straight line is not cached, so the road route returns as soon as the server does.
    if (route.source === 'osrm') await setCachedRoute(origin, to, route);
  }
  return { ...route, facilityId: facility.id };
}
