import * as fleetRepo from '../repositories/postgres/fleet.js';
import { addAmbulanceLocation } from '../repositories/postgres/ambulances.js';
import { pool } from '../config/database/postgres.js';
import { notFound } from '../utils/errors.js';
import { emitFleetEvent } from './fleetEvents.js';
import {
  DEFAULT_CONSUMPTION_L_PER_100KM,
  buildRouteEfficiency,
  calculateEstimatedFuel,
} from './nav/fuelCalculator.js';
import { lineMetres, metres, nearestOnLine } from './nav/geo.js';

const GPS_LIVE_SECONDS = 30;
const GPS_STALE_SECONDS = 120;

export function classifyGpsFreshness(recordedAt, nowMs = Date.now()) {
  if (!recordedAt) return { freshness: 'unavailable', ageSeconds: null };
  const ageSeconds = Math.max(0, Math.round((nowMs - new Date(recordedAt).getTime()) / 1000));
  if (ageSeconds <= GPS_LIVE_SECONDS) return { freshness: 'live', ageSeconds };
  if (ageSeconds <= GPS_STALE_SECONDS) return { freshness: 'stale', ageSeconds };
  return { freshness: 'unavailable', ageSeconds };
}

function shapeTripSummary(trip, fallbackConsumption) {
  const state = trip.state ?? {};
  const route = state.route ?? {};
  const totalDistanceKm = Number(route.distanceKm) || 0;
  const consumption =
    Number(trip.fuelConsumptionLPer100km) ||
    Number(trip.vehicleFuelConsumption) ||
    Number(fallbackConsumption) ||
    DEFAULT_CONSUMPTION_L_PER_100KM;

  // Distance travelled comes from genuine recorded GPS accumulation on the trip
  let distanceTravelledKm = Number(trip.distanceTravelledKm) || 0;
  let remainingDistanceKm = totalDistanceKm;

  if (trip.status === 'active' && state.last && Array.isArray(route.geometry) && route.geometry.length >= 2) {
    const nearest = nearestOnLine(state.last, route.geometry);
    const remainingLine = [
      [state.last.latitude, state.last.longitude],
      ...route.geometry.slice(nearest.segment + 1),
    ];
    remainingDistanceKm = Math.round((lineMetres(remainingLine) / 1000) * 100) / 100;
    if (distanceTravelledKm === 0 && totalDistanceKm > remainingDistanceKm) {
      distanceTravelledKm = Math.round((totalDistanceKm - remainingDistanceKm) * 100) / 100;
    }
  } else if (trip.status === 'ended') {
    remainingDistanceKm = 0;
  }

  const fuel = calculateEstimatedFuel({
    distanceTravelledKm,
    consumptionLPer100Km: consumption,
  });

  const efficiency = buildRouteEfficiency({
    currentRoute: route,
    alternativeRoute: route.alternativeRoute ?? null,
    reroutes: state.reroutes ?? 0,
    rerouteHistory: state.rerouteHistory ?? [],
    consumptionLPer100Km: consumption,
  });

  return {
    tripId: trip.id,
    ambulanceId: trip.ambulanceId,
    ambulanceDisplayName: trip.ambulanceDisplayName ?? trip.ambulanceCallSign ?? null,
    driverUserId: trip.driverUserId,
    driverName: trip.driverName ?? null,
    status: trip.status,
    origin: trip.origin,
    destination: trip.destination,
    route: {
      distanceKm: totalDistanceKm,
      durationSeconds: route.durationSeconds ?? 0,
      geometry: route.geometry ?? [],
      steps: route.steps ?? [],
      blocksIgnored: Boolean(route.blocksIgnored),
    },
    distanceTravelledKm: Math.round(distanceTravelledKm * 100) / 100,
    remainingDistanceKm: Math.max(0, Math.round(remainingDistanceKm * 100) / 100),
    etaSeconds: route.durationSeconds ?? 0,
    etaSeverity: state.etaSeverity ?? 'normal',
    etaDiffSeconds: state.etaDiffSeconds ?? 0,
    deviations: state.deviations ?? 0,
    reroutes: state.reroutes ?? 0,
    rerouteHistory: state.rerouteHistory ?? [],
    offer: state.offer ?? null,
    risk: state.risk ?? { level: 'low', nearbyIncidents: 0 },
    logs: state.logs ?? [],
    fuel,
    efficiency,
    lastPosition: state.last
      ? { latitude: state.last.latitude, longitude: state.last.longitude, at: state.last.at }
      : null,
    createdAt: trip.createdAt,
    updatedAt: trip.updatedAt,
  };
}

function shapeAmbulance(amb, activeTripRow, allAmbulanceTrips, incidents, nowMs = Date.now()) {
  const gpsStatus = classifyGpsFreshness(amb.gpsRecordedAt, nowMs);
  const consumption = Number(amb.fuelConsumptionLPer100km) || DEFAULT_CONSUMPTION_L_PER_100KM;
  const activeTrip = activeTripRow ? shapeTripSummary(activeTripRow, consumption) : null;
  const completedTrips = allAmbulanceTrips.filter((t) => t.status === 'ended');

  const totalFuelConsumedLitres =
    Math.round(
      allAmbulanceTrips.reduce((sum, t) => sum + shapeTripSummary(t, consumption).fuel.estimatedFuelLitres, 0) * 1000,
    ) / 1000;

  const reportedIncidents = incidents.filter((inc) => inc.ambulanceId === amb.id);

  let operationalStatus = 'idle';
  if (amb.networkStatus === 'offline' || (gpsStatus.freshness === 'unavailable' && !activeTrip)) {
    operationalStatus = 'offline';
  } else if (activeTrip) {
    operationalStatus = 'active';
  }

  return {
    id: amb.id,
    callSign: amb.callSign,
    displayName: amb.displayName ?? amb.callSign,
    vehicleType: amb.vehicleType,
    vehicleStatus: amb.vehicleStatus,
    operationalStatus,
    fuelConsumptionLPer100km: consumption,
    networkStatus: amb.networkStatus,
    lastSeenAt: amb.lastSeenAt,
    assignedDriver: amb.assignedDriverId
      ? { id: amb.assignedDriverId, fullName: amb.driverName, email: amb.driverEmail }
      : null,
    gps: {
      latitude: amb.gpsLatitude ?? null,
      longitude: amb.gpsLongitude ?? null,
      source: amb.gpsSource ?? null,
      recordedAt: amb.gpsRecordedAt ?? null,
      accuracyM: amb.gpsAccuracyM ?? null,
      speedKph: amb.gpsSpeedKph ?? null,
      headingDeg: amb.gpsHeadingDeg ?? null,
      freshness: gpsStatus.freshness,
      ageSeconds: gpsStatus.ageSeconds,
    },
    activeTrip,
    completedTripsCount: completedTrips.length,
    totalFuelConsumedLitres,
    reportedIncidents,
    hasRouteDeviation: Boolean(activeTrip && activeTrip.deviations > 0),
    hasIncidentReported: reportedIncidents.length > 0,
  };
}

export async function getFleetOverview(tenantId) {
  const nowMs = Date.now();
  const [organization, ambulanceRows, tripRows, incidentRows] = await Promise.all([
    fleetRepo.getTenantInfo(tenantId),
    fleetRepo.listFleetAmbulances(tenantId),
    fleetRepo.listFleetTrips(tenantId, { limit: 200 }),
    fleetRepo.listFleetIncidents(tenantId),
  ]);

  const tripsByAmbulance = new Map();
  for (const trip of tripRows) {
    if (!trip.ambulanceId) continue;
    const list = tripsByAmbulance.get(trip.ambulanceId) ?? [];
    list.push(trip);
    tripsByAmbulance.set(trip.ambulanceId, list);
  }

  const ambulances = ambulanceRows.map((amb) => {
    const ambTrips = tripsByAmbulance.get(amb.id) ?? [];
    const activeRow = ambTrips.find((t) => t.status === 'active') ?? null;
    return shapeAmbulance(amb, activeRow, ambTrips, incidentRows, nowMs);
  });

  const shapedTrips = tripRows.map((t) => shapeTripSummary(t));
  const activeTripList = shapedTrips.filter((t) => t.status === 'active');
  const completedTripList = shapedTrips.filter((t) => t.status === 'ended');

  const totalRegisteredAmbulances = ambulances.length;
  const activeAmbulances = ambulances.filter((a) => a.operationalStatus === 'active').length;
  const idleAmbulances = ambulances.filter((a) => a.operationalStatus === 'idle').length;
  const offlineAmbulances = ambulances.filter((a) => a.operationalStatus === 'offline').length;

  const totalDistanceTravelledKm =
    Math.round(shapedTrips.reduce((sum, t) => sum + t.distanceTravelledKm, 0) * 100) / 100;
  const etaSamples = activeTripList.length ? activeTripList : completedTripList;
  const averageTripEtaSeconds = etaSamples.length
    ? Math.round(etaSamples.reduce((sum, t) => sum + (t.etaSeconds || 0), 0) / etaSamples.length)
    : 0;
  const totalEstimatedFuelLitres =
    Math.round(shapedTrips.reduce((sum, t) => sum + t.fuel.estimatedFuelLitres, 0) * 1000) / 1000;
  const totalReroutes = shapedTrips.reduce((sum, t) => sum + t.reroutes, 0);
  const routeDeviationCount = shapedTrips.reduce((sum, t) => sum + t.deviations, 0);

  const gpsHealth = {
    live: ambulances.filter((a) => a.gps.freshness === 'live').length,
    stale: ambulances.filter((a) => a.gps.freshness === 'stale').length,
    unavailable: ambulances.filter((a) => a.gps.freshness === 'unavailable').length,
  };

  const fleetUtilizationPct =
    totalRegisteredAmbulances > 0 ? Math.round((activeAmbulances / totalRegisteredAmbulances) * 100) : 0;

  return {
    organization,
    generatedAt: new Date(nowMs).toISOString(),
    metrics: {
      totalRegisteredAmbulances,
      activeAmbulances,
      idleAmbulances,
      offlineAmbulances,
      activeTrips: activeTripList.length,
      completedTrips: completedTripList.length,
      totalDistanceTravelledKm,
      averageTripEtaSeconds,
      totalEstimatedFuelLitres,
      totalReroutes,
      activeReportedIncidents: incidentRows.length,
      gpsHealth,
      fleetUtilizationPct,
      routeDeviationCount,
    },
    ambulances,
    incidents: incidentRows,
    recentCompletedTrips: completedTripList.slice(0, 20),
  };
}

export async function getFleetAmbulance(tenantId, ambulanceId) {
  const amb = await fleetRepo.findFleetAmbulanceById(tenantId, ambulanceId);
  if (!amb) throw notFound('Ambulance');
  const [tripRows, incidentRows] = await Promise.all([
    fleetRepo.listFleetTrips(tenantId, { limit: 100 }),
    fleetRepo.listFleetIncidents(tenantId),
  ]);
  const ambTrips = tripRows.filter((t) => t.ambulanceId === ambulanceId);
  const activeRow = ambTrips.find((t) => t.status === 'active') ?? null;
  return shapeAmbulance(amb, activeRow, ambTrips, incidentRows);
}

export async function updateFleetAmbulance(tenantId, ambulanceId, patch) {
  const updated = await fleetRepo.updateFleetAmbulance(tenantId, ambulanceId, patch);
  if (!updated) throw notFound('Ambulance');
  emitFleetEvent(tenantId, 'vehicle_updated', { ambulanceId });
  return getFleetAmbulance(tenantId, ambulanceId);
}

export async function listFleetTrips(tenantId, query) {
  const rows = await fleetRepo.listFleetTrips(tenantId, query);
  return rows.map((t) => shapeTripSummary(t));
}

export async function listFleetIncidents(tenantId) {
  return fleetRepo.listFleetIncidents(tenantId);
}

export async function getDriverDashboard(ctx) {
  const nowMs = Date.now();
  const [amb, tripRows] = await Promise.all([
    ctx.ambulanceScope ? fleetRepo.findFleetAmbulanceById(ctx.tenantId, ctx.ambulanceScope) : null,
    fleetRepo.listDriverTrips(ctx.tenantId, ctx.userId, { limit: 30 }),
  ]);

  const consumption = Number(amb?.fuelConsumptionLPer100km) || DEFAULT_CONSUMPTION_L_PER_100KM;
  const trips = tripRows.map((t) => shapeTripSummary(t, consumption));
  const activeTrip = trips.find((t) => t.status === 'active') ?? null;
  const tripHistory = trips.filter((t) => t.status === 'ended');

  return {
    ambulance: amb
      ? {
          id: amb.id,
          callSign: amb.callSign,
          displayName: amb.displayName ?? amb.callSign,
          vehicleType: amb.vehicleType,
          fuelConsumptionLPer100km: consumption,
          networkStatus: amb.networkStatus,
          lastSeenAt: amb.lastSeenAt,
          gps: {
            latitude: amb.gpsLatitude ?? null,
            longitude: amb.gpsLongitude ?? null,
            source: amb.gpsSource ?? null,
            recordedAt: amb.gpsRecordedAt ?? null,
            ...classifyGpsFreshness(amb.gpsRecordedAt, nowMs),
          },
        }
      : null,
    activeTrip,
    tripHistory,
  };
}

export async function recordDriverGps(ctx, input) {
  if (!ctx.ambulanceScope) throw notFound('Assigned ambulance');
  const location = await addAmbulanceLocation({
    tenantId: ctx.tenantId,
    ambulanceId: ctx.ambulanceScope,
    latitude: input.latitude,
    longitude: input.longitude,
    source: input.source ?? 'gps',
    recordedBy: ctx.userId,
  });
  await pool.query(
    `UPDATE ambulance_locations
     SET accuracy_m = $3, speed_kph = $4, heading_deg = $5, network_status = 'online'
     WHERE tenant_id = $1 AND ambulance_id = $2 AND recorded_at = $6`,
    [
      ctx.tenantId,
      ctx.ambulanceScope,
      input.accuracy ?? null,
      input.speedKph ?? null,
      input.heading ?? null,
      location.recordedAt,
    ],
  );
  await pool.query(
    `UPDATE ambulances SET network_status = 'online', last_seen_at = now(), updated_at = now()
     WHERE tenant_id = $1 AND id = $2`,
    [ctx.tenantId, ctx.ambulanceScope],
  );
  emitFleetEvent(ctx.tenantId, 'gps_updated', {
    ambulanceId: ctx.ambulanceScope,
    latitude: input.latitude,
    longitude: input.longitude,
  });
  return {
    ambulanceId: ctx.ambulanceScope,
    latitude: location.latitude,
    longitude: location.longitude,
    recordedAt: location.recordedAt,
    freshness: 'live',
  };
}

export async function updateDriverNetwork(ctx, networkStatus) {
  if (!ctx.ambulanceScope) throw notFound('Assigned ambulance');
  const updated = await fleetRepo.updateAmbulanceNetworkStatus(ctx.tenantId, ctx.ambulanceScope, networkStatus);
  emitFleetEvent(ctx.tenantId, 'network_updated', {
    ambulanceId: ctx.ambulanceScope,
    networkStatus,
  });
  return updated;
}

export async function listDriverTrips(ctx) {
  const amb = ctx.ambulanceScope ? await fleetRepo.findFleetAmbulanceById(ctx.tenantId, ctx.ambulanceScope) : null;
  const consumption = Number(amb?.fuelConsumptionLPer100km) || DEFAULT_CONSUMPTION_L_PER_100KM;
  const rows = await fleetRepo.listDriverTrips(ctx.tenantId, ctx.userId, { limit: 50 });
  return rows.map((t) => shapeTripSummary(t, consumption));
}
