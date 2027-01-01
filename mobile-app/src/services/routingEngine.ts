import {
  getCachedAuthToken,
  getSavedServerUrl,
  validateServerUrl,
  type LocalReport,
} from '@/services/localStore';

export interface LatLon {
  latitude: number;
  longitude: number;
}

export interface RouteOption {
  id: string;
  label: string;
  provider?: 'mediroute' | 'valhalla' | 'osrm' | 'offline';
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
 * Decodes a Valhalla encoded polyline (precision 6 by default: 1e6).
 */
export function decodePolyline6(encoded: string, precision = 6): [number, number][] {
  if (!encoded) return [];
  const factor = Math.pow(10, precision);
  const coords: [number, number][] = [];
  let index = 0;
  let lat = 0;
  let lon = 0;

  while (index < encoded.length) {
    let shift = 0;
    let result = 0;
    let byte = 0;
    do {
      byte = encoded.charCodeAt(index++) - 63;
      result |= (byte & 0x1f) << shift;
      shift += 5;
    } while (byte >= 0x20 && index < encoded.length);
    const dLat = result & 1 ? ~(result >> 1) : result >> 1;
    lat += dLat;

    shift = 0;
    result = 0;
    do {
      byte = encoded.charCodeAt(index++) - 63;
      result |= (byte & 0x1f) << shift;
      shift += 5;
    } while (byte >= 0x20 && index < encoded.length);
    const dLon = result & 1 ? ~(result >> 1) : result >> 1;
    lon += dLon;

    coords.push([lat / factor, lon / factor]);
  }
  return coords;
}

function parseValhallaTrip(
  trip: any,
  idx: number,
  destinationName: string,
  reports: LocalReport[],
  provider: 'mediroute' | 'valhalla',
): RouteOption | null {
  const legs = Array.isArray(trip?.legs) ? trip.legs : [];
  if (!legs.length) return null;

  const coords: [number, number][] = [];
  const maneuvers: { instruction: string; distanceM: number; location: [number, number] }[] = [];

  for (const leg of legs) {
    const legCoords = decodePolyline6(leg?.shape || '', 6);
    for (const pt of legCoords) {
      coords.push(pt);
    }
    const legManeuvers = Array.isArray(leg?.maneuvers) ? leg.maneuvers : [];
    for (const m of legManeuvers) {
      const beginIdx = typeof m.begin_shape_index === 'number' ? m.begin_shape_index : 0;
      const loc = legCoords[beginIdx] ?? legCoords[0] ?? [0, 0];
      maneuvers.push({
        instruction: m.instruction || `Head toward ${destinationName}`,
        distanceM: Math.round((m.length || 0) * 1000),
        location: loc,
      });
    }
  }

  if (coords.length < 2) return null;
  const hit = routeHitsObstacle(coords, reports);
  const summary = trip?.summary || {};
  return {
    id: `route-${provider}-${idx}-${Date.now()}`,
    label: idx === 0 ? 'Fastest' : `Alt ${idx}`,
    provider,
    coords,
    distanceKm: Number(summary.length ?? 0),
    durationSeconds: Math.max(1, Math.round(summary.time ?? 0)),
    firstInstruction: maneuvers[0]?.instruction || `Head toward ${destinationName}`,
    maneuvers,
    hasObstacle: Boolean(hit),
  };
}

function sortClearFirst(options: RouteOption[]): RouteOption[] {
  return options.sort((a, b) => {
    if (a.hasObstacle !== b.hasObstacle) return a.hasObstacle ? 1 : -1;
    return a.durationSeconds - b.durationSeconds;
  });
}

async function tryMediRouteServerRoute(
  origin: LatLon,
  destination: LatLon,
  destinationName: string,
  reports: LocalReport[],
): Promise<RouteOption[] | null> {
  try {
    const rawUrl = await getSavedServerUrl();
    if (!rawUrl) return null;
    const base = validateServerUrl(rawUrl);
    if (!base) return null;

    const token = await getCachedAuthToken();
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (token) headers.Authorization = `Bearer ${token}`;

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 5000);
    const res = await fetch(`${base}/v1/nav/route`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ origin, destination, vehicleType: 'ambulance' }),
      signal: controller.signal,
    }).finally(() => clearTimeout(timer));

    if (!res.ok) return null;
    const payload = await res.json();
    const data = payload?.data ?? payload;

    // Support either Valhalla-shaped trip or MediRoute RoutePlan geometry
    if (data?.trip?.legs) {
      const primary = parseValhallaTrip(data.trip, 0, destinationName, reports, 'mediroute');
      const alts: RouteOption[] = [];
      if (primary) alts.push(primary);
      if (Array.isArray(data.alternates)) {
        data.alternates.forEach((alt: any, i: number) => {
          const parsed = parseValhallaTrip(alt?.trip ?? alt, i + 1, destinationName, reports, 'mediroute');
          if (parsed) alts.push(parsed);
        });
      }
      if (alts.length > 0) return sortClearFirst(alts);
    }

    if (Array.isArray(data?.geometry) && data.geometry.length >= 2) {
      const coords = data.geometry as [number, number][];
      const maneuvers = Array.isArray(data.maneuvers)
        ? data.maneuvers.map((m: any) => ({
            instruction: m.instruction || `Head toward ${destinationName}`,
            distanceM: Math.round((m.lengthKm || 0) * 1000),
            location: coords[0],
          }))
        : [];
      const hit = routeHitsObstacle(coords, reports);
      return [
        {
          id: `route-mr-0-${Date.now()}`,
          label: 'Fastest',
          provider: 'mediroute',
          coords,
          distanceKm: Number(data.distanceKm ?? 0),
          durationSeconds: Math.max(1, Math.round(data.durationSeconds ?? 60)),
          firstInstruction: maneuvers[0]?.instruction || `Head toward ${destinationName}`,
          maneuvers,
          hasObstacle: Boolean(hit),
        },
      ];
    }
  } catch {
    // Fall through to public Valhalla
  }
  return null;
}

async function tryPublicValhallaRoute(
  origin: LatLon,
  destination: LatLon,
  destinationName: string,
  reports: LocalReport[],
): Promise<RouteOption[] | null> {
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 8000);
    const res = await fetch('https://valhalla1.openstreetmap.de/route', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        locations: [
          { lat: origin.latitude, lon: origin.longitude },
          { lat: destination.latitude, lon: destination.longitude },
        ],
        costing: 'auto',
        alternates: 2,
        directions_options: { units: 'kilometers' },
      }),
      signal: controller.signal,
    }).finally(() => clearTimeout(timer));

    if (!res.ok) return null;
    const data = await res.json();
    const options: RouteOption[] = [];

    if (data?.trip) {
      const primary = parseValhallaTrip(data.trip, 0, destinationName, reports, 'valhalla');
      if (primary) options.push(primary);
    }
    if (Array.isArray(data?.alternates)) {
      data.alternates.forEach((alt: any, idx: number) => {
        const parsed = parseValhallaTrip(
          alt?.trip ?? alt,
          idx + 1,
          destinationName,
          reports,
          'valhalla',
        );
        if (parsed) options.push(parsed);
      });
    }

    if (options.length > 0) return sortClearFirst(options);
  } catch {
    // Fall through to OSRM
  }
  return null;
}

/**
 * Computes primary + alternative routes:
 * 1) MediRoute Server (/v1/nav/route) if configured
 * 2) Public Valhalla API (valhalla1.openstreetmap.de/route) with polyline6 decoding
 * 3) OSRM fallback
 * 4) Offline straight-line fallback
 * Flags any route intersecting reported road hurdles/obstacles.
 */
export async function computeRoutes(
  origin: LatLon,
  destination: LatLon,
  destinationName: string,
  reports: LocalReport[],
): Promise<RouteOption[]> {
  const serverRoutes = await tryMediRouteServerRoute(
    origin,
    destination,
    destinationName,
    reports,
  );
  if (serverRoutes && serverRoutes.length > 0) {
    return serverRoutes;
  }

  const valhallaRoutes = await tryPublicValhallaRoute(
    origin,
    destination,
    destinationName,
    reports,
  );
  if (valhallaRoutes && valhallaRoutes.length > 0) {
    return valhallaRoutes;
  }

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
          id: `route-osrm-${idx}-${Date.now()}`,
          label: idx === 0 ? 'Fastest' : `Alt ${idx}`,
          provider: 'osrm',
          coords,
          distanceKm: (r.distance || 0) / 1000,
          durationSeconds: Math.round(r.duration || 0),
          firstInstruction: maneuvers[0]?.instruction || `Head toward ${destinationName}`,
          maneuvers,
          hasObstacle: Boolean(hit),
        };
      });

      return sortClearFirst(options);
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
      provider: 'offline',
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
