import { withTransaction } from '../config/database/postgres.js';
import {
  ambulances,
  audit,
  destinations,
  facilities,
  incidents,
  receiving,
  reference,
} from '../repositories/postgres/index.js';
import {
  ACTIVE_INCIDENT_STATUSES,
  DETAIL_VIEW_AUDIT_WINDOW_MS,
  POSITION_MAX_AGE_MS,
} from '../constants/index.js';
import { CLOSED_INCIDENT_STATUSES } from '../models/constants.js';
import { conflict, invalid, notFound, versionConflict } from '../utils/errors.js';
import { presentEvent, record } from './auditService.js';
import { alertsFor, alertsOf } from './alertService.js';
import { expireDueRequests } from './expiryService.js';
import { presentFacility } from './facilityService.js';
import { presentRequest, presentSummary } from './presenters.js';

/** Loads an incident visible to the actor; an ambulance operator only sees their own ambulance's. */
export async function requireIncident(ctx, incidentId, options, db) {
  const incident = await incidents.findIncidentById(ctx.tenantId, incidentId, options, db);
  if (!incident || (ctx.ambulanceScope && incident.ambulanceId !== ctx.ambulanceScope)) {
    throw notFound('Incident');
  }
  return incident;
}

export function assertActive(incident) {
  if (!ACTIVE_INCIDENT_STATUSES.includes(incident.status)) {
    throw conflict(`This is not possible while the incident is ${incident.status}.`);
  }
}

export async function buildDetail(ctx, incidentId) {
  const { tenantId } = ctx;
  const incident = await requireIncident(ctx, incidentId);
  const requirements = await incidents.listRequirements(tenantId, incidentId);
  const requests = await receiving.listReceivingRequests(tenantId, { incidentId });
  const decisions = await destinations.listDestinationDecisions(tenantId, incidentId);
  const facility = incident.selectedFacilityId
    ? await facilities.findFacilityById(tenantId, incident.selectedFacilityId)
    : null;
  const ambulance = incident.ambulanceId
    ? await ambulances.findAmbulanceById(tenantId, incident.ambulanceId)
    : null;
  const reports = await audit.listOpenDriverReports(tenantId, incidentId);
  const alerts = alertsOf({ incident, facility, requirements, requests, reports });
  return {
    ...presentSummary(incident, alerts),
    requirements: requirements.map(({ code, label }) => ({ code, label })),
    receivingRequests: requests.map(presentRequest),
    destinationDecisions: decisions.map((d) => ({
      id: d.id,
      facility: d.facility,
      previousFacility: d.previousFacility,
      decisionType: d.decisionType,
      confirmedBy: d.confirmedBy,
      confirmedAt: d.confirmedAt,
      reason: d.reason,
      distanceKm: d.distanceKm,
      etaMinutes: d.etaMinutes,
      routeProvider: d.routeProvider,
      routeDataAt: d.routeDataAt,
    })),
    destinationFacility: facility ? presentFacility(facility) : null,
    ambulanceLocation: ambulance?.location ?? null,
    alerts,
    arrivedAt: incident.arrivedAt,
    patientOnBoardAt: incident.patientOnBoardAt,
    ambulancePositionStale: ambulance?.location
      ? Date.now() - ambulance.location.recordedAt.getTime() > POSITION_MAX_AGE_MS
      : false,
    handoverCompletedAt: incident.handoverCompletedAt,
  };
}

// Clients poll the detail view; record access once per user and incident per window.
const viewed = new Map();

async function recordView(ctx, incidentId) {
  const key = `${ctx.userId}:${incidentId}`;
  const now = Date.now();
  if (now - (viewed.get(key) ?? 0) < DETAIL_VIEW_AUDIT_WINDOW_MS) return;
  if (viewed.size >= 10_000) viewed.clear();
  viewed.set(key, now);
  await record(ctx, 'incident.viewed', { incidentId, targetType: 'incident', targetId: incidentId });
}

export async function getIncident(ctx, incidentId) {
  await requireIncident(ctx, incidentId);
  await expireDueRequests({ tenantId: ctx.tenantId });
  const detail = await buildDetail(ctx, incidentId);
  await recordView(ctx, incidentId);
  return detail;
}

export async function listIncidents(ctx, { status }) {
  await expireDueRequests({ tenantId: ctx.tenantId });
  const rows = await incidents.listIncidents(ctx.tenantId, {
    status,
    ambulanceId: ctx.ambulanceScope ?? undefined,
  });
  const alerts = await alertsFor(ctx.tenantId, rows);
  return rows.map((row) => presentSummary(row, alerts.get(row.id)));
}

/** Locks the ambulance; the returned function marks it assigned (one active incident at a time). */
async function lockAmbulance(ctx, ambulanceId, db) {
  const ambulance = await ambulances.findAmbulanceById(ctx.tenantId, ambulanceId, { lock: 'update' }, db);
  if (!ambulance) throw notFound('Ambulance');
  return async () => {
    if (ambulance.status !== 'available') {
      throw conflict(`The ambulance is ${ambulance.status.replaceAll('_', ' ')}.`);
    }
    await ambulances.updateAmbulance(ctx.tenantId, ambulanceId, { status: 'assigned' }, db);
  };
}

async function releaseAmbulance(ctx, ambulanceId, db) {
  if (ambulanceId) {
    await ambulances.updateAmbulance(ctx.tenantId, ambulanceId, { status: 'available' }, db);
  }
}

export async function createIncident(ctx, input, idempotencyKey) {
  const result = await withTransaction(async (db) => {
    const replay = () =>
      idempotencyKey ? incidents.findIncidentByIdempotencyKey(ctx.tenantId, idempotencyKey, db) : null;
    let existing = await replay();
    if (existing) return { incident: existing, created: false };
    const claim = input.ambulanceId ? await lockAmbulance(ctx, input.ambulanceId, db) : null;
    // A concurrent request with the same key may have finished while we waited for the lock.
    existing = await replay();
    if (existing) return { incident: existing, created: false };
    const created = await incidents.createIncident(
      { ...input, tenantId: ctx.tenantId, createdBy: ctx.userId, idempotencyKey },
      db,
    );
    if (!created.created) return created;
    await claim?.();
    const { id } = created.incident;
    await record(
      ctx,
      'incident.created',
      {
        incidentId: id,
        targetType: 'incident',
        targetId: id,
        details: { ambulanceId: input.ambulanceId ?? null },
      },
      db,
    );
    return created;
  });
  return { created: result.created, incident: await buildDetail(ctx, result.incident.id) };
}

export async function assignAmbulance(ctx, incidentId, { ambulanceId }) {
  await withTransaction(async (db) => {
    const incident = await requireIncident(ctx, incidentId, { lock: 'update' }, db);
    assertActive(incident);
    if (incident.ambulanceId === ambulanceId) return;
    const claim = await lockAmbulance(ctx, ambulanceId, db);
    await claim();
    await releaseAmbulance(ctx, incident.ambulanceId, db);
    // A replacement ambulance does not have the patient yet.
    await incidents.updateIncident(
      ctx.tenantId,
      incidentId,
      { ambulanceId, patientOnBoardAt: null },
      undefined,
      db,
    );
    await record(
      ctx,
      'incident.ambulance_assigned',
      {
        incidentId,
        targetType: 'ambulance',
        targetId: ambulanceId,
        details: { previousAmbulanceId: incident.ambulanceId },
      },
      db,
    );
  });
  return buildDetail(ctx, incidentId);
}

/**
 * Changing requirements cancels open receiving requests (they were answered for other needs), except the
 * confirmed destination's, which is flagged by an alert instead.
 */
export async function setRequirements(ctx, incidentId, { capabilityCodes }) {
  const codes = [...new Set(capabilityCodes)];
  await withTransaction(async (db) => {
    const incident = await requireIncident(ctx, incidentId, { lock: 'update' }, db);
    assertActive(incident);
    const catalog = new Set((await reference.listCapabilities(db)).map((c) => c.code));
    const unknown = codes.filter((code) => !catalog.has(code));
    if (unknown.length) throw invalid(`Unknown capability: ${unknown.join(', ')}`);
    const before = (await incidents.listRequirements(ctx.tenantId, incidentId, db)).map((r) => r.code);
    if (before.length === codes.length && codes.every((code) => before.includes(code))) return;

    await incidents.replaceRequirements(ctx.tenantId, incidentId, codes, ctx.userId, db);
    const cancelled = before.length
      ? await receiving.cancelOpenReceivingRequests(
          ctx.tenantId,
          incidentId,
          { exceptFacilityId: incident.selectedFacilityId ?? undefined },
          db,
        )
      : [];
    await incidents.updateIncident(
      ctx.tenantId,
      incidentId,
      {
        requirementsRecordedBy: ctx.userId,
        requirementsRecordedAt: new Date(),
        status: incident.status === 'awaiting_acceptance' && cancelled.length ? 'open' : undefined,
      },
      undefined,
      db,
    );
    await record(
      ctx,
      'incident.requirements_recorded',
      {
        incidentId,
        targetType: 'incident',
        targetId: incidentId,
        details: { before, after: codes, cancelledRequests: cancelled.map((r) => r.id) },
      },
      db,
    );
    if (incident.status !== 'destination_confirmed') return;
    const facility = await facilities.findFacilityById(
      ctx.tenantId,
      incident.selectedFacilityId,
      undefined,
      db,
    );
    const available = new Set(
      facility.capabilities.filter((c) => c.status === 'available').map((c) => c.code),
    );
    if (codes.every((code) => available.has(code))) return;
    await record(
      ctx,
      'incident.destination_at_risk',
      {
        incidentId,
        targetType: 'facility',
        targetId: facility.id,
        details: { problem: 'capability_unavailable' },
      },
      db,
    );
  });
  return buildDetail(ctx, incidentId);
}

/** Version-checked status transition shared by arrival, handover and cancel. */
async function transition(
  ctx,
  incidentId,
  { expectedVersion, from, patch, action, reason, keepDestination, keepRequests },
) {
  await withTransaction(async (db) => {
    const incident = await requireIncident(ctx, incidentId, { lock: 'update' }, db);
    if (incident.version !== expectedVersion) throw versionConflict();
    if (!from.includes(incident.status)) {
      throw conflict(`This is not possible while the incident is ${incident.status}.`);
    }
    await incidents.updateIncident(ctx.tenantId, incidentId, patch, { expectedVersion }, db);
    const cancelled = keepRequests
      ? []
      : await receiving.cancelOpenReceivingRequests(
          ctx.tenantId,
          incidentId,
          { exceptFacilityId: keepDestination ? incident.selectedFacilityId : undefined },
          db,
        );
    if (patch.closedAt) await releaseAmbulance(ctx, incident.ambulanceId, db);
    await record(
      ctx,
      action,
      {
        incidentId,
        targetType: 'incident',
        targetId: incidentId,
        reason,
        details: { cancelledRequests: cancelled.map((r) => r.id) },
      },
      db,
    );
  });
  return buildDetail(ctx, incidentId);
}

export const recordArrival = (ctx, incidentId, { expectedVersion }) =>
  transition(ctx, incidentId, {
    expectedVersion,
    from: ['destination_confirmed'],
    patch: { status: 'arrived', arrivedAt: new Date() },
    action: 'incident.arrived',
    keepDestination: true,
  });

/** The patient is in the ambulance: from now on the route leads to the hospital. */
export const recordPatientOnBoard = (ctx, incidentId, { expectedVersion }) =>
  transition(ctx, incidentId, {
    expectedVersion,
    from: ACTIVE_INCIDENT_STATUSES,
    patch: { patientOnBoardAt: new Date() },
    action: 'incident.patient_on_board',
    keepRequests: true,
  });

/** Undoes an arrival recorded by mistake, or a patient turned away at the door. */
export const revertArrival = (ctx, incidentId, { expectedVersion, reason }) =>
  transition(ctx, incidentId, {
    expectedVersion,
    from: ['arrived'],
    patch: { status: 'destination_confirmed', arrivedAt: null },
    action: 'incident.arrival_reverted',
    reason,
    keepRequests: true,
  });

export const recordHandover = (ctx, incidentId, { expectedVersion, note }) =>
  transition(ctx, incidentId, {
    expectedVersion,
    from: ['arrived'],
    patch: { status: 'handed_over', handoverCompletedAt: new Date(), closedAt: new Date() },
    action: 'incident.handed_over',
    reason: note,
    keepDestination: true,
  });

export const cancelIncident = (ctx, incidentId, { expectedVersion, reason }) =>
  transition(ctx, incidentId, {
    expectedVersion,
    from: ACTIVE_INCIDENT_STATUSES,
    patch: { status: 'cancelled', closedAt: new Date() },
    action: 'incident.cancelled',
    reason,
  });

/** Raises an alert on the incident until acknowledged. No integration exists to transmit it. */
export async function recordDriverReport(ctx, incidentId, { type, note }) {
  await withTransaction(async (db) => {
    const incident = await requireIncident(ctx, incidentId, { lock: 'share' }, db);
    if (CLOSED_INCIDENT_STATUSES.includes(incident.status)) {
      throw conflict(`This is not possible while the incident is ${incident.status}.`);
    }
    await record(
      ctx,
      `incident.driver_${type}`,
      { incidentId, targetType: 'incident', targetId: incidentId, reason: note },
      db,
    );
  });
  return { recorded: true };
}

export async function acknowledgeDriverReports(ctx, incidentId) {
  await withTransaction(async (db) => {
    await requireIncident(ctx, incidentId, { lock: 'share' }, db);
    await record(
      ctx,
      'incident.driver_reports_acknowledged',
      { incidentId, targetType: 'incident', targetId: incidentId },
      db,
    );
  });
  return buildDetail(ctx, incidentId);
}

export async function timeline(ctx, incidentId) {
  await requireIncident(ctx, incidentId);
  return (await audit.listIncidentTimeline(ctx.tenantId, incidentId)).map((event) => {
    const { id, action, actor, reason, details, createdAt } = presentEvent(event);
    return { id, action, actor, reason, details, createdAt };
  });
}
