import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import {
  ask,
  client,
  createFacility,
  createIncident,
  createWorld,
  expectStatus,
  setup,
  unique,
} from '../helpers/setup.js';

let context;
let call;
let world;

before(async () => {
  context = await setup();
  call = client(context.app);
  world = await createWorld(call);
});
after(() => context.teardown());

const get = async (path, token = world.dispatcher.token) =>
  expectStatus(await call('get', path, { token }), 200);
const post = (path, body, token = world.dispatcher.token, headers) =>
  call('post', path, { token, body, headers });
const detail = (id) => get(`/v1/incidents/${id}`);
const recommend = async (id) => expectStatus(await post(`/v1/incidents/${id}/recommendations`, {}), 200);
const confirm = (incident, facility, extra = {}) =>
  post(`/v1/incidents/${incident.id}/destination`, {
    facilityId: facility.id,
    confirmed: true,
    expectedVersion: incident.version,
    ...extra,
  });
const reportStatus = async (facility, status, token = world.ops.token) =>
  expectStatus(
    await post(`/v1/medical/facilities/${facility.id}/status`, { status, source: 'test' }, token),
    201,
  );
const actions = async (incidentId) =>
  (await get(`/v1/incidents/${incidentId}/timeline`)).map((e) => e.action);
const errorCode = (response, status, code) => {
  assert.equal(response.status, status, JSON.stringify(response.body));
  assert.equal(response.body.error.code, code);
  return response.body.error;
};
// Each test gets its own ambulance-free incident.
const newIncident = (options) => createIncident(call, world.dispatcher.token, options);

describe('end to end', () => {
  it('runs incident -> recommendation -> acceptance -> confirmation -> change -> arrival -> handover', async () => {
    const { near, far, nearOperator, farOperator, crew, ambulance, dispatcher } = world;
    const key = unique();
    const body = {
      pickupLatitude: 12.97,
      pickupLongitude: 77.59,
      pickupDescription: 'E2E',
      ambulanceId: ambulance.id,
    };
    const created = await post('/v1/incidents', body, dispatcher.token, { 'Idempotency-Key': key });
    let incident = expectStatus(created, 201);
    const replay = await post('/v1/incidents', body, dispatcher.token, { 'Idempotency-Key': key });
    assert.equal(expectStatus(replay, 200).id, incident.id);
    errorCode(await post('/v1/incidents', body), 409, 'CONFLICT'); // ambulance already assigned

    errorCode(await post(`/v1/incidents/${incident.id}/recommendations`, {}), 409, 'CONFLICT');
    incident = expectStatus(
      await call('put', `/v1/incidents/${incident.id}/requirements`, {
        token: dispatcher.token,
        body: { capabilityCodes: ['icu'] },
      }),
      200,
    );

    const recommendation = await recommend(incident.id);
    assert.equal(recommendation.status, 'feasible');
    assert.equal(recommendation.isSimulated, true);
    assert.equal(recommendation.routeProvider.type, 'simulated');
    assert.deepEqual(
      recommendation.ranked.map((r) => r.facilityId),
      [near.id, far.id],
    );
    assert.ok(recommendation.ranked.every((r) => !r.selectable && r.availability.state === 'fresh'));
    assert.ok(Number.isFinite(recommendation.ranked[0].latitude));

    // Confirmation needs an acceptance and an explicit human confirmation.
    errorCode(await confirm(incident, near), 422, 'ACCEPTANCE_REQUIRED');
    await ask(call, world, incident.id, near, nearOperator);
    const farRequest = await ask(call, world, incident.id, far, farOperator, null);
    incident = await detail(incident.id);
    assert.equal(incident.status, 'awaiting_acceptance');
    assert.equal(incident.destination, null, 'acceptance alone never sets a destination');
    errorCode(await confirm(incident, near, { confirmed: false }), 400, 'VALIDATION_ERROR');
    errorCode(
      await confirm(incident, near, { expectedVersion: incident.version + 1 }),
      409,
      'VERSION_CONFLICT',
    );

    const staleVersion = incident.version;
    incident = expectStatus(await confirm(incident, near), 200);
    assert.equal(incident.status, 'destination_confirmed');
    assert.equal(incident.destination.id, near.id);
    assert.equal(incident.destinationFacility.id, near.id);
    assert.equal(incident.version, staleVersion + 1);
    const [decision] = incident.destinationDecisions;
    assert.equal(decision.decisionType, 'selection');
    assert.equal(decision.routeProvider, 'demo-straight-line');
    assert.ok(decision.etaMinutes > 0 && decision.distanceKm > 0);
    assert.equal(incident.receivingRequests.find((r) => r.id === farRequest).status, 'cancelled');

    // The destination withdraws: alert, then a human changes it with a reason.
    const own = incident.receivingRequests.find((r) => r.facility.id === near.id);
    expectStatus(
      await post(
        '/v1/receiving-responses',
        { receivingRequestId: own.id, decision: 'withdraw', reason: 'No bed' },
        nearOperator.token,
      ),
      200,
    );
    incident = await detail(incident.id);
    assert.ok(incident.hasAlert);
    assert.ok(incident.alerts.some((a) => a.code === 'DESTINATION_WITHDRAWN'));
    assert.equal(incident.destination.id, near.id, 'never changed automatically');
    assert.ok((await get('/v1/incidents')).find((i) => i.id === incident.id).hasAlert);

    await ask(call, world, incident.id, far, farOperator);
    expectStatus(
      await call('post', `/v1/ambulances/${ambulance.id}/locations`, {
        token: crew.token,
        body: { latitude: 13.0, longitude: 77.6, source: 'simulated' },
      }),
      200,
    );
    incident = await detail(incident.id);
    assert.equal(incident.ambulanceLocation.latitude, 13.0);
    errorCode(await confirm(incident, far), 400, 'VALIDATION_ERROR'); // reason required
    incident = expectStatus(await confirm(incident, far, { reason: 'Destination withdrew' }), 200);
    assert.equal(incident.destinationDecisions.at(-1).decisionType, 'change');
    assert.equal(incident.destinationDecisions.at(-1).previousFacility.id, near.id);
    assert.equal(incident.alerts.length, 0);

    incident = expectStatus(
      await post(`/v1/incidents/${incident.id}/arrival`, { expectedVersion: incident.version }, crew.token),
      200,
    );
    errorCode(
      await post(`/v1/incidents/${incident.id}/handover`, { expectedVersion: incident.version - 1 }),
      409,
      'VERSION_CONFLICT',
    );
    incident = expectStatus(
      await post(
        `/v1/incidents/${incident.id}/handover`,
        { expectedVersion: incident.version, note: 'Handed over' },
        crew.token,
      ),
      200,
    );
    assert.equal(incident.status, 'handed_over');
    assert.ok(incident.arrivedAt && incident.handoverCompletedAt);
    assert.equal((await get('/v1/ambulances')).find((a) => a.id === ambulance.id).status, 'available');
    errorCode(
      await post(`/v1/incidents/${incident.id}/cancel`, { expectedVersion: incident.version, reason: 'x' }),
      409,
      'CONFLICT',
    );

    const recorded = await actions(incident.id);
    for (const action of [
      'incident.created',
      'incident.requirements_recorded',
      'recommendation.generated',
      'receiving.requested',
      'receiving.accepted',
      'destination.confirmed',
      'receiving.withdrawn',
      'incident.destination_at_risk',
      'destination.changed',
      'incident.arrived',
      'incident.handed_over',
      'incident.viewed',
    ]) {
      assert.ok(recorded.includes(action), action);
    }
    const audit = await get('/v1/audit?limit=500', world.ops.token);
    assert.ok(audit.some((e) => e.action === 'destination.changed' && e.actor.id === dispatcher.user.id));
  });
});

describe('safety rules', () => {
  it('excludes facilities lacking a capability, not accepting, or inactive', async () => {
    const token = world.ops.token;
    const noIcu = await createFacility(call, token, { capabilities: ['ventilator'], status: 'accepting' });
    const unknown = await createFacility(call, token, { capabilities: [] });
    expectStatus(
      await call('put', `/v1/medical/facilities/${unknown.id}/capabilities`, {
        token,
        body: { capabilities: [{ code: 'icu', status: 'unknown' }], source: 'test' },
      }),
      200,
    );
    const refusing = await createFacility(call, token, { status: 'not_accepting' });
    const inactive = await createFacility(call, token);
    expectStatus(
      await call('patch', `/v1/medical/facilities/${inactive.id}`, { token, body: { isActive: false } }),
      200,
    );
    const incident = await newIncident();
    const recommendation = await recommend(incident.id);
    const ranked = recommendation.ranked.map((r) => r.facilityId);
    const reasons = Object.fromEntries(
      recommendation.excluded.map((e) => [e.facilityId, e.reasons.map((r) => r.code)]),
    );
    for (const facility of [noIcu, unknown, refusing, inactive]) assert.ok(!ranked.includes(facility.id));
    assert.deepEqual(reasons[noIcu.id], ['MISSING_CAPABILITY']);
    assert.deepEqual(reasons[unknown.id], ['CAPABILITY_UNKNOWN']);
    assert.deepEqual(reasons[refusing.id], ['NOT_ACCEPTING']);
    const ids = [world.near.id, noIcu.id, unknown.id, refusing.id, inactive.id];
    const error = errorCode(
      await post(`/v1/incidents/${incident.id}/receiving-requests`, { facilityIds: ids }),
      422,
      'FACILITY_NOT_ELIGIBLE',
    );
    assert.equal(error.details.length, 4);
    assert.ok(error.details.every((d) => d.facilityId && d.name && d.reasons[0].message));
    assert.equal((await detail(incident.id)).receivingRequests.length, 0, 'nothing partially created');
  });

  it('never presents stale or unreported availability as fresh', async () => {
    const stale = await createFacility(call, world.ops.token, {});
    const silent = await createFacility(call, world.ops.token, {});
    await context.pool.query(
      `INSERT INTO facility_status_reports (tenant_id, facility_id, status, source, reported_at)
       VALUES ($1, $2, 'accepting', 'test', now() - interval '2 hours')`,
      [world.admin.user.tenant.id, stale.id],
    );
    const incident = await newIncident();
    const recommendation = await recommend(incident.id);
    const state = (f) => recommendation.ranked.find((r) => r.facilityId === f.id).availability.state;
    assert.equal(state(stale), 'stale');
    assert.equal(state(silent), 'unknown');
    const facility = await get(`/v1/medical/facilities/${stale.id}`);
    assert.equal(facility.availability.state, 'stale');
    assert.ok(facility.availability.ageMinutes >= 119);
    assert.equal((await get(`/v1/medical/facilities/${silent.id}`)).availability.ageMinutes, null);
    const history = await get(`/v1/medical/facilities/${stale.id}/status-history`);
    assert.equal(history.length, 1);
  });

  it('recomputes a stored recommendation instead of showing old state as current', async () => {
    const facility = await createFacility(call, world.ops.token, { status: 'accepting' });
    const incident = await newIncident();
    const first = await recommend(incident.id);
    assert.ok(first.ranked.some((r) => r.facilityId === facility.id));
    await reportStatus(facility, 'not_accepting');
    const latest = await get(`/v1/incidents/${incident.id}/recommendations/latest`);
    assert.equal(latest.runId, first.runId);
    assert.ok(!latest.ranked.some((r) => r.facilityId === facility.id));
    assert.ok(latest.excluded.some((e) => e.facilityId === facility.id));
    const run = await get(`/v1/optimization/runs/${first.runId}`);
    assert.equal(run.documentStatus, 'stored');
    assert.equal(run.request.requiredCapabilities[0], 'icu');
    assert.ok(!('tenantId' in run.request));
  });

  it('cannot select a facility that declined, or whose acceptance is no longer valid', async () => {
    const incident = await newIncident();
    await ask(call, world, incident.id, world.near, world.nearOperator, 'decline');
    const current = await detail(incident.id);
    assert.ok(current.alerts.some((a) => a.code === 'NO_OPEN_REQUESTS'));
    errorCode(await confirm(current, world.near), 422, 'FACILITY_NOT_ELIGIBLE');
    errorCode(
      await post(`/v1/incidents/${incident.id}/receiving-requests`, { facilityIds: [world.near.id] }),
      422,
      'FACILITY_NOT_ELIGIBLE',
    );
    const recommendation = await recommend(incident.id);
    assert.ok(recommendation.excluded.some((e) => e.facilityId === world.near.id));

    await ask(call, world, incident.id, world.far, world.farOperator);
    await reportStatus(world.far, 'not_accepting', world.farOperator.token);
    errorCode(await confirm(await detail(incident.id), world.far), 422, 'FACILITY_NOT_ELIGIBLE');
    await reportStatus(world.far, 'accepting', world.farOperator.token);
  });

  it('flags an active destination when its status or capability is endangered, with audit events', async () => {
    const incident = await newIncident();
    await ask(call, world, incident.id, world.near, world.nearOperator);
    expectStatus(await confirm(await detail(incident.id), world.near), 200);
    await reportStatus(world.near, 'not_accepting', world.nearOperator.token);
    const setIcu = (status) =>
      call('put', `/v1/medical/facilities/${world.near.id}/capabilities`, {
        token: world.nearOperator.token,
        body: { capabilities: [{ code: 'icu', status }], source: 'test' },
      });
    expectStatus(await setIcu('unavailable'), 200);
    const current = await detail(incident.id);
    assert.deepEqual(
      current.alerts.map((a) => a.code),
      ['DESTINATION_NOT_ACCEPTING', 'DESTINATION_CAPABILITY_UNAVAILABLE'],
    );
    assert.equal((await actions(incident.id)).filter((a) => a === 'incident.destination_at_risk').length, 2);
    expectStatus(await setIcu('available'), 200);
    await reportStatus(world.near, 'accepting', world.nearOperator.token);
  });

  it('cancels other open requests when requirements change', async () => {
    const incident = await newIncident();
    const requestId = await ask(call, world, incident.id, world.near, world.nearOperator);
    const updated = expectStatus(
      await call('put', `/v1/incidents/${incident.id}/requirements`, {
        token: world.dispatcher.token,
        body: { capabilityCodes: ['icu', 'ventilator'] },
      }),
      200,
    );
    assert.equal(updated.status, 'open');
    assert.equal(updated.receivingRequests.find((r) => r.id === requestId).status, 'cancelled');
  });

  it('records which receiving requests a cancellation closed', async () => {
    const incident = await newIncident();
    const requestId = await ask(call, world, incident.id, world.near, world.nearOperator, null);
    const current = await detail(incident.id);
    expectStatus(
      await post(`/v1/incidents/${incident.id}/cancel`, { expectedVersion: current.version, reason: 'test' }),
      200,
    );
    const timeline = await get(`/v1/incidents/${incident.id}/timeline`);
    const event = timeline.find((e) => e.action === 'incident.cancelled');
    assert.deepEqual(event.details.cancelledRequests, [requestId]);
  });

  it('expires pending requests with an audit event and refuses a late answer', async () => {
    const incident = await newIncident();
    const requestId = await ask(call, world, incident.id, world.near, world.nearOperator, null);
    await context.pool.query(
      `UPDATE receiving_requests SET requested_at = now() - interval '1 hour',
              expires_at = now() - interval '1 minute' WHERE id = $1`,
      [requestId],
    );
    const late = await post(
      '/v1/receiving-responses',
      { receivingRequestId: requestId, decision: 'accept' },
      world.nearOperator.token,
    );
    errorCode(late, 409, 'CONFLICT');
    assert.equal((await detail(incident.id)).receivingRequests[0].status, 'expired');
    assert.ok((await actions(incident.id)).includes('receiving.expired'));
    errorCode(await confirm(await detail(incident.id), world.near), 422, 'ACCEPTANCE_REQUIRED');
  });

  it('lets exactly one of two concurrent confirmations win', async () => {
    let incident = await newIncident();
    await ask(call, world, incident.id, world.near, world.nearOperator);
    await ask(call, world, incident.id, world.far, world.farOperator);
    incident = await detail(incident.id);
    const results = await Promise.all([confirm(incident, world.near), confirm(incident, world.far)]);
    assert.deepEqual(results.map((r) => r.status).sort(), [200, 409]);
    assert.equal(results.find((r) => r.status === 409).body.error.code, 'VERSION_CONFLICT');
    const after_ = await detail(incident.id);
    assert.equal(after_.destinationDecisions.length, 1);
  });

  it('rolls the whole confirmation back when the audit write fails', async () => {
    let incident = await newIncident();
    await ask(call, world, incident.id, world.near, world.nearOperator);
    incident = await detail(incident.id);
    const name = `fail_${unique()}`;
    await context.pool.query(`
      CREATE FUNCTION ${name}() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN
        IF NEW.incident_id = '${incident.id}' THEN RAISE EXCEPTION 'injected failure'; END IF;
        RETURN NEW;
      END $$;
      CREATE TRIGGER ${name} BEFORE INSERT ON audit_events FOR EACH ROW EXECUTE FUNCTION ${name}();`);
    try {
      const failed = await confirm(incident, world.near);
      errorCode(failed, 500, 'INTERNAL');
      assert.ok(!JSON.stringify(failed.body).includes('injected'));
    } finally {
      await context.pool.query(`DROP TRIGGER ${name} ON audit_events; DROP FUNCTION ${name}();`);
    }
    const current = await detail(incident.id);
    assert.equal(current.status, 'awaiting_acceptance');
    assert.equal(current.version, incident.version);
    assert.equal(current.destinationDecisions.length, 0);
  });

  it('keeps audit and decision history immutable', async () => {
    const tenantId = world.admin.user.tenant.id;
    for (const sql of [
      `UPDATE audit_events SET action = 'x' WHERE tenant_id = $1`,
      `DELETE FROM audit_events WHERE tenant_id = $1`,
      `DELETE FROM destination_decisions WHERE tenant_id = $1`,
      `UPDATE receiving_responses SET reason = 'x' WHERE tenant_id = $1`,
    ]) {
      await assert.rejects(context.pool.query(sql, [tenantId]), /append-only/, sql);
    }
  });
});
