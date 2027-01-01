// Redis, MongoDB and the optimization service are all unreachable in this process.
import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import {
  PASSWORD,
  ask,
  client,
  createIncident,
  createWorld,
  expectStatus,
  inviteUser,
  randomIp,
  setup,
} from '../helpers/setup.js';

let context;
let call;
let world;

before(async () => {
  context = await setup({
    optimizer: false,
    overrides: {
      REDIS_URL: 'redis://127.0.0.1:1',
      MONGODB_URL: 'mongodb://127.0.0.1:1/',
      OPTIMIZATION_URL: 'http://127.0.0.1:1',
    },
  });
  call = client(context.app);
  world = await createWorld(call);
});
after(() => context.teardown());

describe('degraded operation', () => {
  it('reports degraded readiness', async () => {
    const response = await call('get', '/health/ready');
    assert.equal(response.status, 200);
    assert.equal(response.body.status, 'degraded');
    assert.deepEqual(response.body.dependencies, {
      postgres: 'up',
      mongodb: 'down',
      redis: 'down',
      optimization: 'down',
    });
  });

  it('keeps rate limiting and lockout with the in-process fallback', async () => {
    const user = await inviteUser(call, world.admin.token, 'dispatcher');
    const login = (password, ip = randomIp()) =>
      call('post', '/v1/auth/login', { ip, body: { email: user.email, password } });
    for (let i = 0; i < 5; i += 1) assert.equal((await login('wrong-password-1')).status, 401);
    assert.equal((await login(PASSWORD)).status, 429);
    const ip = randomIp();
    let last;
    for (let i = 0; i < 21; i += 1) {
      last = await call('post', '/v1/auth/login', {
        ip,
        body: { email: `n${i}@example.test`, password: 'x' },
      });
    }
    assert.equal(last.status, 429);
    assert.ok(last.headers['retry-after']);
  });

  it('answers 503 for recommendations but still confirms a destination without an ETA', async () => {
    const incident = await createIncident(call, world.dispatcher.token);
    const recommendation = await call('post', `/v1/incidents/${incident.id}/recommendations`, {
      token: world.dispatcher.token,
      body: {},
    });
    assert.equal(recommendation.status, 503);
    assert.equal(recommendation.body.error.code, 'OPTIMIZER_UNAVAILABLE');

    await ask(call, world, incident.id, world.near, world.nearOperator);
    const current = expectStatus(
      await call('get', `/v1/incidents/${incident.id}`, { token: world.dispatcher.token }),
      200,
    );
    const confirmed = expectStatus(
      await call('post', `/v1/incidents/${incident.id}/destination`, {
        token: world.dispatcher.token,
        body: { facilityId: world.near.id, confirmed: true, expectedVersion: current.version },
      }),
      200,
    );
    const [decision] = confirmed.destinationDecisions;
    assert.equal(decision.routeProvider, 'unavailable');
    assert.equal(decision.etaMinutes, null);
    assert.equal(decision.distanceKm, null);
  });

  it('returns 503 for facility profiles and writes no audit event for the failed update', async () => {
    const path = `/v1/medical/facilities/${world.near.id}/profile`;
    assert.equal((await call('get', path, { token: world.ops.token })).status, 503);
    const put = await call('put', path, {
      token: world.ops.token,
      body: { attributes: {}, equipment: [], notes: '' },
    });
    assert.equal(put.status, 503);
    const { rows } = await context.pool.query(
      "SELECT 1 FROM audit_events WHERE action = 'facility.profile_updated' AND target_id = $1",
      [world.near.id],
    );
    assert.equal(rows.length, 0);
  });

  it('runs maintenance without Redis and stops cleanly', async () => {
    const { startJobs } = await import('../../src/jobs/index.js');
    const incident = await createIncident(call, world.dispatcher.token);
    const requestId = await ask(call, world, incident.id, world.far, world.farOperator, null);
    await context.pool.query(
      `UPDATE receiving_requests SET requested_at = now() - interval '1 hour',
              expires_at = now() - interval '1 minute' WHERE id = $1`,
      [requestId],
    );
    const stop = startJobs();
    let status;
    for (let i = 0; i < 40 && status !== 'expired'; i += 1) {
      await new Promise((resolve) => setTimeout(resolve, 250));
      ({ status } = (
        await context.pool.query('SELECT status FROM receiving_requests WHERE id = $1', [requestId])
      ).rows[0]);
    }
    assert.equal(status, 'expired');
    await stop();
  });

  // Keep last: it closes the pool.
  it('reports 503 when PostgreSQL is unreachable', async () => {
    const { closePostgres } = await import('../../src/config/database/postgres.js');
    await closePostgres();
    const response = await call('get', '/health/ready');
    assert.equal(response.status, 503);
    assert.equal(response.body.status, 'unavailable');
  });
});
