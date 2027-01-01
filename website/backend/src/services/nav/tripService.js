import { randomUUID } from 'node:crypto';
import { pool } from '../../config/database/postgres.js';
import { addAmbulanceLocation } from '../../repositories/postgres/ambulances.js';
import * as navigation from '../../repositories/postgres/navigation.js';
import { conflict, forbidden, notFound } from '../../utils/errors.js';
import { logger } from '../../utils/logger.js';
import { emitFleetEvent } from '../fleetEvents.js';
import { costingFor } from './costing.js';
import { buildRouteEfficiency, calculateEstimatedFuel } from './fuelCalculator.js';
import { lineMetres, metres, nearestOnLine, viaPoints } from './geo.js';
import { hashKey, newKey } from './keys.js';
import { BLOCK_NEAR_M, OFF_ROUTE_FIXES, OFF_ROUTE_M, RECHECK_MS, REROUTE_DELAY_SECONDS, etaSeverity, offerReason } from './rerouteRule.js';
import { estimateResources, selectBestRoute } from './routeOptimizer.js';
import * as tomtom from './tomtomClient.js';
import * as traffic from './trafficService.js';
import * as router from './valhallaClient.js';

const AREA_PAD_DEGREES = 0.05;
export const MAX_ACCURACY_M = 250;
const SAMPLE_MIN_S = 3;
const SAMPLE_MAX_S = 60;
const SAMPLE_MAX_KPH = 150;
const ENDPOINT_M = 150; // standing at the pickup or hospital is not congestion
export const SAME_ROAD_M = 20;
const ROUTE_CACHE_TTL_MS = 15_000;
const DUPLICATE_REPORT_M = 100;
const routeCache = new Map();
let routeCacheHits = 0;
let routeCacheMisses = 0;

function routeRisk(blocks) {
  const nearbyIncidents = blocks.length;
  const level = nearbyIncidents >= 3 ? 'high' : nearbyIncidents >= 1 ? 'medium' : 'low';
  return { level, nearbyIncidents };
}

function appendLog(logs = [], event, detail = '') {
  return [...logs.slice(-19), { at: new Date().toISOString(), event, detail }];
}

function routeCacheKey(from, to, costing, blocks) {
  const f = `${from.latitude.toFixed(4)},${from.longitude.toFixed(4)}`;
  const t = `${to.latitude.toFixed(4)},${to.longitude.toFixed(4)}`;
  const b = blocks.map((x) => x.id ?? `${x.latitude.toFixed(4)},${x.longitude.toFixed(4)}`).join('|');
  return `${f}->${t}:${JSON.stringify(costing)}:${b}`;
}

function areaAround(...points) {
  const lats = points.map((p) => p.latitude);
  const lngs = points.map((p) => p.longitude);
  return {
    south: Math.min(...lats) - AREA_PAD_DEGREES,
    north: Math.max(...lats) + AREA_PAD_DEGREES,
    west: Math.min(...lngs) - AREA_PAD_DEGREES,
    east: Math.max(...lngs) + AREA_PAD_DEGREES,
  };
}

const trafficNote = () => {
  const { enabled, liveRoadSegments, simulatedRoadSegments } = traffic.status();
  return {
    liveTraffic: enabled || tomtom.enabled(),
    externalTraffic: tomtom.enabled(),
    liveRoadSegments,
    simulatedRoadSegments,
    note: tomtom.enabled()
      ? 'Live traffic and incidents active across India.'
      : 'Roads without recent vehicle data use normal road speeds.',
  };
};

async function activeBlocks(area) {
  const [reports, external] = await Promise.all([
    navigation.listActiveReports(area),
    tomtom.blockingIncidents(area),
  ]);
  return [...reports, ...external];
}

/** Fastest, safest, and most resource-efficient route that avoids reported blocks. */
export async function bestRoute(from, to, costing, blocks, vehicle = { type: 'ambulance' }) {
  const key = routeCacheKey(from, to, costing, blocks);
  const cached = routeCache.get(key);
  if (cached && Date.now() - cached.at < ROUTE_CACHE_TTL_MS) {
    routeCacheHits += 1;
    return cached.route;
  }
  routeCacheMisses += 1;
  let result;
  try {
    const candidates = await router.routeCandidates([from, to], costing, { avoid: blocks, alternates: 3 });
    const clean = blocks.length
      ? candidates.filter((c) => blocks.every((b) => nearestOnLine(b, c.geometry ?? []).distance >= BLOCK_NEAR_M))
      : candidates;
    const poolCandidates = clean.length ? clean : candidates;
    const best = selectBestRoute(poolCandidates, vehicle, blocks);
    const alts = poolCandidates
      .filter((c) => c.geometry !== best.geometry && c.distanceKm !== best.distanceKm)
      .slice(0, 3);
    const alt = alts[0] ?? null;
    result = {
      ...best,
      alternativeRoute: alt ? { distanceKm: alt.distanceKm, durationSeconds: alt.durationSeconds } : null,
      alternativeRoutes: alts.map((a) => ({
        distanceKm: a.distanceKm,
        durationSeconds: a.durationSeconds,
        geometry: a.geometry,
      })),
      blocksIgnored: blocks.length > 0 && clean.length === 0,
    };
  } catch (error) {
    if (error.code !== 'NO_ROUTE' || !blocks.length) throw error;
    const candidates = await router.routeCandidates([from, to], costing, { alternates: 3 });
    const best = selectBestRoute(candidates, vehicle, []);
    const alts = candidates
      .filter((c) => c.geometry !== best.geometry && c.distanceKm !== best.distanceKm)
      .slice(0, 3);
    const alt = alts[0] ?? null;
    result = {
      ...best,
      alternativeRoute: alt ? { distanceKm: alt.distanceKm, durationSeconds: alt.durationSeconds } : null,
      alternativeRoutes: alts.map((a) => ({
        distanceKm: a.distanceKm,
        durationSeconds: a.durationSeconds,
        geometry: a.geometry,
      })),
      blocksIgnored: true,
    };
  }
  routeCache.set(key, { at: Date.now(), route: result });
  if (routeCache.size > 100) routeCache.delete(routeCache.keys().next().value);
  return result;
}

export async function planRoute({ origin, destination, vehicle }) {
  const blocks = await activeBlocks(areaAround(origin, destination));
  const route = await bestRoute(origin, destination, costingFor(vehicle), blocks, vehicle);
  return { ...route, risk: routeRisk(blocks), traffic: trafficNote() };
}

const present = (trip, state = trip.state) => {
  const distanceTravelledKm = Number(trip.distanceTravelledKm ?? state.distanceTravelledKm ?? 0);
  const consumption = Number(trip.fuelConsumptionLPer100km) || undefined;
  const fuel = calculateEstimatedFuel({
    distanceTravelledKm,
    consumptionLPer100Km: consumption,
  });
  const efficiency = buildRouteEfficiency({
    currentRoute: state.route,
    alternativeRoute: state.route?.alternativeRoute ?? null,
    reroutes: state.reroutes ?? 0,
    rerouteHistory: state.rerouteHistory ?? [],
    consumptionLPer100Km: consumption,
  });
  return {
    tripId: trip.id,
    tenantId: trip.tenantId ?? null,
    ambulanceId: trip.ambulanceId ?? null,
    driverUserId: trip.driverUserId ?? null,
    status: trip.status,
    vehicle: trip.vehicle,
    origin: trip.origin,
    destination: trip.destination,
    createdAt: trip.createdAt,
    endedAt: trip.status === 'ended' ? trip.updatedAt : null,
    distanceTravelledKm: Math.round(distanceTravelledKm * 100) / 100,
    fuel,
    efficiency,
    summary: {
      originalRoute: state.originalRoute ?? {
        distanceKm: state.route.distanceKm,
        durationSeconds: state.route.durationSeconds,
      },
      deviations: state.deviations ?? 0,
      reroutes: state.reroutes ?? 0,
      etaSeverity: state.etaSeverity ?? 'normal',
      etaDiffSeconds: state.etaDiffSeconds ?? 0,
      noAlternativeAvailable: Boolean(state.noAlternativeAvailable),
      risk: state.risk ?? { level: 'low', nearbyIncidents: 0 },
      rerouteHistory: state.rerouteHistory ?? [],
      logs: state.logs ?? [],
      actualDurationSeconds:
        trip.status === 'ended' && trip.createdAt && trip.updatedAt
          ? Math.max(0, Math.round((new Date(trip.updatedAt) - new Date(trip.createdAt)) / 1000))
          : null,
    },
    route: state.route,
    alternativeRoutes: state.route?.alternativeRoutes ?? [],
    estimatedArrivalAt: state.route?.durationSeconds
      ? new Date(Date.now() + state.route.durationSeconds * 1000).toISOString()
      : null,
    delayAlert:
      (state.etaDiffSeconds ?? 0) >= 180
        ? {
            level: state.etaSeverity ?? etaSeverity(state.etaDiffSeconds),
            delayMinutes: Math.max(1, Math.round((state.etaDiffSeconds ?? 0) / 60)),
            askDriverObstacle: (state.etaDiffSeconds ?? 0) < 300,
            message:
              (state.etaDiffSeconds ?? 0) >= 300
                ? `ETA delayed by +${Math.round((state.etaDiffSeconds ?? 0) / 60)} min. Switching to alternative route.`
                : `ETA delayed by +${Math.round((state.etaDiffSeconds ?? 0) / 60)} min. Is there an obstacle or traffic ahead?`,
          }
        : null,
    offer: state.offer,
    traffic: trafficNote(),
  };
};

export async function startTrip(clientId, { origin, destination, vehicle, vehicleId = null }, ctx = null) {
  const route = await planRoute({ origin, destination, vehicle });
  const risk = route.risk;
  delete route.traffic;
  delete route.risk;
  let fuelConsumptionLPer100km = null;
  if (ctx?.tenantId && ctx?.ambulanceScope) {
    const res = await pool.query(
      'SELECT fuel_consumption_l_per_100km FROM ambulances WHERE tenant_id = $1 AND id = $2',
      [ctx.tenantId, ctx.ambulanceScope],
    );
    fuelConsumptionLPer100km = res.rows[0]?.fuel_consumption_l_per_100km ?? null;
  }
  const state = {
    route,
    originalRoute: { distanceKm: route.distanceKm, durationSeconds: route.durationSeconds },
    offer: null,
    offRouteFixes: 0,
    deviations: 0,
    reroutes: 0,
    etaSeverity: 'normal',
    etaDiffSeconds: 0,
    noAlternativeAvailable: false,
    risk,
    rerouteHistory: [],
    logs: appendLog([], 'trip_started', `${route.distanceKm} km (${risk.level} risk)`),
    checkedAt: Date.now(),
    checkedBlockKey: '',
    last: null,
    distanceTravelledKm: 0,
  };
  const inserted = await navigation.insertTrip({
    clientId,
    tenantId: ctx?.tenantId ?? null,
    ambulanceId: ctx?.ambulanceScope ?? null,
    driverUserId: ctx?.userId ?? null,
    vehicleId: vehicleId ?? null,
    fuelConsumptionLPer100km,
    origin,
    destination,
    vehicle,
    state,
  });
  if (ctx?.tenantId) {
    emitFleetEvent(ctx.tenantId, 'trip_started', {
      tripId: inserted.id,
      ambulanceId: ctx.ambulanceScope ?? null,
      driverUserId: ctx.userId ?? null,
    });
  }
  return present(inserted);
}

async function ownTrip(clientId, tripId, ctx = null) {
  const trip = await navigation.findTrip(clientId, tripId);
  if (!trip) throw notFound('Trip');
  if (ctx) {
    if (trip.tenantId && trip.tenantId !== ctx.tenantId) {
      throw notFound('Trip');
    }
    if (ctx.role === 'DRIVER' && trip.driverUserId && trip.driverUserId !== ctx.userId) {
      throw forbidden('Drivers cannot access another driver\'s trip.');
    }
    if (ctx.role === 'DRIVER' && !trip.driverUserId) {
      throw forbidden('Drivers cannot access organization trips they do not own.');
    }
  }
  return trip;
}

export const getTrip = async (clientId, tripId, ctx = null) => present(await ownTrip(clientId, tripId, ctx));

export async function listTrips(clientId, ctx = null) {
  const rows = await navigation.listTrips(
    clientId,
    50,
    ctx
      ? {
          tenantId: ctx.tenantId,
          driverUserId: ctx.role === 'DRIVER' ? ctx.userId : null,
        }
      : undefined,
  );
  return rows.map((trip) => ({
    ...present(trip),
    updatedAt: trip.updatedAt,
    lastPosition: trip.state?.last
      ? {
          latitude: trip.state.last.latitude,
          longitude: trip.state.last.longitude,
          at: trip.state.last.at,
        }
      : null,
  }));
}

/** Turns one movement into a speed for the roads it covered. Failures never affect the driver. */
async function learnSpeed(trip, last, position, simulated) {
  const seconds = (position.at - (last?.at ?? 0)) / 1000;
  if (seconds < SAMPLE_MIN_S || seconds > SAMPLE_MAX_S) return last?.edges ?? [];
  if ([trip.origin, trip.destination].some((end) => metres(end, position) < ENDPOINT_M)) return [];
  const moved = metres(last, position);
  const kph = position.speedKph ?? (moved / seconds) * 3.6;
  if (kph > SAMPLE_MAX_KPH) return [];
  // Too little movement to match a road: a stopped vehicle is still on the one it was last on.
  const segments = moved > 10 ? await router.matchEdges(last, position) : (last.edges ?? []).map((id) => ({ id }));
  try {
    await traffic.recordSpeed(segments, trip.id, { kph: Math.max(kph, 2), simulated });
  } catch (error) {
    logger.warn('speed sample not recorded', { error: error.message });
  }
  return segments.map((segment) => segment.id);
}

/**
 * Evaluates a GPS position against the active route using the exact production
 * off-route, blockage-ahead, ETA, and offer rules. Shared by live trips and Test Center.
 */
export async function evaluateRoutePosition({
  state,
  position,
  destination,
  costing,
  blocks = [],
  tomtomIncidents = [],
  simulatedDelaySeconds = 0,
  vehicle = { type: 'ambulance' },
  now = Date.now(),
  forceRecheck = false,
}) {
  const accuracy = position.accuracy ?? 0;
  if (accuracy > MAX_ACCURACY_M) {
    return { ignored: 'accuracy', offRoute: false, changed: false, blockedAhead: false };
  }

  const line = state.route.geometry;
  const nearest = nearestOnLine(position, line);
  const offRoute = nearest.distance > OFF_ROUTE_M + accuracy;
  state.offRouteFixes = offRoute ? (state.offRouteFixes ?? 0) + 1 : 0;

  const remaining = [[position.latitude, position.longitude], ...line.slice(nearest.segment + 1)];
  const aheadBlocks = state.route.blocksIgnored
    ? []
    : blocks.filter((b) => nearestOnLine(b, remaining).distance < BLOCK_NEAR_M);
  const blockedAhead = aheadBlocks.length > 0;
  const blockKey = aheadBlocks.map((b) => b.id ?? `${b.latitude},${b.longitude}`).join('|');
  let changed = false;

  if (state.offRouteFixes >= OFF_ROUTE_FIXES) {
    const prev = state.route;
    state.route = await bestRoute(position, destination, costing, blocks, vehicle);
    state.deviations = (state.deviations ?? 0) + 1;
    state.reroutes = (state.reroutes ?? 0) + 1;
    state.etaSeverity = 'critical';
    state.etaDiffSeconds = state.route.durationSeconds - prev.durationSeconds;
    state.noAlternativeAvailable = false;
    state.rerouteHistory = [
      ...(state.rerouteHistory ?? []).slice(-9),
      {
        at: new Date(now).toISOString(),
        reason: 'deviation',
        severity: 'critical',
        fromDurationSeconds: prev.durationSeconds,
        toDurationSeconds: state.route.durationSeconds,
      },
    ];
    state.logs = appendLog(state.logs, 'rerouted', `Off-route deviation -> ${state.route.distanceKm} km`);
    Object.assign(state, { offer: null, offRouteFixes: 0, checkedAt: now, checkedBlockKey: blockKey });
    changed = true;
  } else if (
    !offRoute &&
    (forceRecheck || now - (state.checkedAt ?? 0) >= RECHECK_MS || (blockedAhead && !state.offer && blockKey !== state.checkedBlockKey))
  ) {
    state.checkedAt = now;
    state.checkedBlockKey = blockKey;
    state.risk = routeRisk(blocks);
    const prevDuration = state.route.durationSeconds;
    const [best, current] = await Promise.all([
      bestRoute(position, destination, costing, blocks, vehicle),
      router.route([position, destination], costing, { via: viaPoints(remaining) }).catch((error) => {
        if (error.code !== 'NO_ROUTE') throw error;
        return null;
      }),
    ]);
    const currentSeconds = current?.durationSeconds ?? null;
    const tomtomDelaySeconds = tomtomIncidents
      .filter((inc) => (inc.delaySeconds ?? 0) > 0 && nearestOnLine(inc, remaining).distance < 60)
      .reduce((sum, inc) => Math.max(sum, inc.delaySeconds ?? 0), 0);
    const currentMetrics = current ? estimateResources(current, vehicle, blocks) : null;
    const bestMetrics = best.optimization ?? estimateResources(best, vehicle, blocks);
    const share = lineMetres(remaining) / lineMetres(line);
    let projectedDuration = prevDuration;
    if (currentSeconds !== null && share > 0.05) {
      projectedDuration = Math.round(currentSeconds / Math.min(1, share));
    }
    projectedDuration += tomtomDelaySeconds + simulatedDelaySeconds;
    state.route = { ...state.route, durationSeconds: projectedDuration };
    const etaDiffSeconds = projectedDuration - prevDuration;
    const treatedAsObstacle = etaDiffSeconds >= REROUTE_DELAY_SECONDS;
    const severity = (blockedAhead || treatedAsObstacle) && etaDiffSeconds < 600 ? 'critical' : etaSeverity(etaDiffSeconds);
    state.etaDiffSeconds = etaDiffSeconds;
    state.etaSeverity = severity;
    const effectiveCurrentSeconds = currentSeconds === null ? null : currentSeconds + tomtomDelaySeconds + simulatedDelaySeconds;
    const reason = offerReason({
      currentSeconds: effectiveCurrentSeconds,
      bestSeconds: best.durationSeconds,
      blockedAhead: blockedAhead || treatedAsObstacle,
      etaDiffSeconds,
      currentFuelLiters: currentMetrics?.fuelLiters,
      bestFuelLiters: bestMetrics?.fuelLiters,
    });
    const same = best.geometry.every(([lat, lng]) => nearestOnLine({ latitude: lat, longitude: lng }, remaining).distance < SAME_ROAD_M);
    state.noAlternativeAvailable = Boolean(reason && same && (severity === 'critical' || severity === 'emergency' || blockedAhead));

    // When delay >= 5 min (treated as obstacle) or road is blocked and an alternative saves time, auto-reroute across the app.
    if (treatedAsObstacle && !same && best.durationSeconds < (effectiveCurrentSeconds ?? Infinity)) {
      const prev = state.route;
      state.route = best;
      state.reroutes = (state.reroutes ?? 0) + 1;
      state.noAlternativeAvailable = false;
      state.offer = null;
      state.rerouteHistory = [
        ...(state.rerouteHistory ?? []).slice(-9),
        {
          at: new Date(now).toISOString(),
          reason: 'delay_obstacle',
          severity,
          fromDurationSeconds: prev.durationSeconds,
          toDurationSeconds: best.durationSeconds,
        },
      ];
      state.logs = appendLog(state.logs, 'rerouted', `Delay >=5m (+${Math.round(etaDiffSeconds / 60)}m) treated as obstacle -> ${best.distanceKm} km`);
      changed = true;
    } else {
      state.offer = reason && !same
        ? {
            offerId: randomUUID(),
            reason,
            severity,
            etaDiffSeconds,
            savingSeconds: effectiveCurrentSeconds === null ? null : effectiveCurrentSeconds - best.durationSeconds,
            fuelSavedLiters:
              currentMetrics && bestMetrics
                ? Math.round((currentMetrics.fuelLiters - bestMetrics.fuelLiters) * 1000) / 1000
                : null,
            costSavedInr:
              currentMetrics && bestMetrics
                ? Math.round((currentMetrics.fuelCostInr - bestMetrics.fuelCostInr) * 10) / 10
                : null,
            co2SavedKg:
              currentMetrics && bestMetrics
                ? Math.round((currentMetrics.co2Kg - bestMetrics.co2Kg) * 1000) / 1000
                : null,
            route: best,
          }
        : null;
    }
  }

  return {
    ignored: null,
    offRoute,
    changed,
    blockedAhead,
    nearestDistanceM: Math.round(nearest.distance),
    aheadBlocks,
  };
}

export async function addPosition({ id: clientId, simulated }, tripId, input, ctx = null) {
  const trip = await ownTrip(clientId, tripId, ctx);
  if (trip.status !== 'active') throw conflict('This trip has ended.');
  const now = Date.now();
  const state = { ...trip.state };
  const accuracy = input.accuracy ?? 0;
  if (accuracy > MAX_ACCURACY_M) return { ...present(trip), ignored: 'accuracy', changed: false };

  const position = { ...input, at: now };
  const prevLast = state.last;
  let distanceTravelledKm = Number(trip.distanceTravelledKm ?? state.distanceTravelledKm ?? 0);
  if (prevLast) {
    const stepKm = metres(prevLast, position) / 1000;
    if (stepKm > 0 && stepKm < 5) {
      distanceTravelledKm = Math.round((distanceTravelledKm + stepKm) * 1000) / 1000;
    }
  }
  state.distanceTravelledKm = distanceTravelledKm;

  const costing = costingFor(trip.vehicle);
  const area = areaAround(position, trip.destination);
  const [edges, blocks, tomtomIncidents] = await Promise.all([
    learnSpeed(trip, state.last, position, simulated),
    activeBlocks(area),
    tomtom.incidents(area),
  ]);
  state.last = {
    latitude: position.latitude,
    longitude: position.longitude,
    at: now,
    edges,
  };

  const evalRes = await evaluateRoutePosition({
    state,
    position,
    destination: trip.destination,
    costing,
    blocks,
    tomtomIncidents,
    vehicle: trip.vehicle,
    now,
  });
  const offRoute = evalRes.offRoute;
  const changed = evalRes.changed;

  await navigation.updateTrip(trip.id, { state, distanceTravelledKm });
  if (ctx?.tenantId && ctx?.ambulanceScope) {
    await addAmbulanceLocation({
      tenantId: ctx.tenantId,
      ambulanceId: ctx.ambulanceScope,
      latitude: position.latitude,
      longitude: position.longitude,
      source: 'gps',
      recordedBy: ctx.userId,
    });
    await pool.query(
      `UPDATE ambulances SET network_status = 'online', last_seen_at = now(), updated_at = now()
       WHERE tenant_id = $1 AND id = $2`,
      [ctx.tenantId, ctx.ambulanceScope],
    );
    emitFleetEvent(ctx.tenantId, changed ? 'rerouted' : 'position_updated', {
      tripId: trip.id,
      ambulanceId: ctx.ambulanceScope,
      reroutes: state.reroutes ?? 0,
      deviations: state.deviations ?? 0,
    });
  }
  return { ...present({ ...trip, distanceTravelledKm }, state), offRoute, changed };
}

export async function acceptOffer(clientId, tripId, offerId, ctx = null) {
  const trip = await ownTrip(clientId, tripId, ctx);
  const { offer } = trip.state;
  if (trip.status !== 'active' || offer?.offerId !== offerId) {
    throw conflict('That route offer is no longer available.');
  }
  const state = {
    ...trip.state,
    route: offer.route,
    offer: null,
    offRouteFixes: 0,
    etaSeverity: 'normal',
    etaDiffSeconds: 0,
    noAlternativeAvailable: false,
    reroutes: (trip.state.reroutes ?? 0) + 1,
    rerouteHistory: [
      ...(trip.state.rerouteHistory ?? []).slice(-9),
      {
        at: new Date().toISOString(),
        reason: offer.reason,
        severity: offer.severity ?? 'normal',
        fromDurationSeconds: trip.state.route.durationSeconds,
        toDurationSeconds: offer.route.durationSeconds,
      },
    ],
  };
  await navigation.updateTrip(trip.id, { state });
  if (ctx?.tenantId) {
    emitFleetEvent(ctx.tenantId, 'rerouted', {
      tripId: trip.id,
      ambulanceId: trip.ambulanceId ?? ctx.ambulanceScope ?? null,
      reroutes: state.reroutes,
    });
  }
  return present(trip, state);
}

export async function endTrip({ id: clientId, simulated }, tripId, ctx = null) {
  const trip = await ownTrip(clientId, tripId, ctx);
  const state = { ...trip.state, logs: appendLog(trip.state.logs, 'trip_ended') };
  await navigation.updateTrip(trip.id, { status: 'ended', state });
  if (simulated) await traffic.forgetTrip(trip.id);
  if (ctx?.tenantId) {
    emitFleetEvent(ctx.tenantId, 'trip_ended', {
      tripId: trip.id,
      ambulanceId: trip.ambulanceId ?? ctx.ambulanceScope ?? null,
    });
  }
  return { tripId, status: 'ended' };
}

export async function shareTrip(clientId, tripId) {
  const trip = await ownTrip(clientId, tripId);
  const token = newKey();
  const row = await navigation.setShareToken(clientId, trip.id, { tokenHash: hashKey(token), hours: 6 });
  return { token, expiresAt: row.shareExpiresAt };
}

export async function getSharedTrip(token) {
  if (!token || token.length > 200) throw notFound('Tracking link');
  const trip = await navigation.findTripByShareToken(hashKey(token));
  if (!trip) throw notFound('Tracking link');
  const { route, last, reroutes = 0, etaSeverity: severity = 'normal', rerouteHistory = [] } = trip.state;
  return {
    status: trip.status,
    destination: trip.destination,
    route: {
      distanceKm: route.distanceKm,
      durationSeconds: route.durationSeconds,
      geometry: route.geometry,
    },
    lastPosition: last ? { latitude: last.latitude, longitude: last.longitude, at: last.at } : null,
    timeline: {
      createdAt: trip.createdAt,
      endedAt: trip.status === 'ended' ? trip.updatedAt : null,
      reroutes,
      etaSeverity: severity,
      rerouteHistory: rerouteHistory.slice(-5),
    },
    expiresAt: trip.shareExpiresAt,
  };
}

export async function getStats(clientId) {
  const stats = await navigation.getStats(clientId);
  return {
    ...stats,
    routeCache: { size: routeCache.size, hits: routeCacheHits, misses: routeCacheMisses },
  };
}

export async function addReport(clientId, report, ctx = null) {
  const pad = 0.001;
  const nearby = await navigation.listActiveReports({
    south: report.latitude - pad,
    north: report.latitude + pad,
    west: report.longitude - pad,
    east: report.longitude + pad,
  });
  const duplicate = nearby.find((r) => r.type === report.type && metres(r, report) <= DUPLICATE_REPORT_M);
  if (duplicate) return { ...duplicate, deduplicated: true };
  const inserted = await navigation.insertReport({
    ...report,
    clientId,
    tenantId: ctx?.tenantId ?? null,
    ambulanceId: ctx?.ambulanceScope ?? null,
    reportedBy: ctx?.userId ?? null,
  });
  if (ctx?.tenantId) {
    emitFleetEvent(ctx.tenantId, 'incident_reported', {
      reportId: inserted.id,
      ambulanceId: ctx.ambulanceScope ?? null,
      type: inserted.type,
    });
  }
  return inserted;
}

export const listTraffic = (area) => traffic.roads(area);

export const listReports = (area) => navigation.listActiveReports(area);

export async function removeReport(clientId, reportId) {
  if (!(await navigation.expireReport(clientId, reportId))) throw notFound('Report');
  return { id: reportId, removed: true };
}
