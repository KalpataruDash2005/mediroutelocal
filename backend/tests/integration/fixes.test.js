// Regressions for the critical and high defects in docs/PRD_GAP_ANALYSIS_AND_EXECUTION_PLAN.md.
import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import {
  ask,
  client,
  createIncident,
  createWorld,
  expectStatus,
  inviteUser,
  PASSWORD,
  randomIp,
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

const as = (actor) => (method, path, body) => call(method, path, { token: actor.token, body });
const paramedic = () => as(world.paramedic);
const show = async (id) => expectStatus(await paramedic()('get', `/v1/incidents/${id}`), 200);
const codes = (incident) => incident.alerts.map((a) => a.code);

/** A fresh incident on its own ambulance, with the near hospital accepted and confirmed. */
async function mission() {
  const ambulance = expectStatus(
    await as(world.ops)('post', '/v1/ambulances', { callSign: `M-${unique()}`, vehicleType: 'als' }),
    201,
  );
  const incident = await createIncident(call, world.paramedic.token, { ambulanceId: ambulance.id });
  const requestId = await ask(call, world, incident.id, world.near, world.nearOperator);
  const current = await show(incident.id);
  const confirmed = expectStatus(
    await paramedic()('post', `/v1/incidents/${incident.id}/destination`, {
      facilityId: world.near.id,
      confirmed: true,
      expectedVersion: current.version,
    }),
    200,
  );
  return { incident: confirmed, ambulance, requestId };
}

const locate = (ambulanceId, latitude = 12.975) =>
  paramedic()('post', `/v1/ambulances/${ambulanceId}/locations`, {
    latitude,
    longitude: 77.595,
    source: 'gps',
  });
const route = async (id) => expectStatus(await paramedic()('get', `/v1/incidents/${id}/route`), 200);
const step = async (incident, path, extra = {}) =>
  expectStatus(
    await paramedic()('post', `/v1/incidents/${incident.id}/${path}`, {
      expectedVersion: (await show(incident.id)).version,
      ...extra,
    }),
    200,
  );

describe('capability reports', () => {
  it('are refused when someone else reported since the sender looked', async () => {
    const path = `/v1/medical/facilities/${world.far.id}`;
    const read = async () =>
      expectStatus(await paramedic()('get', path), 200).capabilities.find((c) => c.code === 'icu');
    const seen = await read();
    const send = (status, expectedUpdatedAt) =>
      paramedic()('put', `${path}/capabilities`, {
        capabilities: [{ code: 'icu', status, expectedUpdatedAt }],
        source: 'test',
      });
    expectStatus(await send('unavailable', seen.updatedAt), 200);
    assert.equal((await send('available', seen.updatedAt)).status, 409);
    assert.equal((await read()).status, 'unavailable');
    expectStatus(await send('available', (await read()).updatedAt), 200);
  });
});

describe('hospital answers', () => {
  it('can be asked for again after a decline, only with a reason, and must be accepted again', async () => {
    const incident = await createIncident(call, world.paramedic.token);
    await ask(call, world, incident.id, world.near, world.nearOperator, 'decline');
    const send = (extra) =>
      paramedic()('post', `/v1/incidents/${incident.id}/receiving-requests`, {
        facilityIds: [world.near.id],
        ...extra,
      });
    assert.equal((await send({})).status, 422);
    const asked = expectStatus(await send({ reaskReason: 'Decline was recorded by mistake' }), 201);
    assert.deepEqual(asked.receivingRequests.map((r) => r.status).sort(), ['declined', 'pending']);
    const confirm = async () =>
      paramedic()('post', `/v1/incidents/${incident.id}/destination`, {
        facilityId: world.near.id,
        confirmed: true,
        expectedVersion: (await show(incident.id)).version,
      });
    assert.equal((await confirm()).body.error.code, 'ACCEPTANCE_REQUIRED');
    const pending = asked.receivingRequests.find((r) => r.status === 'pending');
    expectStatus(
      await as(world.nearOperator)('post', '/v1/receiving-responses', {
        receivingRequestId: pending.id,
        decision: 'accept',
      }),
      200,
    );
    assert.equal((await confirm()).status, 200);
  });

  it('clears the requirements-changed alert when the hospital confirms again', async () => {
    const { incident, requestId } = await mission();
    const again = () =>
      as(world.nearOperator)('post', '/v1/receiving-responses', {
        receivingRequestId: requestId,
        decision: 'accept',
      });
    assert.equal((await again()).status, 409);
    expectStatus(
      await call('put', `/v1/medical/facilities/${world.near.id}/capabilities`, {
        token: world.ops.token,
        body: { capabilities: [{ code: 'trauma_center', status: 'available' }], source: 'test' },
      }),
      200,
    );
    expectStatus(
      await paramedic()('put', `/v1/incidents/${incident.id}/requirements`, {
        capabilityCodes: ['icu', 'trauma_center'],
      }),
      200,
    );
    assert.deepEqual(codes(await show(incident.id)), ['REQUIREMENTS_CHANGED']);
    expectStatus(await again(), 200);
    assert.deepEqual(codes(await show(incident.id)), []);
  });
});

describe('the drive', () => {
  it('goes to the pickup until the patient is on board, and ignores an old position', async () => {
    const { incident, ambulance } = await mission();
    assert.equal((await route(incident.id)).leg, 'to_hospital');
    expectStatus(await locate(ambulance.id), 200);
    assert.equal((await route(incident.id)).leg, 'to_pickup');

    await step(incident, 'patient-on-board');
    const onBoard = await route(incident.id);
    assert.equal(onBoard.leg, 'to_hospital');
    assert.equal(onBoard.positionStale, false);
    assert.equal(onBoard.geometry[0][0], 12.975);

    await context.pool.query(
      "UPDATE ambulance_locations SET recorded_at = now() - interval '3 minutes' WHERE ambulance_id = $1",
      [ambulance.id],
    );
    assert.equal((await route(incident.id)).positionStale, true);
    assert.equal((await show(incident.id)).ambulancePositionStale, true);
  });

  it('forgets that the patient is on board when the ambulance is replaced', async () => {
    const { incident } = await mission();
    await step(incident, 'patient-on-board');
    const other = expectStatus(
      await as(world.ops)('post', '/v1/ambulances', { callSign: `R-${unique()}`, vehicleType: 'als' }),
      201,
    );
    const moved = expectStatus(
      await paramedic()('patch', `/v1/incidents/${incident.id}/ambulance`, { ambulanceId: other.id }),
      200,
    );
    assert.equal(moved.patientOnBoardAt, null);
  });

  it('can undo an arrival with a reason and keep the acceptance', async () => {
    const { incident } = await mission();
    await step(incident, 'arrival');
    const version = (await show(incident.id)).version;
    const path = `/v1/incidents/${incident.id}/arrival/revert`;
    assert.equal((await paramedic()('post', path, { expectedVersion: version })).status, 400);
    const back = await step(incident, 'arrival/revert', { reason: 'Turned away at the door' });
    assert.equal(back.status, 'destination_confirmed');
    assert.equal(back.arrivedAt, null);
    assert.equal(back.receivingRequests.find((r) => r.facility.id === world.near.id).status, 'accepted');
  });

  it('turns driver reports into alerts until acknowledged, without doubting the destination', async () => {
    const { incident } = await mission();
    expectStatus(
      await paramedic()('post', `/v1/incidents/${incident.id}/driver-reports`, {
        type: 'obstruction',
        note: 'Road closed',
      }),
      200,
    );
    const alerted = await show(incident.id);
    assert.deepEqual(codes(alerted), ['DRIVER_OBSTRUCTION']);
    assert.match(alerted.alerts[0].message, /Road closed/);
    assert.deepEqual([alerted.hasAlert, alerted.destinationAtRisk], [true, false]);
    const clear = expectStatus(
      await paramedic()('post', `/v1/incidents/${incident.id}/driver-reports/acknowledge`),
      200,
    );
    assert.deepEqual(codes(clear), []);
  });
});

describe('accounts', () => {
  it('can be re-invited, which retires the old link', async () => {
    const email = `lost-${unique()}@example.test`;
    const first = expectStatus(
      await as(world.admin)('post', '/v1/users/invite', { email, fullName: 'Lost', role: 'paramedic' }),
      201,
    );
    const again = expectStatus(await as(world.admin)('post', `/v1/users/${first.user.id}/reinvite`), 200);
    const accept = (token) =>
      call('post', '/v1/auth/accept-invite', { ip: randomIp(), body: { token, password: PASSWORD } });
    assert.notEqual((await accept(first.inviteToken)).status, 200);
    assert.equal((await accept(again.inviteToken)).status, 200);
    assert.equal((await as(world.admin)('post', `/v1/users/${first.user.id}/reinvite`)).status, 409);
  });

  it('store a control phone number every signed-in user can read', async () => {
    expectStatus(await as(world.admin)('patch', '/v1/tenant', { controlPhone: '+91 265 000 0000' }), 200);
    assert.equal(expectStatus(await as(world.crew)('get', '/v1/tenant'), 200).controlPhone, '+91 265 000 0000');
    assert.equal((await as(world.admin)('patch', '/v1/tenant', { controlPhone: 'tel:x' })).status, 400);
  });
});

describe('rate limit', () => {
  it('counts users behind one address separately', async () => {
    const { createApp } = await import('../../src/app.js');
    const shared = client(createApp({ rateLimits: { api: { max: 3, windowSeconds: 60 } } }));
    const one = await inviteUser(call, world.admin.token, 'paramedic');
    const two = await inviteUser(call, world.admin.token, 'paramedic');
    const hit = (token) => shared('get', '/v1/me', { token });
    for (let i = 0; i < 3; i += 1) assert.equal((await hit(one.token)).status, 200);
    assert.equal((await hit(one.token)).status, 429);
    assert.equal((await hit(two.token)).status, 200);
  });
});
