import type { LocalReport } from '@/services/localStore';

export interface LatLon {
  latitude: number;
  longitude: number;
}

export interface RouteOption {
  id: string;
  label: string;
  coords: [number, number][]; // [lat, lon]
  distanceKm: number;
  durationSeconds: number;
  firstInstruction: string;
  maneuvers: { instruction: string; distanceM: number; location: [number, number] }[];
  hasObstacle: boolean;
}

export function haversineKm(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const R = 6371;
  const dLat = ((lat2 - lat1) * Math.PI) / 180;
  const dLon = ((lon2 - lon1) * Math.PI) / 180;
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos((lat1 * Math.PI) / 180) *
      Math.cos((lat2 * Math.PI) / 180) *
      Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

export function minDistanceToRouteMeters(
  point: LatLon,
  coords: [number, number][],
): number {
  if (!coords.length) return 0;
  let minKm = Infinity;
  // Sample every point (or stride for very long routes)
  const step = coords.length > 400 ? Math.ceil(coords.length / 400) : 1;
  for (let i = 0; i < coords.length; i += step) {
    const d = haversineKm(point.latitude, point.longitude, coords[i][0], coords[i][1]);
    if (d < minKm) minKm = d;
  }
  return minKm * 1000;
}

export function routeHitsObstacle(
  coords: [number, number][],
  reports: LocalReport[],
  thresholdMeters = 120,
): LocalReport | null {
  for (const r of reports) {
    const distM = minDistanceToRouteMeters(
      { latitude: r.latitude, longitude: r.longitude },
      coords,
    );
    if (distM <= thresholdMeters) return r;
  }
  return null;
}

/**
 * Fetches primary + alternative routes from OSRM (or falls back to offline straight-line)
 * and flags any route that intersects reported road hurdles/obstacles.
 */
export async function computeRoutes(
  origin: LatLon,
  destination: LatLon,
  destinationName: string,
  reports: LocalReport[],
): Promise<RouteOption[]> {
  try {
    const url =
      `https://router.project-osrm.org/route/v1/driving/` +
      `${origin.longitude},${origin.latitude};${destination.longitude},${destination.latitude}` +
      `?overview=full&geometries=geojson&steps=true&alternatives=3`;

    const res = await fetch(url);
    const data = await res.json();
    const rawRoutes = Array.isArray(data?.routes) ? data.routes : [];

    if (rawRoutes.length > 0) {
      const options: RouteOption[] = rawRoutes.map((r: any, idx: number) => {
        const coords: [number, number][] = (r.geometry?.coordinates || []).map(
          ([lon, lat]: [number, number]) => [lat, lon],
        );
        const steps = r.legs?.[0]?.steps || [];
        const maneuvers = steps.map((s: any) => ({
          instruction:
            s.maneuver?.type === 'arrive'
              ? `Arrive at ${destinationName}`
              : `${s.maneuver?.modifier ? `${s.maneuver.type} ${s.maneuver.modifier}` : s.maneuver?.type || 'Continue'}${s.name ? ` onto ${s.name}` : ''}`.trim(),
          distanceM: Math.round(s.distance || 0),
          location: [
            s.maneuver?.location?.[1] ?? origin.latitude,
            s.maneuver?.location?.[0] ?? origin.longitude,
          ] as [number, number],
        }));
        const hit = routeHitsObstacle(coords, reports);
        return {
          id: `route-${idx}-${Date.now()}`,
          label: idx === 0 ? 'Fastest' : `Alt ${idx}`,
          coords,
          distanceKm: (r.distance || 0) / 1000,
          durationSeconds: Math.round(r.duration || 0),
          firstInstruction: maneuvers[0]?.instruction || `Head toward ${destinationName}`,
          maneuvers,
          hasObstacle: Boolean(hit),
        };
      });

      // Prefer clear (obstacle-free) routes first
      options.sort((a, b) => {
        if (a.hasObstacle !== b.hasObstacle) return a.hasObstacle ? 1 : -1;
        return a.durationSeconds - b.durationSeconds;
      });
      return options;
    }
  } catch {
    // Offline fallback below
  }

  const distKm = haversineKm(
    origin.latitude,
    origin.longitude,
    destination.latitude,
    destination.longitude,
  );
  return [
    {
      id: `route-offline-${Date.now()}`,
      label: 'Direct',
      coords: [
        [origin.latitude, origin.longitude],
        [destination.latitude, destination.longitude],
      ],
      distanceKm: distKm,
      durationSeconds: Math.max(60, Math.round((distKm / 38) * 3600)),
      firstInstruction: `Head toward ${destinationName}`,
      maneuvers: [],
      hasObstacle: false,
    },
  ];
}
