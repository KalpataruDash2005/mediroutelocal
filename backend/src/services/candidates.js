import { fetchRoadFigures, ROAD_SOURCE } from './routingClient.js';

/** Maps a PostgreSQL facility row onto the optimizer's candidate (no patient data). */
export const toCandidate = (facility, receivingStatus) => ({
  facilityId: facility.id,
  name: facility.name.slice(0, 300),
  location: { latitude: facility.latitude, longitude: facility.longitude },
  capabilities: facility.capabilities.map(({ code, status, updatedAt }) => ({ code, status, updatedAt })),
  operationalStatus: facility.latestStatus
    ? {
        status: facility.latestStatus.status,
        reportedAt: facility.latestStatus.reportedAt,
        source: facility.latestStatus.source.slice(0, 200),
      }
    : null,
  receivingStatus,
});

/** Adds road figures to an optimizer request; unchanged (straight-line ranking) when unavailable. */
export async function withRoadFigures(request) {
  const figures = await fetchRoadFigures(
    request.origin,
    request.candidates.map((c) => c.location),
  );
  if (!figures) return request;
  return {
    ...request,
    roadSource: ROAD_SOURCE,
    candidates: request.candidates.map((c, i) => ({ ...c, road: figures[i] })),
  };
}
