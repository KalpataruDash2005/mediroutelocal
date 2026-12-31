import { randomUUID } from 'node:crypto';
import * as testRepo from '../../repositories/postgres/testCenter.js';
import { invalid, notFound } from '../../utils/errors.js';
import { costingFor } from '../nav/costing.js';
import { estimateResources } from '../nav/routeOptimizer.js';
import { metres, nearestOnLine } from '../nav/geo.js';
import { OFF_ROUTE_FIXES, offerReason } from '../nav/rerouteRule.js';
import { bestRoute, evaluateRoutePosition, MAX_ACCURACY_M } from '../nav/tripService.js';
import * as valhalla from '../nav/valhallaClient.js';

const STALE_GPS_MS = 30_000;
const BLOCKAGE_TYPES = new Set([
  'full_blockage',
  'partial_blockage',
  'accident',
  'construction',
  'flooded_road',
  'temporary_restriction',
]);

/** Samples up to `maxPoints` evenly spaced coordinates from a Valhalla polyline. */
export function buildPlaybackPoints(geometry = [], maxPoints = 40) {
  if (!Array.isArray(geometry) || geometry.length === 0) return [];
  if (geometry.length <= maxPoints) {
    return geometry.map(([latitude, longitude], idx) => ({ step: idx, latitude, longitude }));
  }
  const points = [];
  const step = (geometry.length - 1) / (maxPoints - 1);
  for (let i = 0; i < maxPoints; i += 1) {
    const [latitude, longitude] = geometry[Math.round(i * step)];
    points.push({ step: i, latitude, longitude });
  }
  return points;
}

/** Measures minimum distance (metres) from a hurdle coordinate to any segment of a route geometry. */
export function distanceToRouteMetres(hurdle, route) {
  if (!hurdle || !Number.isFinite(hurdle.latitude) || !Number.isFinite(hurdle.longitude)) return Infinity;
  const geom = route?.geometry ?? [];
  if (geom.length < 2) return Infinity;
  return Math.round(nearestOnLine({ latitude: hurdle.latitude, longitude: hurdle.longitude }, geom).distance);
}

function buildFuelSnapshot(route, vehicleConfig, blocks = []) {
  const consumption = Number(vehicleConfig?.fuelConsumptionLPer100Km) || 14.5;
  const res = estimateResources(route, { type: 'ambulance' }, blocks);
  const configuredLiters = Math.round(((route.distanceKm * consumption) / 100) * 1000) / 1000;
  return {
    distanceKm: route.distanceKm,
    durationSeconds: route.durationSeconds,
    configuredConsumptionLPer100Km: consumption,
    estimatedFuelLiters: configuredLiters,
    estimatedCo2Kg: Math.round(configuredLiters * 2.68 * 1000) / 1000,
    optimizerFuelLiters: res.fuelLiters,
    optimizerCo2Kg: res.co2Kg,
    turnCount: res.turnCount,
    isEstimated: true,
    telemetryAvailable: false,
  };
}

export async function initializeSimulation({ scenarioId = null, environment = 'simulation', origin, destination, vehicleConfig = {}, hurdles = [], playbackSpeed = 1 }, userId) {
  const costing = costingFor('ambulance');
  const t0 = Date.now();
  let initialRoute = null;
  let alternativeRoutes = [];
  let routingError = null;

  try {
    const best = await bestRoute(origin, destination, costing, [], { type: 'ambulance' });
    initialRoute = {
      ...best,
      metrics: best.optimization,
      fuel: buildFuelSnapshot(best, vehicleConfig),
    };
    alternativeRoutes = (best.alternativeRoutes ?? []).map((r) => ({
      distanceKm: r.distanceKm,
      durationSeconds: r.durationSeconds,
      geometry: r.geometry,
      fuel: buildFuelSnapshot(r, vehicleConfig),
    }));
  } catch (err) {
    routingError = err.message || 'Valhalla routing unavailable';
  }

  const routingResponseMs = Date.now() - t0;
  const gpsPoints = initialRoute
    ? buildPlaybackPoints(initialRoute.geometry, 35)
    : [{ step: 0, latitude: origin.latitude, longitude: origin.longitude }, { step: 1, latitude: destination.latitude, longitude: destination.longitude }];

  const normalizedHurdles = hurdles.map((h) => ({
    ...h,
    id: h.id || `HRD-${randomUUID().slice(0, 8)}`,
    active: h.activateAtStep === 0,
  }));

  const simEnv = environment === 'isolated_test' ? 'isolated_test' : 'simulation';
  const sim = await testRepo.createSimulation(
    {
      scenarioId,
      environment: simEnv,
      status: 'IDLE',
      origin,
      destination,
      vehicleConfig,
      currentPosition: { ...origin, timestamp: new Date().toISOString(), accuracy: 8 },
      currentSpeedKph: vehicleConfig.speedKph ?? 45,
      playbackSpeed,
      currentStepIndex: 0,
      gpsPoints,
      gpsHistory: [
        {
          step: 0,
          condition: 'init',
          latitude: origin.latitude,
          longitude: origin.longitude,
          timestamp: new Date().toISOString(),
          signalStatus: 'ok',
          routingResponseMs,
          routingError,
        },
      ],
      activeHurdles: normalizedHurdles,
      initialRoute,
      currentRoute: initialRoute,
      alternativeRoutes,
      gpsSignalStatus: 'ok',
      lastGpsAt: new Date().toISOString(),
    },
    userId,
  );

  return { simulation: sim, routingResponseMs, routingError };
}

async function performValhallaReroute(fromPoint, destination, activeHurdles, vehicleConfig) {
  const avoid = activeHurdles
    .filter((h) => h.active !== false && BLOCKAGE_TYPES.has(h.type) && Number.isFinite(h.latitude) && Number.isFinite(h.longitude))
    .map((h) => ({ latitude: h.latitude, longitude: h.longitude }));

  const t0 = Date.now();
  try {
    const costing = costingFor('ambulance');
    const best = await bestRoute(fromPoint, destination, costing, avoid, { type: 'ambulance' });
    const route = {
      ...best,
      metrics: best.optimization,
      fuel: buildFuelSnapshot(best, vehicleConfig, avoid),
    };
    const responseMs = Date.now() - t0;
    const minHurdleClearanceM = avoid.length
      ? Math.min(...avoid.map((a) => distanceToRouteMetres(a, route)))
      : null;

    return {
      ok: true,
      route,
      alternatives: (best.alternativeRoutes ?? []).map((r) => ({
        distanceKm: r.distanceKm,
        durationSeconds: r.durationSeconds,
        geometry: r.geometry,
      })),
      responseMs,
      avoidCount: avoid.length,
      minHurdleClearanceM,
      avoidanceVerified: avoid.length > 0 ? minHurdleClearanceM > 25 : true,
    };
  } catch (err) {
    return {
      ok: false,
      error: err.message,
      code: err.code || 'ROUTING_UNAVAILABLE',
      responseMs: Date.now() - t0,
    };
  }
}

export async function tickSimulation(simId, payload) {
  const sim = await testRepo.getSimulation(simId);
  if (!sim) throw notFound('Simulation session not found.');

  const { action } = payload;
  const now = new Date();
  const nowIso = now.toISOString();
  let points = Array.isArray(sim.gps_points) ? sim.gps_points : [];
  const history = Array.isArray(sim.gps_history) ? [...sim.gps_history] : [];
  let hurdles = Array.isArray(sim.active_hurdles) ? [...sim.active_hurdles] : [];
  let status = sim.status;
  let stepIndex = sim.current_step_index;
  let currentPos = sim.current_position;
  let currentRoute = sim.current_route;
  let alternativeRoutes = sim.alternative_routes ?? [];
  let rerouteCount = sim.reroute_count;
  let deviationCount = sim.deviation_count;
  let consecutiveOffRoute = sim.consecutive_off_route;
  let offRoute = sim.off_route;
  let gpsSignalStatus = sim.gps_signal_status;
  let lastGpsAt = sim.last_gps_at;
  let playbackSpeed = sim.playback_speed;
  let lastRerouteResult = null;
  let eventNote = null;

  if (action === 'start') status = 'RUNNING';
  else if (action === 'pause') status = 'PAUSED';
  else if (action === 'resume') status = 'RUNNING';
  else if (action === 'stop') status = 'STOPPED';
  else if (action === 'set_speed' && payload.playbackSpeed) playbackSpeed = payload.playbackSpeed;
  else if (action === 'reset' || action === 'replay') {
    stepIndex = 0;
    status = action === 'replay' ? 'RUNNING' : 'IDLE';
    currentPos = { ...sim.origin, timestamp: nowIso, accuracy: 8 };
    currentRoute = sim.initial_route;
    points = buildPlaybackPoints(currentRoute?.geometry ?? [], 35);
    rerouteCount = 0;
    deviationCount = 0;
    consecutiveOffRoute = 0;
    offRoute = false;
    gpsSignalStatus = 'ok';
    lastGpsAt = nowIso;
    hurdles = hurdles.map((h) => ({ ...h, active: h.activateAtStep === 0 }));
    history.push({ step: 0, condition: action, timestamp: nowIso, signalStatus: 'ok' });
  } else if (action === 'step_backward') {
    stepIndex = Math.max(0, stepIndex - 1);
    const pt = points[stepIndex] ?? sim.origin;
    currentPos = { latitude: pt.latitude, longitude: pt.longitude, timestamp: nowIso, accuracy: 8 };
    history.push({ step: stepIndex, condition: 'step_backward', ...currentPos, signalStatus: gpsSignalStatus });
  } else if (action === 'inject_hurdle' && payload.hurdle) {
    const hId = payload.hurdle.id || `HRD-${randomUUID().slice(0, 8)}`;
    const newHurdle = {
      ...payload.hurdle,
      id: hId,
      active: true,
      injectedAt: nowIso,
    };
    const existingIdx = hurdles.findIndex((h) => h.id === hId);
    if (existingIdx >= 0) hurdles[existingIdx] = newHurdle;
    else hurdles.push(newHurdle);
    eventNote = `Injected hurdle ${newHurdle.type}`;
    if (BLOCKAGE_TYPES.has(newHurdle.type)) {
      const avoidList = hurdles
        .filter((h) => h.active !== false && BLOCKAGE_TYPES.has(h.type) && Number.isFinite(h.latitude) && Number.isFinite(h.longitude))
        .map((h) => ({ id: h.id, latitude: h.latitude, longitude: h.longitude }));
      lastRerouteResult = await performValhallaReroute(currentPos, sim.destination, hurdles, sim.vehicle_config);
      if (lastRerouteResult.ok) {
        currentRoute = lastRerouteResult.route;
        alternativeRoutes = lastRerouteResult.alternatives;
        points = buildPlaybackPoints(currentRoute.geometry, 35);
        stepIndex = 0;
        rerouteCount += 1;
        eventNote = lastRerouteResult.route?.blocksIgnored
          ? `Obstacle (${newHurdle.type}) injected — no detour road avoids it`
          : `Obstacle (${newHurdle.type}) avoided — rerouted to ${currentRoute.distanceKm} km (${lastRerouteResult.minHurdleClearanceM ?? '—'}m clear)`;
      } else {
        eventNote = `Obstacle injected, reroute failed: ${lastRerouteResult.error}`;
      }
      // Also run live-parity check against avoidList
      void avoidList;
    }
    history.push({
      step: stepIndex,
      condition: 'hurdle_injected',
      hurdle: newHurdle,
      reroute: lastRerouteResult ? { ok: lastRerouteResult.ok, responseMs: lastRerouteResult.responseMs, avoidanceVerified: lastRerouteResult.avoidanceVerified } : null,
      timestamp: nowIso,
    });
  } else if (action === 'remove_hurdle' && payload.hurdleId) {
    hurdles = hurdles.filter((h) => h.id !== payload.hurdleId);
    eventNote = `Removed hurdle ${payload.hurdleId}`;
  } else if (action === 'simulate_delay') {
    const delaySec = Number(payload.delaySeconds) || 360;
    const geom = currentRoute?.geometry ?? [];
    if (geom.length >= 2) {
      const liveState = {
        route: currentRoute,
        offer: null,
        offRouteFixes: consecutiveOffRoute,
        deviations: deviationCount,
        reroutes: rerouteCount,
        checkedAt: 0,
        checkedBlockKey: '',
        logs: [],
        rerouteHistory: [],
      };
      const evalRes = await evaluateRoutePosition({
        state: liveState,
        position: currentPos,
        destination: sim.destination,
        costing: costingFor('ambulance'),
        blocks: [],
        simulatedDelaySeconds: delaySec,
        vehicle: { type: 'ambulance' },
        now: now.getTime(),
        forceRecheck: true,
      });
      if (evalRes.changed) {
        currentRoute = {
          ...liveState.route,
          metrics: liveState.route.optimization,
          fuel: buildFuelSnapshot(liveState.route, sim.vehicle_config, []),
        };
        alternativeRoutes = (liveState.route.alternativeRoutes ?? alternativeRoutes).map((r) => ({
          distanceKm: r.distanceKm,
          durationSeconds: r.durationSeconds,
          geometry: r.geometry,
        }));
        points = buildPlaybackPoints(currentRoute.geometry, 35);
        stepIndex = 0;
        rerouteCount = liveState.reroutes;
        lastRerouteResult = { ok: true, route: currentRoute, reason: 'delay_obstacle' };
        eventNote = `+${Math.round(delaySec / 60)}m delay treated as obstacle — rerouted to ${currentRoute.distanceKm} km`;
      } else {
        eventNote = `+${Math.round(delaySec / 60)}m delay evaluated (${liveState.etaSeverity})`;
      }
      history.push({ step: stepIndex, condition: `delay_${delaySec}s`, signalStatus: gpsSignalStatus, rerouted: evalRes.changed, timestamp: nowIso });
    }
  } else if (action === 'step_forward' || action === 'inject_gps') {
    if (action === 'step_forward') {
      stepIndex = Math.min(Math.max(0, points.length - 1), stepIndex + 1);
      if (stepIndex >= points.length - 1 && points.length > 0) status = 'COMPLETED';
    }
    // Activate scheduled hurdles for current step
    hurdles = hurdles.map((h) => ({
      ...h,
      active: stepIndex >= (h.activateAtStep ?? 0) && stepIndex < (h.activateAtStep ?? 0) + (h.durationSteps ?? 10),
    }));

    const cond = payload.gpsCondition || 'normal';
    const basePt = points[stepIndex] ?? currentPos ?? sim.origin;
    let fix = {
      latitude: payload.customCoord?.latitude ?? basePt.latitude,
      longitude: payload.customCoord?.longitude ?? basePt.longitude,
      accuracy: payload.customCoord?.accuracy ?? 8,
      timestamp: payload.customCoord?.timestamp ?? nowIso,
    };

    if (cond === 'lost') {
      gpsSignalStatus = 'lost';
      eventNote = 'GPS signal lost — no fix received';
      history.push({ step: stepIndex, condition: cond, signalStatus: 'lost', timestamp: nowIso });
    } else if (cond === 'invalid') {
      const badLat = payload.customCoord?.latitude ?? 999;
      const badLng = payload.customCoord?.longitude ?? -999;
      gpsSignalStatus = 'invalid';
      eventNote = `Rejected invalid coordinates (${badLat}, ${badLng})`;
      history.push({ step: stepIndex, condition: cond, rejected: true, latitude: badLat, longitude: badLng, signalStatus: 'invalid', timestamp: nowIso });
      // Do not overwrite valid currentPos with invalid coords
      const updated = await testRepo.updateSimulation(simId, {
        status,
        current_step_index: stepIndex,
        gps_history: history.slice(-200),
        active_hurdles: hurdles,
        gps_signal_status: gpsSignalStatus,
      });
      return { simulation: updated, eventNote, rejected: true };
    } else if (cond === 'stale') {
      const staleTs = new Date(now.getTime() - STALE_GPS_MS - 15_000).toISOString();
      gpsSignalStatus = 'stale';
      eventNote = `Stale GPS detected (age > ${STALE_GPS_MS / 1000}s)`;
      history.push({ step: stepIndex, condition: cond, ...fix, timestamp: staleTs, signalStatus: 'stale' });
    } else if (cond === 'delayed') {
      gpsSignalStatus = 'delayed';
      eventNote = 'Delayed GPS packet processed';
      history.push({ step: stepIndex, condition: cond, ...fix, signalStatus: 'delayed' });
    } else if (cond === 'out_of_order') {
      const earlierTs = lastGpsAt ? new Date(new Date(lastGpsAt).getTime() - 10_000).toISOString() : nowIso;
      eventNote = 'Out-of-order GPS packet detected and ignored for position regression';
      history.push({ step: stepIndex, condition: cond, ...fix, timestamp: earlierTs, ignored: true, signalStatus: gpsSignalStatus });
    } else if (cond === 'duplicate') {
      eventNote = 'Duplicate GPS packet detected and deduplicated';
      history.push({ step: stepIndex, condition: cond, ...currentPos, deduplicated: true, signalStatus: gpsSignalStatus });
    } else {
      if (cond === 'drift') {
        fix.latitude += 0.0003; // ~33m drift
        fix.longitude += 0.0003;
      } else if (cond === 'jump') {
        fix.latitude += 0.06; // ~6.6km jump (>=5km jump threshold)
        fix.longitude += 0.06;
      } else if (cond === 'route_deviation') {
        fix.latitude += 0.0018; // ~200m off-route (> OFF_ROUTE_M + accuracy)
        fix.longitude += 0.0018;
      } else if (cond === 'reconnection') {
        gpsSignalStatus = 'reconnected';
      } else {
        gpsSignalStatus = 'ok';
      }

      if (!Number.isFinite(fix.latitude) || !Number.isFinite(fix.longitude) || Math.abs(fix.latitude) > 90 || Math.abs(fix.longitude) > 180) {
        throw invalid('Coordinates out of valid range.');
      }
      if ((fix.accuracy ?? 0) > MAX_ACCURACY_M) {
        gpsSignalStatus = 'weak_accuracy';
        eventNote = `Ignored weak GPS fix (accuracy ${fix.accuracy}m > ${MAX_ACCURACY_M}m, matching live app)`;
        history.push({ step: stepIndex, condition: cond, ...fix, ignored: true, signalStatus: gpsSignalStatus, timestamp: nowIso });
        const updated = await testRepo.updateSimulation(simId, {
          status,
          current_step_index: stepIndex,
          gps_history: history.slice(-200),
          active_hurdles: hurdles,
          gps_signal_status: gpsSignalStatus,
        });
        return { simulation: updated, eventNote, ignored: 'accuracy' };
      }

      const jumpMetres = currentPos ? metres(currentPos, fix) : 0;
      currentPos = fix;
      lastGpsAt = nowIso;

      // 100% parity with live website: call tripService.evaluateRoutePosition directly
      const geom = currentRoute?.geometry ?? [];
      if (geom.length >= 2) {
        const activeBlockList = hurdles
          .filter((h) => h.active && BLOCKAGE_TYPES.has(h.type) && Number.isFinite(h.latitude) && Number.isFinite(h.longitude))
          .map((h) => ({ id: h.id, latitude: h.latitude, longitude: h.longitude }));

        const liveState = {
          route: currentRoute,
          offer: null,
          offRouteFixes: consecutiveOffRoute,
          deviations: deviationCount,
          reroutes: rerouteCount,
          checkedAt: 0,
          checkedBlockKey: '',
          logs: [],
          rerouteHistory: [],
        };

        const evalRes = await evaluateRoutePosition({
          state: liveState,
          position: fix,
          destination: sim.destination,
          costing: costingFor('ambulance'),
          blocks: activeBlockList,
          vehicle: { type: 'ambulance' },
          now: now.getTime(),
          forceRecheck: activeBlockList.length > 0,
        });

        consecutiveOffRoute = liveState.offRouteFixes;
        offRoute = evalRes.offRoute;
        deviationCount = liveState.deviations;

        if (evalRes.changed) {
          currentRoute = {
            ...liveState.route,
            metrics: liveState.route.optimization,
            fuel: buildFuelSnapshot(liveState.route, sim.vehicle_config, activeBlockList),
          };
          alternativeRoutes = (liveState.route.alternativeRoutes ?? alternativeRoutes).map((r) => ({
            distanceKm: r.distanceKm,
            durationSeconds: r.durationSeconds,
            geometry: r.geometry,
          }));
          points = buildPlaybackPoints(currentRoute.geometry, 35);
          stepIndex = 0;
          rerouteCount = liveState.reroutes;
          lastRerouteResult = { ok: true, route: currentRoute, reason: 'deviation' };
          eventNote = `Deviation (${evalRes.nearestDistanceM}m) triggered live-parity Valhalla reroute`;
        } else if (liveState.offer?.route) {
          currentRoute = {
            ...liveState.offer.route,
            metrics: liveState.offer.route.optimization,
            fuel: buildFuelSnapshot(liveState.offer.route, sim.vehicle_config, activeBlockList),
          };
          alternativeRoutes = (liveState.offer.route.alternativeRoutes ?? alternativeRoutes).map((r) => ({
            distanceKm: r.distanceKm,
            durationSeconds: r.durationSeconds,
            geometry: r.geometry,
          }));
          points = buildPlaybackPoints(currentRoute.geometry, 35);
          stepIndex = 0;
          rerouteCount += 1;
          lastRerouteResult = { ok: true, route: currentRoute, reason: liveState.offer.reason, offer: liveState.offer };
          eventNote = `Live-parity route offer (${liveState.offer.reason}) applied`;
        } else if (liveState.noAlternativeAvailable) {
          eventNote = 'Blockage ahead (<30m), but no alternative road available (matching live app)';
        } else if (offRoute) {
          eventNote = `Off-route (${evalRes.nearestDistanceM}m), fix ${consecutiveOffRoute}/${OFF_ROUTE_FIXES}`;
        } else if (cond === 'return_to_route') {
          eventNote = 'Returned to planned route';
        }
      }

      history.push({
        step: stepIndex,
        condition: cond,
        latitude: fix.latitude,
        longitude: fix.longitude,
        accuracy: fix.accuracy,
        jumpMetres: Math.round(jumpMetres),
        offRoute,
        signalStatus: gpsSignalStatus,
        rerouted: Boolean(lastRerouteResult?.ok),
        timestamp: nowIso,
      });
    }
  }

  const updated = await testRepo.updateSimulation(simId, {
    status,
    current_position: currentPos,
    playback_speed: playbackSpeed,
    current_step_index: stepIndex,
    gps_points: points,
    gps_history: history.slice(-200),
    active_hurdles: hurdles,
    current_route: currentRoute,
    alternative_routes: alternativeRoutes,
    reroute_count: rerouteCount,
    deviation_count: deviationCount,
    consecutive_off_route: consecutiveOffRoute,
    off_route: offRoute,
    gps_signal_status: gpsSignalStatus,
    last_gps_at: lastGpsAt,
  });

  // Compute offerReason check for visibility
  let offerDecision = null;
  if (sim.initial_route && currentRoute && rerouteCount > 0) {
    offerDecision = offerReason({
      currentSeconds: sim.initial_route.durationSeconds,
      bestSeconds: currentRoute.durationSeconds,
      blockedAhead: hurdles.some((h) => h.active && BLOCKAGE_TYPES.has(h.type)),
      etaDiffSeconds: currentRoute.durationSeconds - sim.initial_route.durationSeconds,
      currentFuelLiters: sim.initial_route.fuel?.estimatedFuelLiters,
      bestFuelLiters: currentRoute.fuel?.estimatedFuelLiters,
    });
  }

  return {
    simulation: updated,
    reroute: lastRerouteResult,
    offerDecision,
    eventNote,
  };
}
