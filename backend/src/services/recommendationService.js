import { randomUUID } from 'node:crypto';
import { env } from '../config/env.js';
import { withTransaction } from '../config/database/postgres.js';
import {
  ambulances,
  facilities,
  incidents,
  optimizationRuns,
  outbox,
  receiving,
} from '../repositories/postgres/index.js';
import { optimizationRunDocuments } from '../repositories/mongodb/index.js';
import { MAX_CANDIDATES, RUN_RECORDED_EVENT } from '../constants/index.js';
import { availabilityOf } from '../utils/availability.js';
import { conflict, notFound } from '../utils/errors.js';
import { logger } from '../utils/logger.js';
import { record } from './auditService.js';
import { toCandidate } from './candidates.js';
import { eligibilityProblems, receivingStatusOf } from './eligibility.js';
import { expireDueRequests } from './expiryService.js';
import { assertActive, requireIncident } from './incidentService.js';
import * as optimizer from './optimizerClient.js';
import { dispatchOutbox } from './outboxService.js';

/** Pickup location, or the ambulance's last recorded position once a destination is confirmed. */
export async function routeOrigin(tenantId, incident) {
  if (incident.status === 'destination_confirmed' && incident.ambulanceId) {
    const ambulance = await ambulances.findAmbulanceById(tenantId, incident.ambulanceId);
    if (ambulance?.location) {
      const { latitude, longitude, source, recordedAt } = ambulance.location;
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

/** The optimizer takes at most 500 candidates: keep capable ones first, then the nearest. */
function limitCandidates(all, codes, origin) {
  if (all.length <= MAX_CANDIDATES) return all;
  const score = (f) => {
    const incapable = eligibilityProblems(f, codes).length === 0 ? 0 : 1;
    const dx = (f.longitude - origin.longitude) * Math.cos((origin.latitude * Math.PI) / 180);
    return incapable * 1e9 + (f.latitude - origin.latitude) ** 2 + dx ** 2;
  };
  return [...all].sort((a, b) => score(a) - score(b)).slice(0, MAX_CANDIDATES);
}

const groupByFacility = (requests) => Map.groupBy(requests, (r) => r.facilityId);

export async function recommend(ctx, incidentId, { objective }) {
  const incident = await requireIncident(ctx, incidentId);
  assertActive(incident);
  await expireDueRequests({ tenantId: ctx.tenantId });
  const codes = (await incidents.listRequirements(ctx.tenantId, incidentId)).map((r) => r.code);
  if (!codes.length) throw conflict('Record the care requirements first.');

  const origin = await routeOrigin(ctx.tenantId, incident);
  const all = await facilities.listFacilities(ctx.tenantId, { activeOnly: true });
  const considered = limitCandidates(all, codes, origin);
  const requests = groupByFacility(await receiving.listReceivingRequests(ctx.tenantId, { incidentId }));

  const runId = randomUUID();
  const request = {
    requestId: runId,
    simulation: true, // no authorized routing provider exists (D8)
    referenceTime: new Date().toISOString(),
    objective,
    origin: { latitude: origin.latitude, longitude: origin.longitude },
    requiredCapabilities: codes,
    statusFreshnessMinutes: env.STATUS_FRESHNESS_MINUTES,
    candidates: considered.map((f) => toCandidate(f, receivingStatusOf(requests.get(f.id) ?? []))),
  };
  const started = Date.now();
  const result = await optimizer.evaluate(request);
  const durationMs = Date.now() - started;

  // Re-check every hard constraint: an ineligible facility is never ranked, whatever the optimizer says.
  const byId = new Map(considered.map((f) => [f.id, f]));
  const ranked = [];
  const excluded = result.excluded.map(({ facilityId, name, reasons }) => ({ facilityId, name, reasons }));
  for (const entry of result.ranked) {
    const facility = byId.get(entry.facilityId);
    if (!facility) continue;
    const own = requests.get(facility.id) ?? [];
    const problems = eligibilityProblems(facility, codes, own);
    if (problems.length) {
      excluded.push({ facilityId: facility.id, name: facility.name, reasons: problems });
      continue;
    }
    const receivingStatus = receivingStatusOf(own);
    ranked.push({
      facilityId: facility.id,
      name: facility.name,
      latitude: facility.latitude,
      longitude: facility.longitude,
      rank: ranked.length + 1,
      distanceKm: entry.distanceKm,
      etaMinutes: entry.etaMinutes,
      availability: entry.availability,
      receivingStatus,
      selectable: receivingStatus === 'accepted',
      explanation: entry.explanation,
    });
  }

  const assumptions = [origin.note, ...result.assumptions];
  if (all.length > considered.length) {
    assumptions.push(`Only ${MAX_CANDIDATES} of ${all.length} facilities were evaluated.`);
  }
  const createdAt = new Date().toISOString();
  const recommendation = {
    runId,
    createdAt,
    status: ranked.length ? 'feasible' : 'infeasible',
    message: ranked.length
      ? result.message
      : 'No facility meets all hard requirements. Review the exclusions and escalate manually.',
    isSimulated: result.isSimulated,
    routeProvider: result.routeProvider,
    objective,
    assumptions,
    ranked,
    excluded,
  };

  await withTransaction(async (db) => {
    await optimizationRuns.createOptimizationRun(
      {
        id: runId,
        tenantId: ctx.tenantId,
        incidentId,
        objective,
        status: recommendation.status,
        provider: result.routeProvider.name,
        isSimulated: result.isSimulated,
        durationMs,
        requestedBy: ctx.userId,
      },
      db,
    );
    await outbox.createOutboxEvent(
      {
        tenantId: ctx.tenantId,
        eventType: RUN_RECORDED_EVENT,
        payload: { runId, incidentId, request, response: recommendation, createdAt },
      },
      db,
    );
    await record(
      ctx,
      'recommendation.generated',
      {
        incidentId,
        targetType: 'optimization_run',
        targetId: runId,
        details: { objective, status: recommendation.status, rankedCount: ranked.length },
      },
      db,
    );
  });
  return recommendation;
}

/** The stored document, delivering pending outbox events first if needed. Null while unavailable. */
async function storedRun(ctx, runId) {
  try {
    let document = await optimizationRunDocuments.findRunDocument(ctx.tenantId, runId);
    if (!document) {
      await dispatchOutbox();
      document = await optimizationRunDocuments.findRunDocument(ctx.tenantId, runId);
    }
    return document;
  } catch (error) {
    logger.warn('optimization document unavailable', { requestId: ctx.requestId, error: error.message });
    return null;
  }
}

/** A stored recommendation must not look current: availability and receiving state are recomputed. */
async function refresh(ctx, incidentId, stored) {
  const codes = (await incidents.listRequirements(ctx.tenantId, incidentId)).map((r) => r.code);
  const requests = groupByFacility(await receiving.listReceivingRequests(ctx.tenantId, { incidentId }));
  const current = new Map((await facilities.listFacilities(ctx.tenantId)).map((f) => [f.id, f]));
  const ranked = [];
  const excluded = [...stored.excluded];
  for (const entry of stored.ranked) {
    const facility = current.get(entry.facilityId);
    if (!facility) continue;
    const own = requests.get(facility.id) ?? [];
    const problems = eligibilityProblems(facility, codes, own);
    if (problems.length) {
      excluded.push({ facilityId: facility.id, name: facility.name, reasons: problems });
      continue;
    }
    const { state, status, reportedAt, source } = availabilityOf(
      facility.latestStatus,
      env.STATUS_FRESHNESS_MINUTES,
    );
    const receivingStatus = receivingStatusOf(own);
    const changed =
      state !== entry.availability.state ||
      status !== entry.availability.status ||
      receivingStatus !== entry.receivingStatus;
    ranked.push({
      ...entry,
      rank: ranked.length + 1,
      availability: { state, status, reportedAt, source },
      receivingStatus,
      selectable: receivingStatus === 'accepted',
      explanation: changed
        ? [
            ...entry.explanation,
            'Conditions have changed since this recommendation was calculated; the fields shown are current.',
          ]
        : entry.explanation,
    });
  }
  return { ...stored, status: ranked.length ? 'feasible' : 'infeasible', ranked, excluded };
}

export async function latest(ctx, incidentId) {
  await requireIncident(ctx, incidentId);
  const run = await optimizationRuns.findLatestOptimizationRun(ctx.tenantId, incidentId);
  if (!run) return null;
  const document = await storedRun(ctx, run.id);
  return document ? refresh(ctx, incidentId, document.response) : null;
}

export async function getRun(ctx, runId) {
  const run = await optimizationRuns.findOptimizationRunById(ctx.tenantId, runId);
  if (!run) throw notFound('Optimization run');
  await requireIncident(ctx, run.incidentId);
  const document = await storedRun(ctx, runId);
  return {
    id: run.id,
    incidentId: run.incidentId,
    status: run.status,
    createdAt: run.createdAt,
    documentStatus: document ? 'stored' : 'pending',
    request: document?.request ?? null,
    response: document?.response ?? null,
  };
}
