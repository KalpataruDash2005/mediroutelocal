// Integration setup. Runs against the docker-compose databases from the root .env, but in separate
// `mediroute_test` databases (Redis: index 1) so the seeded demo data is never touched. Data created
// here is unique per run (audit rows are append-only and therefore stay in the test database).
import { spawn, spawnSync } from 'node:child_process';
import { randomBytes, randomInt } from 'node:crypto';
import { existsSync } from 'node:fs';
import { createServer } from 'node:net';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import supertest from 'supertest';

const root = fileURLToPath(new URL('../../../', import.meta.url));
const TEST_DB = 'mediroute_test';
export const PASSWORD = `Test-${randomBytes(12).toString('hex')}`;

const freePort = () =>
  new Promise((resolve, reject) => {
    const server = createServer().once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      server.close(() => resolve(port));
    });
  });

async function startOptimizer(token) {
  const service = `${root}optimization-service`;
  const python = [`${service}/.venv/Scripts/python.exe`, `${service}/.venv/bin/python`].find(existsSync);
  if (!python) throw new Error('optimization-service/.venv is required for integration tests');
  const port = await freePort();
  const child = spawn(
    python,
    ['-m', 'uvicorn', 'app.main:create_app', '--factory', '--host', '127.0.0.1', '--port', String(port)],
    { cwd: service, env: { ...process.env, OPTIMIZATION_TOKEN: token }, stdio: 'ignore' },
  );
  const url = `http://127.0.0.1:${port}`;
  const stop = () => {
    // The Windows venv launcher starts a child interpreter: stop the tree we started.
    if (process.platform === 'win32') spawnSync('taskkill', ['/pid', String(child.pid), '/t', '/f']);
    else child.kill();
  };
  for (let attempt = 0; attempt < 100; attempt += 1) {
    try {
      if ((await fetch(`${url}/health`)).ok) return { url, stop };
    } catch {
      await new Promise((resolve) => setTimeout(resolve, 150));
    }
  }
  stop();
  throw new Error('optimization service did not start');
}

async function ensureDatabase(url) {
  const client = new pg.Client({ connectionString: url });
  await client.connect();
  try {
    const found = await client.query('SELECT 1 FROM pg_database WHERE datname = $1', [TEST_DB]);
    if (!found.rowCount) await client.query(`CREATE DATABASE ${TEST_DB}`);
  } finally {
    await client.end();
  }
}

/** Sets the environment before any application module is imported. */
export async function setup({ overrides = {}, optimizer = true, rateLimits } = {}) {
  try {
    process.loadEnvFile(`${root}.env`);
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
  const base = new URL(process.env.DATABASE_URL);
  await ensureDatabase(base.href);
  base.pathname = `/${TEST_DB}`;
  const redis = new URL(process.env.REDIS_URL);
  redis.pathname = '/1';
  Object.assign(process.env, {
    NODE_ENV: 'test',
    DATABASE_URL: base.href,
    MONGODB_DB: TEST_DB,
    REDIS_URL: redis.href,
    BCRYPT_ROUNDS: '4',
    ROUTING_URL: 'off', // tests never call the internet
    COOKIE_SECURE: 'false',
    TRUST_PROXY: 'loopback', // the test client plays the reverse proxy to vary its address
    SESSION_MAX_HOURS: '24',
    CORS_ORIGIN: 'http://localhost:8080',
    STATUS_FRESHNESS_MINUTES: '30',
    RECEIVING_REQUEST_TTL_MINUTES: '15',
  });
  const service = optimizer ? await startOptimizer(process.env.OPTIMIZATION_TOKEN) : null;
  if (service) process.env.OPTIMIZATION_URL = service.url;
  Object.assign(process.env, overrides);

  const { migrate } = await import('../../src/config/migrate.js');
  await migrate({ log: () => {} });
  const { connectRedis, closeRedis } = await import('../../src/config/database/redis.js');
  const { closePostgres, pool } = await import('../../src/config/database/postgres.js');
  const { closeMongo } = await import('../../src/config/database/mongodb.js');
  const { createApp } = await import('../../src/app.js');
  await connectRedis(overrides.REDIS_URL ? 200 : 2000);
  const app = createApp({ rateLimits });

  return {
    app,
    pool,
    async teardown() {
      await Promise.allSettled([closeRedis(), closeMongo(), closePostgres()]);
      service?.stop();
    },
  };
}

export const randomIp = () => `198.51.${randomInt(0, 255)}.${randomInt(1, 255)}`;
export const unique = () => randomBytes(5).toString('hex');

/** `call(method, path, {token, body, headers, ip})` returns the supertest response. */
export function client(app) {
  const ip = randomIp();
  return (method, path, { token, body, headers = {}, ip: from = ip } = {}) => {
    let request = supertest(app)[method](path).set('X-Forwarded-For', from);
    if (token) request = request.set('Authorization', `Bearer ${token}`);
    for (const [name, value] of Object.entries(headers)) request = request.set(name, value);
    return body === undefined ? request : request.send(body);
  };
}

export function expectStatus(response, status) {
  if (response.status !== status) {
    throw new Error(`expected ${status}, got ${response.status}: ${JSON.stringify(response.body)}`);
  }
  return response.body.data;
}

export async function registerOrganization(call) {
  const email = `admin-${unique()}@example.test`;
  const response = await call('post', '/v1/tenants', {
    ip: randomIp(),
    body: {
      organizationName: `Org ${unique()}`,
      organizationType: 'emergency_coordination',
      region: 'Test region',
      fullName: 'Test Admin',
      email,
      password: PASSWORD,
    },
  });
  const session = expectStatus(response, 201);
  return { ...session, token: session.accessToken, email, cookie: response.headers['set-cookie'][0] };
}

export async function inviteUser(call, adminToken, role, links = {}) {
  const email = `${role}-${unique()}@example.test`;
  const invited = expectStatus(
    await call('post', '/v1/users/invite', {
      token: adminToken,
      body: { email, fullName: `Test ${role}`, role, ...links },
    }),
    201,
  );
  const session = expectStatus(
    await call('post', '/v1/auth/accept-invite', {
      ip: randomIp(),
      body: { token: invited.inviteToken, password: PASSWORD },
    }),
    200,
  );
  return { token: session.accessToken, user: session.user, email };
}

export async function createFacility(call, token, { capabilities = ['icu'], status, latitude = 12.98 } = {}) {
  const facility = expectStatus(
    await call('post', '/v1/medical/facilities', {
      token,
      body: {
        name: `Facility ${unique()}`,
        latitude,
        longitude: 77.6,
        address: 'Test address',
        contactName: 'Contact',
        contactPhone: '000',
        dataOwner: 'Test',
      },
    }),
    201,
  );
  if (capabilities.length) {
    expectStatus(
      await call('put', `/v1/medical/facilities/${facility.id}/capabilities`, {
        token,
        body: { capabilities: capabilities.map((code) => ({ code, status: 'available' })), source: 'test' },
      }),
      200,
    );
  }
  if (status) {
    expectStatus(
      await call('post', `/v1/medical/facilities/${facility.id}/status`, {
        token,
        body: { status, source: 'test' },
      }),
      201,
    );
  }
  return facility;
}

/** One organization with every role, two ICU facilities with operators and one ambulance. */
export async function createWorld(call) {
  const admin = await registerOrganization(call);
  const ops = await inviteUser(call, admin.token, 'operations_manager');
  const dispatcher = await inviteUser(call, admin.token, 'dispatcher');
  const near = await createFacility(call, ops.token, { status: 'accepting', latitude: 12.98 });
  const far = await createFacility(call, ops.token, { status: 'accepting', latitude: 13.05 });
  const ambulance = expectStatus(
    await call('post', '/v1/ambulances', {
      token: ops.token,
      body: { callSign: `T-${unique()}`, vehicleType: 'als' },
    }),
    201,
  );
  const crew = await inviteUser(call, admin.token, 'ambulance_operator', { ambulanceId: ambulance.id });
  const nearOperator = await inviteUser(call, admin.token, 'hospital_operator', { facilityId: near.id });
  const farOperator = await inviteUser(call, admin.token, 'hospital_operator', { facilityId: far.id });
  const paramedic = await inviteUser(call, admin.token, 'paramedic');
  return { admin, ops, dispatcher, paramedic, crew, nearOperator, farOperator, near, far, ambulance };
}

export async function createIncident(call, token, { ambulanceId, requirements = ['icu'] } = {}) {
  const incident = expectStatus(
    await call('post', '/v1/incidents', {
      token,
      body: {
        pickupLatitude: 12.97,
        pickupLongitude: 77.59,
        pickupDescription: 'Test pickup',
        ambulanceId,
      },
    }),
    201,
  );
  if (!requirements) return incident;
  return expectStatus(
    await call('put', `/v1/incidents/${incident.id}/requirements`, {
      token,
      body: { capabilityCodes: requirements },
    }),
    200,
  );
}

/** Sends a request to the facility; with a `decision` its operator answers. Returns the request id. */
export async function ask(call, world, incidentId, facility, operator, decision = 'accept') {
  const incident = expectStatus(
    await call('post', `/v1/incidents/${incidentId}/receiving-requests`, {
      token: world.dispatcher.token,
      body: { facilityIds: [facility.id] },
    }),
    201,
  );
  const request = incident.receivingRequests.find((r) => r.facility.id === facility.id);
  if (decision) {
    expectStatus(
      await call('post', '/v1/receiving-responses', {
        token: operator.token,
        body: { receivingRequestId: request.id, decision, reason: decision === 'accept' ? undefined : 'no' },
      }),
      200,
    );
  }
  return request.id;
}
