import { env } from '../config/env.js';
import { withTransaction } from '../config/database/postgres.js';
import { facilities, incidents, receiving } from '../repositories/postgres/index.js';
import { AppError, conflict, invalid, notFound } from '../utils/errors.js';
import { record } from './auditService.js';
import { auditDestinationRisk } from './destinationRisk.js';
import { eligibilityProblems } from './eligibility.js';
import { expireDueRequests } from './expiryService.js';
import { assertActive, buildDetail, requireIncident } from './incidentService.js';
import { presentRequest } from './presenters.js';

export async function sendRequests(ctx, incidentId, { facilityIds, reaskReason }) {
  await requireIncident(ctx, incidentId);
  await expireDueRequests({ tenantId: ctx.tenantId });
  await withTransaction(async (db) => {
    const incident = await requireIncident(ctx, incidentId, { lock: 'update' }, db);
    assertActive(incident);
    const codes = (await incidents.listRequirements(ctx.tenantId, incidentId, db)).map((r) => r.code);
    if (!codes.length) throw conflict('Record the care requirements first.');
    const history = await receiving.listReceivingRequests(ctx.tenantId, { incidentId }, db);

    const eligible = [];
    const rejected = [];
    for (const facilityId of new Set(facilityIds)) {
      const facility = await facilities.findFacilityById(ctx.tenantId, facilityId, { lock: 'share' }, db);
      if (!facility) throw notFound('Facility');
      const own = history.filter((r) => r.facilityId === facilityId);
      let reasons = eligibilityProblems(facility, codes, own);
      // A hospital that refused may be asked again, with a reason; it has to accept again.
      if (reaskReason) reasons = reasons.filter((r) => r.code !== 'DECLINED' && r.code !== 'WITHDRAWN');
      if (reasons.length) rejected.push({ facilityId, name: facility.name, reasons });
      else eligible.push(facility);
    }
    if (rejected.length) {
      throw new AppError('FACILITY_NOT_ELIGIBLE', 'Some facilities cannot receive this patient.', {
        details: rejected,
      });
    }

    const expiresAt = new Date(Date.now() + env.RECEIVING_REQUEST_TTL_MINUTES * 60_000);
    let created = 0;
    for (const facility of eligible) {
      // Null when a pending or accepted request is already open: asking again is harmless.
      const request = await receiving.createReceivingRequest(
        { tenantId: ctx.tenantId, incidentId, facilityId: facility.id, requestedBy: ctx.userId, expiresAt },
        db,
      );
      if (!request) continue;
      created += 1;
      await record(
        ctx,
        'receiving.requested',
        {
          incidentId,
          targetType: 'receiving_request',
          targetId: request.id,
          reason: reaskReason,
          details: { facilityId: facility.id },
        },
        db,
      );
    }
    if (created && incident.status === 'open') {
      await incidents.updateIncident(
        ctx.tenantId,
        incidentId,
        { status: 'awaiting_acceptance' },
        undefined,
        db,
      );
    }
  });
  return buildDetail(ctx, incidentId);
}

export async function listRequests(ctx, { status }) {
  await expireDueRequests({ tenantId: ctx.tenantId });
  const requests = await receiving.listReceivingRequests(ctx.tenantId, {
    facilityId: ctx.facilityScope ?? undefined,
    statuses: status === 'pending' ? ['pending'] : undefined,
  });
  return requests.map(presentRequest);
}

const TRANSITIONS = {
  accept: { from: 'pending', to: 'accepted' },
  decline: { from: 'pending', to: 'declined' },
  withdraw: { from: 'accepted', to: 'withdrawn' },
};

/**
 * A hospital operator answers for their own facility (channel `portal`). Holders of `receiving:record`
 * record an answer the hospital gave by phone, radio or in person, naming who gave it.
 */
export async function respond(ctx, { receivingRequestId, decision, reason, responderName, channel }) {
  const direct = ctx.permissions.includes('receiving:respond');
  if (direct && (responderName || channel)) {
    throw invalid('responderName and channel are only for recording an answer on behalf of a hospital.');
  }
  if (!direct && !(responderName && channel)) {
    throw invalid('responderName and channel are required to record a hospital answer.');
  }
  await expireDueRequests({ tenantId: ctx.tenantId });
  return withTransaction(async (db) => {
    const found = await receiving.findReceivingRequestById(ctx.tenantId, receivingRequestId, undefined, db);
    if (!found || (direct && found.facilityId !== ctx.facilityScope)) throw notFound('Receiving request');
    // Lock order: incident first, then the request.
    const incident = await incidents.findIncidentById(ctx.tenantId, found.incidentId, { lock: 'update' }, db);
    assertActive(incident);
    const transition = TRANSITIONS[decision];
    const { to } = transition;
    let { from } = transition;
    const current = await receiving.findReceivingRequestById(
      ctx.tenantId,
      receivingRequestId,
      { lock: 'update' },
      db,
    );
    // An acceptance can be given again when the requirements changed after it.
    if (decision === 'accept' && current.status === 'accepted') {
      const requirements = await incidents.listRequirements(ctx.tenantId, incident.id, db);
      if (requirements.some((r) => r.enteredAt > current.respondedAt)) from = 'accepted';
    }
    if (current.status !== from || (from === 'pending' && current.expiresAt <= new Date())) {
      const state = current.status === from ? 'expired' : current.status;
      throw conflict(`The request is ${state}; it cannot be ${to}.`);
    }
    await receiving.transitionReceivingRequest(ctx.tenantId, receivingRequestId, { from: [from], to }, db);
    await receiving.createReceivingResponse(
      {
        tenantId: ctx.tenantId,
        receivingRequestId,
        decision,
        responderId: ctx.userId,
        reason,
        responderName,
        channel: direct ? 'portal' : channel,
      },
      db,
    );
    await record(
      ctx,
      `receiving.${to}`,
      {
        incidentId: incident.id,
        targetType: 'receiving_request',
        targetId: receivingRequestId,
        reason,
        details: {
          facilityId: found.facilityId,
          channel: direct ? 'portal' : channel,
          ...(!direct && { recordedOnBehalf: true, responderName }),
        },
      },
      db,
    );
    if (decision === 'withdraw') {
      await auditDestinationRisk(
        ctx,
        found.facilityId,
        (active) => (active.id === incident.id ? 'acceptance_withdrawn' : null),
        db,
      );
    }
    return presentRequest(
      await receiving.findReceivingRequestById(ctx.tenantId, receivingRequestId, undefined, db),
    );
  });
}
