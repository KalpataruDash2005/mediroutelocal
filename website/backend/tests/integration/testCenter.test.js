import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import request from 'supertest';
import { createApp } from '../../src/app.js';
import { closePostgres, pool } from '../../src/config/database/postgres.js';
import { migrate } from '../../src/config/migrate.js';
import { seedFleet } from '../../scripts/seedFleet.js';

const PASSWORD = process.env.SEED_PASSWORD || 'MediRoute!2026';

describe('Super Admin Test Center Integration (RBAC, Simulation, Routing, Findings, Security, Perf)', () => {
  let app;
  let superAdminToken;
  let orgAdminToken;
  let driverToken;
  let createdScenarioId;
  let createdExecutionId;
  let createdSimId;

  before(async () => {
    await migrate({ log: () => {} });
    await seedFleet({ log: () => {} });
    app = createApp();

    const login = async (email) => {
      const res = await request(app).post('/v1/auth/login').send({ email, password: PASSWORD });
      assert.equal(res.status, 200, `Login failed for ${email}: ${JSON.stringify(res.body)}`);
      return res.body.data.accessToken;
    };

    superAdminToken = await login('superadmin@mediroute.local');
    orgAdminToken = await login('admin@vadodara-ems.org');
    driverToken = await login('driver1@vadodara-ems.org');
  });

  after(async () => {
    await closePostgres();
  });

  it('enforces strict SUPER_ADMIN RBAC on /v1/test-center/*', async () => {
    const unauth = await request(app).get('/v1/test-center/overview');
    assert.equal(unauth.status, 401);

    const drv = await request(app)
      .get('/v1/test-center/overview')
      .set('Authorization', `Bearer ${driverToken}`);
    assert.equal(drv.status, 403);

    const org = await request(app)
      .get('/v1/test-center/overview')
      .set('Authorization', `Bearer ${orgAdminToken}`);
    assert.equal(org.status, 403);

    const sa = await request(app)
      .get('/v1/test-center/overview')
      .set('Authorization', `Bearer ${superAdminToken}`);
    assert.equal(sa.status, 200);
    assert.equal(sa.body.data.simulation.environment, 'simulation');
    assert.equal(sa.body.data.production.environment, 'production');
  });

  it('creates, duplicates, and executes a road blockage scenario with real Valhalla & Expected vs Actual', async () => {
    const createRes = await request(app)
      .post('/v1/test-center/scenarios')
      .set('Authorization', `Bearer ${superAdminToken}`)
      .send({
        name: 'Integration Road Blockage Test',
        category: 'road_traffic',
        severity: 'high',
        origin: { latitude: 22.3072, longitude: 73.1812 },
        destination: { latitude: 22.3225, longitude: 73.2105 },
        hurdles: [{ type: 'full_blockage', severity: 'critical', activateAtStep: 2, durationSteps: 6 }],
        expectedOutcomes: { reroutingTriggered: true, blockageAvoided: true, maxRoutingMs: 5000 },
      });
    assert.equal(createRes.status, 201);
    createdScenarioId = createRes.body.data.id;

    const dupRes = await request(app)
      .post(`/v1/test-center/scenarios/${createdScenarioId}/duplicate`)
      .set('Authorization', `Bearer ${superAdminToken}`);
    assert.equal(dupRes.status, 201);

    const execRes = await request(app)
      .post('/v1/test-center/executions')
      .set('Authorization', `Bearer ${superAdminToken}`)
      .send({ scenarioId: createdScenarioId });
    assert.equal(execRes.status, 201);
    createdExecutionId = execRes.body.data.id;
    assert.ok(Array.isArray(execRes.body.data.assertions));
    assert.ok(['PASS', 'PARTIAL', 'BLOCKED', 'FAIL'].includes(execRes.body.data.result));
  });

  it('runs interactive driver simulation with GPS hurdles & invalid coordinate rejection', async () => {
    const initRes = await request(app)
      .post('/v1/test-center/simulations')
      .set('Authorization', `Bearer ${superAdminToken}`)
      .send({
        origin: { latitude: 22.3072, longitude: 73.1812 },
        destination: { latitude: 22.3225, longitude: 73.2105 },
      });
    assert.equal(initRes.status, 201);
    createdSimId = initRes.body.data.simulation.id;

    // Invalid coordinates must be rejected without corrupting current_position
    const invRes = await request(app)
      .post(`/v1/test-center/simulations/${createdSimId}/tick`)
      .set('Authorization', `Bearer ${superAdminToken}`)
      .send({ action: 'inject_gps', gpsCondition: 'invalid', customCoord: { latitude: 999, longitude: -999 } });
    assert.equal(invRes.status, 200);
    assert.equal(invRes.body.data.rejected, true);
    assert.equal(invRes.body.data.simulation.gps_signal_status, 'invalid');
    assert.ok(Math.abs(invRes.body.data.simulation.current_position.latitude) <= 90);

    // Lost & reconnection
    await request(app)
      .post(`/v1/test-center/simulations/${createdSimId}/tick`)
      .set('Authorization', `Bearer ${superAdminToken}`)
      .send({ action: 'inject_gps', gpsCondition: 'lost' });

    const recRes = await request(app)
      .post(`/v1/test-center/simulations/${createdSimId}/tick`)
      .set('Authorization', `Bearer ${superAdminToken}`)
      .send({ action: 'inject_gps', gpsCondition: 'reconnection' });
    assert.equal(recRes.body.data.simulation.gps_signal_status, 'reconnected');

    // Verify simulation ID never leaked into production nav_trips
    const leak = await pool.query('SELECT COUNT(*)::int AS cnt FROM nav_trips WHERE id = $1', [createdSimId]);
    assert.equal(leak.rows[0].cnt, 0);
  });

  it('supports Notes -> Findings -> Dev Task Handoff and Wont Fix justification', async () => {
    const noteRes = await request(app)
      .post('/v1/test-center/notes')
      .set('Authorization', `Bearer ${superAdminToken}`)
      .send({ title: 'Observed delay on detour', content: 'Detour added 45s', executionId: createdExecutionId });
    assert.equal(noteRes.status, 201);

    const convRes = await request(app)
      .patch(`/v1/test-center/notes/${noteRes.body.data.id}`)
      .set('Authorization', `Bearer ${superAdminToken}`)
      .send({ convertToFinding: true });
    assert.equal(convRes.status, 200);
    const findingId = convRes.body.data.finding.id;

    // Wont Fix without justification must fail with 409
    const badWontFix = await request(app)
      .patch(`/v1/test-center/findings/${findingId}`)
      .set('Authorization', `Bearer ${superAdminToken}`)
      .send({ status: 'Wont Fix' });
    assert.equal(badWontFix.status, 409);

    const devTaskRes = await request(app)
      .patch(`/v1/test-center/findings/${findingId}`)
      .set('Authorization', `Bearer ${superAdminToken}`)
      .send({ convertToDevTask: true, status: 'Confirmed' });
    assert.equal(devTaskRes.status, 200);
    assert.ok(devTaskRes.body.data.dev_task.problem);
  });

  it('runs controlled security checks and bounded performance tests', async () => {
    const secRes = await request(app)
      .post('/v1/test-center/security/run')
      .set('Authorization', `Bearer ${superAdminToken}`);
    assert.equal(secRes.status, 200);
    assert.ok(secRes.body.data.length >= 4);

    // High-load without confirmation rejected
    const unconfirmed = await request(app)
      .post('/v1/test-center/performance/run')
      .set('Authorization', `Bearer ${superAdminToken}`)
      .send({ virtualAmbulances: 15, maxEvents: 80, confirmedHighLoad: false });
    assert.equal(unconfirmed.status, 409);

    const perfRes = await request(app)
      .post('/v1/test-center/performance/run')
      .set('Authorization', `Bearer ${superAdminToken}`)
      .send({ name: 'Integration Perf Sample', virtualAmbulances: 2, maxEvents: 6, concurrentScenarios: 2 });
    assert.equal(perfRes.status, 201);
    assert.equal(perfRes.body.data.samples_count, 6);
    assert.ok(perfRes.body.data.summary.sampleWarning);
  });
});
