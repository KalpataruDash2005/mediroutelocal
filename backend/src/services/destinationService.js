import { env } from '../config/env.js';
import { withTransaction } from '../config/database/postgres.js';
import {
  destinations,
  facilities,
  incidents,
  optimizationRuns,
  receiving,
} from '../repositories/postgres/index.js';
import { AppError, conflict, invalid, notFound, versionConflict } from '../utils/errors.js';
import { record } from './auditService.js';
import { toCandidate, withRoadFigures } from './candidates.js';
import { eligibilityProblems } from './eligibility.js';
import { assertActive, buildDetail, requireIncident } from './incidentService.js';
import * as optimizer from './optimizerClient.js';
import { routeOrigin } from './routeOrigin.js';

const NO_ROUTE = Object.freeze({
  distanceKm: null,
  etaMinutes: null,
  routeProvider: 'unavailable',
  routeDataAt: null,
});

/** Best effort and outside the transaction: an optimizer outage never delays confirmation (D16). */
async function estimateRoute(ctx, incident, facilityId) {
  const facility = await facilities.findFacilityById(ctx.tenantId, facilityId);
  const codes = (await incidents.listRequirements(ctx.tenantId, incident.id)).map((r) => r.code);
  if (!facility || !codes.length) return NO_ROUTE;
  const origin = await routeOrigin(ctx.tenantId, incident);
  try {
    const referenceTime = new Date();
    const result = await optimizer.evaluate(
      await withRoadFigures({
        requestId: ctx.requestId,
        simulation: true,
        referenceTime: referenceTime.toISOString(),
        objective: 'eta',
        origin: { latitude: origin.latitude, longitude: origin.longitude },
        requiredCapabilities: codes,
        statusFreshnessMinutes: env.STATUS_FRESHNESS_MINUTES,
        candidates: [toCandidate(facility, 'accepted')],
      }),
      { timeoutMs: 3000 },
    );
    const [entry] = result.ranked;
    if (!entry) return NO_ROUTE;
    return {
      distanceKm: entry.distanceKm,
      etaMinutes: entry.etaMinutes,
      routeProvider: result.routeProvider.name,
      routeDataAt: referenceTime,
    };
  } catch (error) {
    if (error.code === 'OPTIMIZER_UNAVAILABLE') return NO_ROUTE;
    throw error;
  }
}

/** Human confirmation of a destination or of a change, in one transaction holding the incident lock. */
export async function confirmDestination(ctx, incidentId, { facilityId, expectedVersion, reason }) {
  const before = await requireIncident(ctx, incidentId);
  const route = await estimateRoute(ctx, before, facilityId);

  await withTransaction(async (db) => {
    const incident = await requireIncident(ctx, incidentId, { lock: 'update' }, db);
    if (incident.version !== expectedVersion) throw versionConflict();
    assertActive(incident);
    if (incident.selectedFacilityId === facilityId) {
      throw conflict('This facility is already the confirmed destination.');
    }
    const changing = Boolean(incident.selectedFacilityId);
    if (changing && !reason) throw invalid('A reason is required to change the destination.');

    // Share lock: a concurrent status or capability report cannot interleave with this decision.
    const facility = await facilities.findFacilityById(ctx.tenantId, facilityId, { lock: 'share' }, db);
    if (!facility) throw notFound('Facility');
    const codes = (await incidents.listRequirements(ctx.tenantId, incidentId, db)).map((r) => r.code);
    if (!codes.length) throw conflict('Record the care requirements first.');
    const requests = (await receiving.listReceivingRequests(ctx.tenantId, { incidentId }, db)).filter(
      (r) => r.facilityId === facilityId,
    );
    const problems = eligibilityProblems(facility, codes, requests);
    if (problems.length) {
      throw new AppError('FACILITY_NOT_ELIGIBLE', 'This facility cannot receive the patient.', {
        details: [{ facilityId, name: facility.name, reasons: problems }],
      });
    }
    const open = requests.find((r) => r.status === 'accepted');
    const accepted =
      open && (await receiving.findReceivingRequestById(ctx.tenantId, open.id, { lock: 'update' }, db));
    if (accepted?.status !== 'accepted') {
      throw new AppError('ACCEPTANCE_REQUIRED', 'The facility has not accepted this patient.');
    }

    const run = await optimizationRuns.findLatestOptimizationRun(ctx.tenantId, incidentId, db);
    const decision = await destinations.createDestinationDecision(
      {
        tenantId: ctx.tenantId,
        incidentId,
        facilityId,
        previousFacilityId: incident.selectedFacilityId,
        decisionType: changing ? 'change' : 'selection',
        confirmedBy: ctx.userId,
        reason,
        receivingRequestId: accepted.id,
        optimizationRunId: run?.id,
        ...route,
      },
      db,
    );
    await incidents.updateIncident(
      ctx.tenantId,
      incidentId,
      { status: 'destination_confirmed', selectedFacilityId: facilityId },
      { expectedVersion },
      db,
    );
    // Release the other facilities that were asked.
    const released = await receiving.cancelOpenReceivingRequests(
      ctx.tenantId,
      incidentId,
      { exceptFacilityId: facilityId },
      db,
    );
    await record(
      ctx,
      changing ? 'destination.changed' : 'destination.confirmed',
      {
        incidentId,
        targetType: 'destination_decision',
        targetId: decision.id,
        reason,
        details: {
          facilityId,
          previousFacilityId: incident.selectedFacilityId,
          routeProvider: route.routeProvider,
          cancelledRequests: released.map((r) => r.id),
        },
      },
      db,
    );
  });
  return buildDetail(ctx, incidentId);
}
