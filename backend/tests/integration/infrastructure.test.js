import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import {
  client,
  createFacility,
  createIncident,
  createWorld,
  expectStatus,
  setup,
} from '../helpers/setup.js';

let context;
let call;
let world;
let db;
let redis;

before(async () => {
  context = await setup();
  call = client(context.app);
  world = await createWorld(call);
  db = await (await import('../../src/config/database/mongodb.js')).getMongoDb();
  redis = (await import('../../src/config/database/redis.js')).getRedis();
});
after(() => context.teardown());

async function recommendation() {
  const incident = await createIncident(call, world.dispatcher.token);
  const data = expectStatus(
    await call('post', `/v1/incidents/${incident.id}/recommendations`, {
      token: world.dispatcher.token,
      body: {},
    }),
    200,
  );
  return { incident, runId: data.runId };
}

const eventOf = async (runId) =>
  (await context.pool.query("SELECT * FROM outbox_events WHERE payload->>'runId' = $1", [runId])).rows[0];
const makeDue = (runId) =>
  context.pool.query("UPDATE outbox_events SET next_attempt_at = 'epoch' WHERE payload->>'runId' = $1", [
    runId,
  ]);

describe('MongoDB documents and the outbox', () => {
  it('rejects invalid documents and has the unique and TTL indexes', async () => {
    await assert.rejects(
      db.collection('optimization_run_documents').insertOne({ _id: 'short' }),
      /validation/i,
    );
    await assert.rejects(
      db.collection('facility_capability_profiles').insertOne({ tenantId: 'x' }),
      /validation/i,
    );
    const profiles = await db.collection('facility_capability_profiles').indexes();
    assert.ok(profiles.find((i) => i.name === 'tenant_facility_unique').unique);
    const runs = await db.collection('optimization_run_documents').indexes();
    assert.equal(runs.find((i) => i.name === 'created_ttl').expireAfterSeconds, 365 * 24 * 60 * 60);
  });

  it('stores and returns facility profiles, rejecting operator keys', async () => {
    const path = `/v1/medical/facilities/${world.near.id}/profile`;
    const token = world.nearOperator.token;
    const empty = expectStatus(await call('get', path, { token }), 200);
    assert.deepEqual(empty, { attributes: {}, equipment: [], notes: '', updatedAt: null });
    const body = { attributes: { helipad: true, beds: { icu: 4 } }, equipment: ['ct'], notes: 'n' };
    expectStatus(await call('put', path, { token, body }), 200);
    const saved = expectStatus(await call('get', path, { token }), 200);
    assert.deepEqual(saved.attributes, body.attributes);
    assert.ok(saved.updatedAt);
    const bad = await call('put', path, { token, body: { ...body, attributes: { a: { $where: '1' } } } });
    assert.equal(bad.status, 400);
  });

  it('keeps the event pending when the MongoDB write fails, retries, then delivers idempotently', async () => {
    const { dispatchOutbox } = await import('../../src/services/outboxService.js');
    const { optimizationRunDocuments } = await import('../../src/repositories/mongodb/index.js');
    const { runId } = await recommendation();
    const tenantId = world.admin.user.tenant.id;
    const fail = () => Promise.reject(new Error('mongo write failed'));

    await makeDue(runId);
    await dispatchOutbox({ writeDocument: fail });
    let event = await eventOf(runId);
    assert.equal(event.status, 'pending');
    assert.equal(event.attempts, 1);
    assert.match(event.last_error, /mongo write failed/);
    assert.ok(event.next_attempt_at > new Date(), 'backed off');
    assert.equal(await optimizationRunDocuments.findRunDocument(tenantId, runId), null);

    await makeDue(runId);
    await dispatchOutbox();
    event = await eventOf(runId);
    assert.equal(event.status, 'done');
    const document = await optimizationRunDocuments.findRunDocument(tenantId, runId);
    assert.equal(document.response.runId, runId);

    await optimizationRunDocuments.upsertRunDocument({ ...event.payload, tenantId });
    assert.equal(await db.collection('optimization_run_documents').countDocuments({ _id: runId }), 1);
  });

  it('marks an event dead after 8 attempts', async () => {
    const { dispatchOutbox } = await import('../../src/services/outboxService.js');
    const { runId } = await recommendation();
    for (let i = 0; i < 8; i += 1) {
      await makeDue(runId);
      await dispatchOutbox({ writeDocument: () => Promise.reject(new Error('down')) });
    }
    let event = await eventOf(runId);
    assert.equal(event.status, 'dead');
    assert.equal(event.attempts, 8);

    const { requeueDeadEvents } = await import('../../src/services/outboxService.js');
    await requeueDeadEvents();
    assert.equal((await eventOf(runId)).status, 'dead', 'still cooling off');
    await context.pool.query(
      "UPDATE outbox_events SET updated_at = now() - interval '16 minutes' WHERE id = $1",
      [event.id],
    );
    assert.ok((await requeueDeadEvents()) >= 1);
    event = await eventOf(runId);
    assert.deepEqual([event.status, event.attempts], ['pending', 0]);
    await makeDue(runId);
    await dispatchOutbox();
    assert.equal((await eventOf(runId)).status, 'done');
  });
});

describe('Redis cache', () => {
  it('caches the directory with a TTL, invalidates on write and ignores it for safety checks', async () => {
    const base = `cache:facilities:${world.admin.user.tenant.id}`;
    const token = world.ops.token;
    const list = async () => expectStatus(await call('get', '/v1/medical/facilities', { token }), 200);
    const version = async () => Number(await redis.get(`${base}:version`)) || 0;
    await list();
    const before_ = await version();
    const ttl = await redis.ttl(`${base}:v${before_}`);
    assert.ok(ttl > 0 && ttl <= 30);
    const versionTtl = await redis.ttl(`${base}:version`);
    assert.ok(versionTtl > 30 && versionTtl <= 24 * 60 * 60);
    const cached = await list();
    assert.equal(cached.find((f) => f.id === world.near.id).availability.state, 'fresh');

    const added = await createFacility(call, token, { capabilities: [] });
    assert.ok((await version()) > before_);
    assert.ok((await list()).some((f) => f.id === added.id));

    // A change the cache does not know about must still block a receiving request.
    const incident = await createIncident(call, world.dispatcher.token);
    await context.pool.query(
      "UPDATE facility_capabilities SET status = 'unavailable' WHERE facility_id = $1 AND capability_code = 'icu'",
      [world.far.id],
    );
    const response = await call('post', `/v1/incidents/${incident.id}/receiving-requests`, {
      token: world.dispatcher.token,
      body: { facilityIds: [world.far.id] },
    });
    assert.equal(response.status, 422);
  });
});

describe('cache race', () => {
  it('cannot be refilled with rows read before a write', async () => {
    const { facilityCache } = await import('../../src/repositories/redis/index.js');
    const tenantId = world.admin.user.tenant.id;
    const reader = await facilityCache.getCachedFacilities(tenantId); // reader starts its query
    await facilityCache.invalidateFacilityCache(tenantId); // a write commits meanwhile
    await facilityCache.setCachedFacilities(tenantId, reader.version, [{ stale: true }]);
    assert.equal((await facilityCache.getCachedFacilities(tenantId)).rows, null);
  });
});

describe('background jobs', () => {
  it('deliver outbox events through BullMQ', async () => {
    const { startJobs } = await import('../../src/jobs/index.js');
    const { runId } = await recommendation();
    await makeDue(runId);
    const stop = startJobs();
    try {
      let status;
      for (let i = 0; i < 60 && status !== 'done'; i += 1) {
        await new Promise((resolve) => setTimeout(resolve, 250));
        ({ status } = await eventOf(runId));
      }
      assert.equal(status, 'done');
      assert.ok((await redis.keys('bull:mediroute-maintenance:*')).length > 0);
    } finally {
      await stop();
    }
  });
});

describe('readiness', () => {
  it('reports every dependency up', async () => {
    const response = await call('get', '/health/ready');
    assert.equal(response.status, 200);
    assert.deepEqual(response.body, {
      status: 'ok',
      dependencies: { postgres: 'up', mongodb: 'up', redis: 'up', optimization: 'up' },
    });
  });
});
