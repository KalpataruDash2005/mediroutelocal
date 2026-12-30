import { randomUUID } from 'node:crypto';
import * as navigation from '../../repositories/postgres/navigation.js';
import { conflict, notFound } from '../../utils/errors.js';
import { logger } from '../../utils/logger.js';
import { costingFor } from './costing.js';
import { lineMetres, metres, nearestOnLine, viaPoints } from './geo.js';
import { BLOCK_NEAR_M, OFF_ROUTE_FIXES, OFF_ROUTE_M, RECHECK_MS, offerReason } from './rerouteRule.js';
import * as tomtom from './tomtomClient.js';
import * as traffic from './trafficService.js';
import * as router from './valhallaClient.js';

const AREA_PAD_DEGREES = 0.05;
const MAX_ACCURACY_M = 100;
const SAMPLE_MIN_S = 3;
const SAMPLE_MAX_S = 60;
const SAMPLE_MAX_KPH = 150;
const ENDPOINT_M = 150; // standing at the pickup or hospital is not congestion
const SAME_ROAD_M = 20;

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

/** Fastest route that avoids reported blocks; if none exists, says that the blocks were ignored. */
async function bestRoute(from, to, costing, blocks) {
  try {
    return { ...(await router.route([from, to], costing, { avoid: blocks })), blocksIgnored: false };
  } catch (error) {
    if (error.code !== 'NO_ROUTE' || !blocks.length) throw error;
    return { ...(await router.route([from, to], costing)), blocksIgnored: true };
  }
}

export async function planRoute({ origin, destination, vehicle }) {
  const blocks = await activeBlocks(areaAround(origin, destination));
  const route = await bestRoute(origin, destination, costingFor(vehicle), blocks);
  return { ...route, traffic: trafficNote() };
}

const present = (trip, state = trip.state) => ({
  tripId: trip.id,
  status: trip.status,
  vehicle: trip.vehicle,
  destination: trip.destination,
  route: state.route,
  offer: state.offer,
  traffic: trafficNote(),
});

export async function startTrip(clientId, { origin, destination, vehicle }) {
  const route = await planRoute({ origin, destination, vehicle });
  delete route.traffic;
  const state = { route, offer: null, offRouteFixes: 0, checkedAt: Date.now(), last: null };
  return present(await navigation.insertTrip({ clientId, origin, destination, vehicle, state }));
}

async function ownTrip(clientId, tripId) {
  const trip = await navigation.findTrip(clientId, tripId);
  if (!trip) throw notFound('Trip');
  return trip;
}

export const getTrip = async (clientId, tripId) => present(await ownTrip(clientId, tripId));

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

export async function addPosition({ id: clientId, simulated }, tripId, input) {
  const trip = await ownTrip(clientId, tripId);
  if (trip.status !== 'active') throw conflict('This trip has ended.');
  const now = Date.now();
  const state = { ...trip.state };
  const accuracy = input.accuracy ?? 0;
  if (accuracy > MAX_ACCURACY_M) return { ...present(trip), ignored: 'accuracy', changed: false };

  const position = { ...input, at: now };
  const line = state.route.geometry;
  const nearest = nearestOnLine(position, line);
  const offRoute = nearest.distance > OFF_ROUTE_M + accuracy;
  state.offRouteFixes = offRoute ? state.offRouteFixes + 1 : 0;
  state.last = {
    latitude: position.latitude,
    longitude: position.longitude,
    at: now,
    edges: await learnSpeed(trip, state.last, position, simulated),
  };

  const costing = costingFor(trip.vehicle);
  const blocks = await activeBlocks(areaAround(position, trip.destination));
  const remaining = [[position.latitude, position.longitude], ...line.slice(nearest.segment + 1)];
  const blockedAhead =
    !state.route.blocksIgnored && blocks.some((b) => nearestOnLine(b, remaining).distance < BLOCK_NEAR_M);
  let changed = false;

  if (state.offRouteFixes >= OFF_ROUTE_FIXES) {
    // The old route no longer applies, so there is nothing for the driver to choose between.
    state.route = await bestRoute(position, trip.destination, costing, blocks);
    Object.assign(state, { offer: null, offRouteFixes: 0, checkedAt: now });
    changed = true;
  } else if (!offRoute && (now - state.checkedAt >= RECHECK_MS || (blockedAhead && !state.offer))) {
    state.checkedAt = now;
    const best = await bestRoute(position, trip.destination, costing, blocks);
    let currentSeconds = null;
    try {
      const current = await router.route([position, trip.destination], costing, { via: viaPoints(remaining) });
      currentSeconds = current.durationSeconds;
    } catch (error) {
      if (error.code !== 'NO_ROUTE') throw error;
    }
    // Keep the arrival time honest: `durationSeconds` is the whole route at the speeds seen now.
    const share = lineMetres(remaining) / lineMetres(line);
    if (currentSeconds !== null && share > 0.05) {
      state.route = { ...state.route, durationSeconds: Math.round(currentSeconds / Math.min(1, share)) };
    }
    const reason = offerReason({ currentSeconds, bestSeconds: best.durationSeconds, blockedAhead });
    // A report on a neighbouring road can leave the best route unchanged: nothing to offer then.
    const same = best.geometry.every(([lat, lng]) => nearestOnLine({ latitude: lat, longitude: lng }, remaining).distance < SAME_ROAD_M);
    state.offer = reason && !same
      ? {
          offerId: randomUUID(),
          reason,
          savingSeconds: currentSeconds === null ? null : currentSeconds - best.durationSeconds,
          route: best,
        }
      : null;
  }

  await navigation.updateTrip(trip.id, { state });
  return { ...present(trip, state), offRoute, changed };
}

export async function acceptOffer(clientId, tripId, offerId) {
  const trip = await ownTrip(clientId, tripId);
  const { offer } = trip.state;
  if (trip.status !== 'active' || offer?.offerId !== offerId) {
    throw conflict('That route offer is no longer available.');
  }
  const state = { ...trip.state, route: offer.route, offer: null, offRouteFixes: 0 };
  await navigation.updateTrip(trip.id, { state });
  return present(trip, state);
}

export async function endTrip({ id: clientId, simulated }, tripId) {
  const trip = await ownTrip(clientId, tripId);
  await navigation.updateTrip(trip.id, { status: 'ended' });
  if (simulated) await traffic.forgetTrip(trip.id);
  return { tripId, status: 'ended' };
}

export const addReport = (clientId, report) => navigation.insertReport({ ...report, clientId });

export const listTraffic = (area) => traffic.roads(area);

export const listReports = (area) => navigation.listActiveReports(area);

export async function removeReport(clientId, reportId) {
  if (!(await navigation.expireReport(clientId, reportId))) throw notFound('Report');
  return { id: reportId, removed: true };
}
