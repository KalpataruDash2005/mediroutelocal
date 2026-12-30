import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import {
  ask,
  client,
  createIncident,
  createWorld,
  expectStatus,
  registerOrganization,
  setup,
} from '../helpers/setup.js';

let context;
let call;
let world;
let incident;
let outsider;
let requestId;
let runId;

before(async () => {
  context = await setup();
  call = client(context.app);
  world = await createWorld(call);
  outsider = await registerOrganization(call);
  incident = await createIncident(call, world.dispatcher.token, { ambulanceId: world.ambulance.id });
  runId = expectStatus(
    await call('post', `/v1/incidents/${incident.id}/recommendations`, {
      token: world.dispatcher.token,
      body: {},
    }),
    200,
  ).runId;
  requestId = await ask(call, world, incident.id, world.far, world.farOperator, null);
});
after(() => context.teardown());

const status = async (method, path, actor, body) =>
  (await call(method, path, { token: actor.token, body })).status;

describe('role permissions', () => {
  it('forbids actions outside the matrix', async () => {
    const { dispatcher, crew, nearOperator, ops, admin } = world;
    const incidentPath = `/v1/incidents/${incident.id}`;
    const confirm = { facilityId: world.near.id, confirmed: true, expectedVersion: 1 };
    const cases = [
      ['get', '/v1/users', ops],
      ['patch', '/v1/tenant', ops, { name: 'x' }],
      ['get', '/v1/audit', dispatcher],
      ['post', '/v1/medical/facilities', dispatcher, {}],
      ['post', `/v1/medical/facilities/${world.near.id}/status`, dispatcher, {}],
      ['post', '/v1/ambulances', dispatcher, {}],
      ['get', '/v1/ambulances', nearOperator],
      ['get', '/v1/incidents', nearOperator],
      ['post', '/v1/incidents', crew, {}],
      ['post', '/v1/incidents', admin, {}],
      ['post', `${incidentPath}/destination`, admin, confirm],
      ['post', `${incidentPath}/destination`, crew, confirm],
      ['post', `${incidentPath}/destination`, nearOperator, confirm],
      ['post', `${incidentPath}/recommendations`, crew, {}],
      ['get', `${incidentPath}/recommendations/latest`, crew],
      ['post', '/v1/receiving-responses', dispatcher, { receivingRequestId: requestId, decision: 'accept' }],
      ['get', '/v1/receiving-requests', crew],
    ];
    for (const [method, path, actor, body] of cases) {
      assert.equal(await status(method, path, actor, body), 403, `${method} ${path}`);
    }
  });
  it('requires authentication on every protected route', async () => {
    for (const path of ['/v1/users', '/v1/incidents', '/v1/medical/facilities', '/v1/audit']) {
      assert.equal((await call('get', path)).status, 401, path);
    }
    assert.equal((await call('get', '/v1/nope')).status, 404);
  });
});

describe('tenant isolation', () => {
  it("returns 404 for every kind of another tenant's record", async () => {
    // Actors of another organization who hold the permission, so only tenancy can refuse them.
    const other = await createWorld(call);
    const facility = `/v1/medical/facilities/${world.near.id}`;
    const base = `/v1/incidents/${incident.id}`;
    const version = { expectedVersion: 1 };
    const { admin, ops, crew } = other;
    const capabilities = { capabilities: [{ code: 'icu', status: 'unavailable' }], source: 'x' };
    const cases = [
      [ops, 'get', facility],
      [ops, 'patch', facility, { name: 'stolen' }],
      [ops, 'put', `${facility}/capabilities`, capabilities],
      [ops, 'post', `${facility}/status`, { status: 'not_accepting', source: 'x' }],
      [ops, 'get', `${facility}/status-history`],
      [ops, 'get', `${facility}/profile`],
      [ops, 'put', `${facility}/profile`, { attributes: {}, equipment: [], notes: '' }],
      [ops, 'patch', `/v1/ambulances/${world.ambulance.id}`, { vehicleType: 'x' }],
      [ops, 'get', base],
      [ops, 'get', `${base}/timeline`],
      [ops, 'patch', `${base}/ambulance`, { ambulanceId: other.ambulance.id }],
      [ops, 'put', `${base}/requirements`, { capabilityCodes: ['icu'] }],
      [ops, 'get', `${base}/recommendations/latest`],
      [ops, 'post', `${base}/cancel`, { ...version, reason: 'x' }],
      [ops, 'get', `/v1/optimization/runs/${runId}`],
      [crew, 'post', `${base}/arrival`, version],
      [crew, 'post', `/v1/medical/incidents/${incident.id}/driver-reports`, { type: 'obstruction' }],
      [admin, 'patch', `/v1/users/${world.dispatcher.user.id}`, { status: 'disabled' }],
    ];
    for (const [actor, method, path, body] of cases) {
      const response = await call(method, path, { token: actor.token, body });
      assert.equal(response.status, 404, `${method} ${path}`);
    }
  });
  it('returns 404, not 403, to a fully permitted operator of another tenant', async () => {
    const other = await createWorld(call);
    const base = `/v1/incidents/${incident.id}`;
    const token = other.ops.token;
    const cases = [
      ['get', base],
      ['post', `${base}/recommendations`, {}],
      ['post', `${base}/receiving-requests`, { facilityIds: [other.near.id] }],
      ['post', `${base}/destination`, { facilityId: other.near.id, confirmed: true, expectedVersion: 1 }],
      ['post', `${base}/arrival`, { expectedVersion: 1 }],
      ['post', `${base}/handover`, { expectedVersion: 1 }],
      [
        'post',
        `/v1/ambulances/${world.ambulance.id}/locations`,
        { latitude: 0, longitude: 0, source: 'manual' },
      ],
      ['get', `/v1/medical/facilities/${world.near.id}`],
    ];
    for (const [method, path, body] of cases) {
      assert.equal((await call(method, path, { token, body })).status, 404, `${method} ${path}`);
    }
    const respond = await call('post', '/v1/receiving-responses', {
      token: other.farOperator.token,
      body: { receivingRequestId: requestId, decision: 'accept' },
    });
    assert.equal(respond.status, 404);

    const own = await createIncident(call, token, { ambulanceId: other.ambulance.id });
    const foreign = await call('post', `/v1/incidents/${own.id}/receiving-requests`, {
      token,
      body: { facilityIds: [world.near.id] },
    });
    assert.equal(foreign.status, 404);
    for (const path of [
      '/v1/incidents?status=all',
      '/v1/medical/facilities',
      '/v1/ambulances',
      '/v1/audit',
    ]) {
      const data = expectStatus(await call('get', path, { token }), 200);
      const text = JSON.stringify(data);
      for (const id of [incident.id, world.near.id, world.ambulance.id]) assert.ok(!text.includes(id), path);
    }
    const inviteAcross = await call('post', '/v1/users/invite', {
      token: other.admin.token,
      body: {
        email: 'across@example.test',
        fullName: 'A',
        role: 'hospital_operator',
        facilityId: world.near.id,
      },
    });
    assert.equal(inviteAcross.status, 404);
  });
});

describe('resource-level authorization', () => {
  it('limits a hospital operator to their own facility and inbox', async () => {
    const { nearOperator, near, far } = world;
    const list = expectStatus(
      await call('get', '/v1/medical/facilities', { token: nearOperator.token }),
      200,
    );
    assert.deepEqual(
      list.map((f) => f.id),
      [near.id],
    );
    for (const [method, suffix, body] of [
      ['get', ''],
      ['get', '/status-history'],
      ['get', '/profile'],
      ['post', '/status', { status: 'accepting', source: 'x' }],
      ['put', '/capabilities', { capabilities: [{ code: 'icu', status: 'unknown' }], source: 'x' }],
    ]) {
      assert.equal(
        await status(method, `/v1/medical/facilities/${far.id}${suffix}`, nearOperator, body),
        404,
      );
    }
    const inbox = expectStatus(
      await call('get', '/v1/receiving-requests', { token: nearOperator.token }),
      200,
    );
    assert.deepEqual(inbox, []);
    const respond = await call('post', '/v1/receiving-responses', {
      token: nearOperator.token,
      body: { receivingRequestId: requestId, decision: 'accept' },
    });
    assert.equal(respond.status, 404);
  });
  it("limits an ambulance operator to their own ambulance's incidents", async () => {
    const { crew, ops, dispatcher, ambulance } = world;
    const otherAmbulance = expectStatus(
      await call('post', '/v1/ambulances', {
        token: ops.token,
        body: { callSign: 'SECOND', vehicleType: 'bls' },
      }),
      201,
    );
    const other = await createIncident(call, dispatcher.token, { ambulanceId: otherAmbulance.id });
    const list = expectStatus(await call('get', '/v1/incidents?status=all', { token: crew.token }), 200);
    assert.deepEqual(
      list.map((i) => i.id),
      [incident.id],
    );
    const vehicles = expectStatus(await call('get', '/v1/ambulances', { token: crew.token }), 200);
    assert.deepEqual(
      vehicles.map((a) => a.id),
      [ambulance.id],
    );
    for (const [method, path, body] of [
      ['get', `/v1/incidents/${other.id}`],
      ['get', `/v1/incidents/${other.id}/timeline`],
      ['post', `/v1/incidents/${other.id}/arrival`, { expectedVersion: 1 }],
      [
        'post',
        `/v1/ambulances/${otherAmbulance.id}/locations`,
        { latitude: 1, longitude: 1, source: 'manual' },
      ],
    ]) {
      assert.equal(await status(method, path, crew, body), 404, path);
    }
    expectStatus(await call('get', `/v1/incidents/${incident.id}`, { token: crew.token }), 200);
  });
});

describe('request validation and errors', () => {
  it('rejects unknown keys, client-supplied tenant ids, bad types and bad JSON', async () => {
    const token = world.dispatcher.token;
    const body = { pickupLatitude: 1, pickupLongitude: 1, pickupDescription: 'x' };
    const invalid = [
      ['post', '/v1/incidents', { ...body, tenantId: outsider.user.tenant.id }],
      ['post', '/v1/incidents', { ...body, pickupLatitude: 91 }],
      ['post', '/v1/incidents', { ...body, pickupLatitude: '1' }],
      ['post', `/v1/incidents/${incident.id}/destination`, { facilityId: world.near.id, expectedVersion: 1 }],
      ['get', '/v1/incidents/not-a-uuid'],
      ['get', '/v1/incidents?status=everything'],
      ['get', '/v1/incidents?tenantId=x'],
      ['put', `/v1/incidents/${incident.id}/requirements`, { capabilityCodes: [] }],
      ['put', `/v1/incidents/${incident.id}/requirements`, { capabilityCodes: ['teleport'] }],
      ['post', `/v1/incidents/${incident.id}/receiving-requests`, { facilityIds: [] }],
    ];
    for (const [method, path, payload] of invalid) {
      const response = await call(method, path, { token, body: payload });
      assert.equal(response.status, 400, `${method} ${path} ${JSON.stringify(payload)}`);
      assert.equal(response.body.error.code, 'VALIDATION_ERROR');
      assert.ok(response.body.requestId);
    }
    const broken = await call('post', '/v1/incidents', {
      token,
      headers: { 'Content-Type': 'application/json' },
      body: '{"a":',
    });
    assert.equal(broken.status, 400);
    assert.ok(!JSON.stringify(broken.body).includes('at '), 'no stack trace');
  });
  it('sends security headers', async () => {
    const response = await call('get', '/health/live');
    assert.deepEqual(response.body, { status: 'ok' });
    assert.equal(response.headers['x-content-type-options'], 'nosniff');
    assert.equal(response.headers['cache-control'], 'no-store');
    assert.equal(response.headers['x-powered-by'], undefined);
    assert.ok(response.headers['x-request-id']);
  });
});
