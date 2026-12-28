// Three-page UI amendment: paramedic role, recorded hospital answers, open bays, driver reports, seed.
import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { ask, client, createIncident, createWorld, expectStatus, randomIp, setup } from '../helpers/setup.js';

let context;
let call;
let world;

before(async () => {
  context = await setup();
  call = client(context.app);
  world = await createWorld(call);
});
after(() => context.teardown());

const as = (actor) => (method, path, body) => call(method, path, { token: actor.token, body });
const newIncident = () => createIncident(call, world.paramedic.token);
const recorded = (receivingRequestId, extra = {}) => ({
  receivingRequestId,
  decision: 'accept',
  responderName: 'Dr. Example',
  channel: 'radio',
  ...extra,
});

describe('paramedic role', () => {
  it('has exactly the contract permissions, and tenant_admin can record', async () => {
    const me = expectStatus(await as(world.paramedic)('get', '/v1/me'), 200);
    assert.deepEqual([...me.permissions].sort(), [
      'ambulance:location',
      'ambulance:read',
      'destination:confirm',
      'facility:manage',
      'facility:read',
      'facility:report',
      'incident:create',
      'incident:manage',
      'incident:progress',
      'incident:read',
      'receiving:read',
      'receiving:record',
      'receiving:request',
      'recommendation:run',
    ]);
    const admin = expectStatus(await as(world.admin)('get', '/v1/me'), 200);
    for (const permission of ['receiving:record', 'ambulance:read', 'incident:read']) {
      assert.ok(admin.permissions.includes(permission), permission);
    }
    assert.equal((await as(world.paramedic)('get', '/v1/users')).status, 403);
    const capabilities = expectStatus(await as(world.paramedic)('get', '/v1/medical/capabilities'), 200);
    const codes = capabilities.map((c) => c.code);
    assert.ok(codes.includes('imaging_ct_mri') && codes.includes('operating_theater'));
  });
});

describe('recording a hospital answer', () => {
  it('runs the paramedic workflow: record acceptance, confirm, and audit who said it', async () => {
    const incident = await newIncident();
    const requestId = await ask(call, { dispatcher: world.paramedic }, incident.id, world.near, null, null);
    const saved = expectStatus(
      await as(world.paramedic)('post', '/v1/medical/receiving-responses', recorded(requestId)),
      200,
    );
    assert.equal(saved.status, 'accepted');
    const [response] = saved.responses;
    assert.equal(response.responderName, 'Dr. Example');
    assert.equal(response.channel, 'radio');
    assert.equal(response.responder.id, world.paramedic.user.id);

    const current = expectStatus(await as(world.paramedic)('get', `/v1/incidents/${incident.id}`), 200);
    const confirmed = expectStatus(
      await as(world.paramedic)('post', `/v1/incidents/${incident.id}/destination`, {
        facilityId: world.near.id,
        confirmed: true,
        expectedVersion: current.version,
      }),
      200,
    );
    assert.equal(confirmed.status, 'destination_confirmed');
    const route = expectStatus(await as(world.paramedic)('get', `/v1/incidents/${incident.id}/route`), 200);
    assert.equal(route.source, 'straight_line'); // ROUTING_URL is off in tests
    assert.equal(route.facilityId, confirmed.destinationFacility.id);
    const open = await newIncident();
    assert.equal((await as(world.paramedic)('get', `/v1/incidents/${open.id}/route`)).status, 409);
    const timeline = expectStatus(
      await as(world.paramedic)('get', `/v1/incidents/${incident.id}/timeline`),
      200,
    );
    const event = timeline.find((e) => e.action === 'receiving.accepted');
    assert.equal(event.actor.id, world.paramedic.user.id);
    assert.deepEqual(
      [event.details.recordedOnBehalf, event.details.responderName, event.details.channel],
      [true, 'Dr. Example', 'radio'],
    );
  });

  it('requires a name and channel, a reason to decline, and works for tenant_admin', async () => {
    const incident = await newIncident();
    const requestId = await ask(call, { dispatcher: world.paramedic }, incident.id, world.near, null, null);
    const send = (body) => as(world.admin)('post', '/v1/receiving-responses', body);
    for (const body of [
      { receivingRequestId: requestId, decision: 'accept' },
      recorded(requestId, { responderName: '   ' }),
      recorded(requestId, { channel: undefined }),
      recorded(requestId, { channel: 'portal' }),
      recorded(requestId, { decision: 'decline' }),
    ]) {
      assert.equal((await send(body)).status, 400, JSON.stringify(body));
    }
    const declined = expectStatus(
      await send(recorded(requestId, { decision: 'decline', reason: 'Full' })),
      200,
    );
    assert.equal(declined.status, 'declined');
  });

  it('keeps hospital operators on the portal channel and other roles out', async () => {
    const incident = await newIncident();
    const requestId = await ask(call, { dispatcher: world.paramedic }, incident.id, world.near, null, null);
    const path = '/v1/receiving-responses';
    for (const actor of [world.dispatcher, world.ops, world.crew]) {
      assert.equal((await as(actor)('post', path, recorded(requestId))).status, 403);
    }
    assert.equal((await as(world.nearOperator)('post', path, recorded(requestId))).status, 400);
    const own = expectStatus(
      await as(world.nearOperator)('post', path, { receivingRequestId: requestId, decision: 'accept' }),
      200,
    );
    assert.equal(own.responses[0].channel, 'portal');
    assert.equal(own.responses[0].responderName, null);
  });

  it('cannot record on another organization', async () => {
    const other = await createWorld(call);
    const incident = await newIncident();
    const requestId = await ask(call, { dispatcher: world.paramedic }, incident.id, world.near, null, null);
    const response = await as(other.paramedic)('post', '/v1/receiving-responses', recorded(requestId));
    assert.equal(response.status, 404);
  });
});

describe('open bays', () => {
  it('are stored and shown, but never imply acceptance', async () => {
    const path = `/v1/medical/facilities/${world.far.id}`;
    const send = (openBays) =>
      as(world.paramedic)('post', `${path}/status`, { status: 'accepting', source: 'radio', openBays });
    for (const bad of [-1, 1000, 1.5, '3']) assert.equal((await send(bad)).status, 400, String(bad));
    assert.equal(expectStatus(await send(4), 201).availability.openBays, 4);
    const history = expectStatus(await as(world.paramedic)('get', `${path}/status-history`), 200);
    assert.equal(history[0].openBays, 4);
    const list = expectStatus(await as(world.paramedic)('get', '/v1/medical/facilities'), 200);
    assert.equal(list.find((f) => f.id === world.far.id).availability.openBays, 4);

    const incident = await newIncident();
    const refused = await as(world.paramedic)('post', `/v1/incidents/${incident.id}/destination`, {
      facilityId: world.far.id,
      confirmed: true,
      expectedVersion: incident.version,
    });
    assert.equal(refused.body.error.code, 'ACCEPTANCE_REQUIRED');
  });
});

describe('driver reports', () => {
  it('writes a timeline event for the own ambulance only', async () => {
    const incident = await createIncident(call, world.paramedic.token, { ambulanceId: world.ambulance.id });
    const other = await newIncident();
    const report = (id, body, actor = world.crew) =>
      as(actor)('post', `/v1/medical/incidents/${id}/driver-reports`, body);
    const data = expectStatus(await report(incident.id, { type: 'obstruction', note: 'Road closed' }), 200);
    assert.deepEqual(data, { recorded: true });
    expectStatus(await report(incident.id, { type: 'contact_request' }), 200);
    assert.equal((await report(incident.id, { type: 'other' })).status, 400);
    assert.equal((await report(other.id, { type: 'obstruction' })).status, 404);
    assert.equal((await report(incident.id, { type: 'obstruction' }, world.admin)).status, 403);
    assert.equal(
      (await call('post', `/v1/medical/incidents/${incident.id}/driver-reports`, { ip: randomIp() })).status,
      401,
    );

    const timeline = expectStatus(
      await as(world.paramedic)('get', `/v1/incidents/${incident.id}/timeline`),
      200,
    );
    const event = timeline.find((e) => e.action === 'incident.driver_obstruction');
    assert.equal(event.reason, 'Road closed');
    assert.equal(event.actor.id, world.crew.user.id);
    assert.ok(timeline.some((e) => e.action === 'incident.driver_contact_request'));

    expectStatus(
      await as(world.paramedic)('post', `/v1/incidents/${incident.id}/cancel`, {
        expectedVersion: incident.version,
        reason: 'test',
      }),
      200,
    );
    assert.equal((await report(incident.id, { type: 'obstruction' })).status, 409);
  });
});

describe('seed', () => {
  it('can be rerun without duplicating rows or overwriting what users reported', async () => {
    process.env.SEED_PASSWORD ||= `Seed-${Date.now()}`;
    const { seed } = await import('../../scripts/seed.js');
    await seed({ log: () => {} });
    const demo = 'd0000000-0000-4000-8000-000000000000';
    const counts = async () =>
      (
        await context.pool.query(
          `SELECT (SELECT count(*) FROM users WHERE tenant_id = $1) AS users,
                  (SELECT count(*) FROM facilities WHERE tenant_id = $1) AS facilities,
                  (SELECT count(*) FROM ambulances WHERE tenant_id = $1) AS ambulances,
                  (SELECT count(*) FROM ambulance_locations WHERE tenant_id = $1) AS locations,
                  (SELECT count(*) FROM facility_capabilities WHERE tenant_id = $1) AS capabilities,
                  (SELECT count(*) FROM facility_status_reports WHERE tenant_id = $1) AS reports`,
          [demo],
        )
      ).rows[0];
    const before_ = await counts();
    await seed({ log: () => {} });
    assert.deepEqual(await counts(), before_);

    const facility = 'd0000000-0000-4000-8000-f00000000001';
    await context.pool.query(
      `INSERT INTO facility_status_reports (tenant_id, facility_id, status, source)
       VALUES ($1, $2, 'not_accepting', 'hospital phone')`,
      [demo, facility],
    );
    await seed({ log: () => {} });
    const { rows } = await context.pool.query(
      `SELECT status FROM facility_status_reports WHERE facility_id = $1
        ORDER BY reported_at DESC, seq DESC LIMIT 1`,
      [facility],
    );
    assert.equal(rows[0].status, 'not_accepting');
    const paramedic = await context.pool.query(
      "SELECT role, status FROM users WHERE email = 'paramedic@demo.mediroute.test'",
    );
    assert.deepEqual(paramedic.rows[0], { role: 'paramedic', status: 'active' });
    // Leave the test database's demo data usable for the next run.
    await context.pool.query(
      `INSERT INTO facility_status_reports (tenant_id, facility_id, status, source)
       VALUES ($1, $2, 'accepting', 'synthetic-seed')`,
      [demo, facility],
    );
  });
});
