import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { after, before, describe, it } from 'node:test';
import jwt from 'jsonwebtoken';
import {
  PASSWORD,
  client,
  expectStatus,
  inviteUser,
  randomIp,
  registerOrganization,
  setup,
  unique,
} from '../helpers/setup.js';

let context;
let call;
let admin;

before(async () => {
  context = await setup({ optimizer: false, overrides: { OPTIMIZATION_URL: 'http://127.0.0.1:1' } });
  call = client(context.app);
  admin = await registerOrganization(call);
});
after(() => context.teardown());

const login = (email, password, options = {}) =>
  call('post', '/v1/auth/login', { ip: randomIp(), body: { email, password }, ...options });
const refresh = (cookie, headers) =>
  call('post', '/v1/auth/refresh', { headers: { Cookie: cookie, ...headers } });
const cookieOf = (response) => response.headers['set-cookie'][0];

describe('access tokens', () => {
  const sign = (claims = {}, options = {}, secret = process.env.JWT_SECRET) => {
    const { sub, tid, sid } = jwt.decode(admin.token);
    const merged = {
      algorithm: 'HS256',
      subject: sub,
      issuer: 'mediroute-api',
      audience: 'mediroute-web',
      expiresIn: 60,
      ...options,
    };
    // jsonwebtoken rejects explicitly undefined options.
    if (merged.expiresIn === undefined) delete merged.expiresIn;
    return jwt.sign({ tid, sid, ...claims }, secret, merged);
  };
  const me = (token) => call('get', '/v1/me', { token });

  it('returns the current user for a valid token', async () => {
    const user = expectStatus(await me(sign()), 200);
    assert.equal(user.role, 'tenant_admin');
    assert.ok(user.permissions.includes('user:manage'));
    assert.equal(user.passwordHash, undefined);
  });
  it('rejects expired, wrong issuer, wrong audience, tampered, unsigned and other algorithms', async () => {
    const expired = await me(sign({ exp: Math.floor(Date.now() / 1000) - 10 }, { expiresIn: undefined }));
    assert.equal(expired.body.error.code, 'TOKEN_EXPIRED');
    const [header, , signature] = sign().split('.');
    const forged = Buffer.from(JSON.stringify({ ...jwt.decode(sign()), tid: admin.user.id })).toString(
      'base64url',
    );
    const bad = [
      sign({}, { issuer: 'someone-else' }),
      sign({}, { audience: 'someone-else' }),
      sign({}, { algorithm: 'HS512' }),
      sign({}, {}, 'z'.repeat(64)),
      sign({}, { expiresIn: undefined }),
      `${header}.${forged}.${signature}`,
      jwt.sign(jwt.decode(sign()), null, { algorithm: 'none' }),
      'garbage',
    ];
    for (const token of bad) {
      const response = await me(token);
      assert.equal(response.status, 401);
      assert.equal(response.body.error.code, 'UNAUTHENTICATED');
    }
    assert.equal((await call('get', '/v1/me')).status, 401);
  });
});

describe('registration and login', () => {
  it('sets an HttpOnly SameSite=Strict cookie scoped to /v1/auth and stores bcrypt', async () => {
    assert.match(admin.cookie, /^mr_refresh=/);
    assert.match(admin.cookie, /HttpOnly/);
    assert.match(admin.cookie, /SameSite=Strict/);
    assert.match(admin.cookie, /Path=\/v1\/auth/);
    const { rows } = await context.pool.query('SELECT password_hash FROM users WHERE id = $1', [
      admin.user.id,
    ]);
    assert.match(rows[0].password_hash, /^\$2b\$04\$/);
  });
  it('answers the same for unknown email, wrong password and over-long password', async () => {
    const responses = [
      await login(`nobody-${unique()}@example.test`, PASSWORD),
      await login(admin.email, 'wrong-password-123'),
      await login(admin.email, `${PASSWORD}${'x'.repeat(80)}`),
    ];
    for (const response of responses) {
      assert.equal(response.status, 401);
      assert.equal(response.body.error.message, 'Invalid email or password.');
    }
    expectStatus(await login(admin.email, PASSWORD), 200);
  });
  it('rejects duplicate emails, weak passwords and unknown fields', async () => {
    const body = {
      organizationName: 'X',
      organizationType: 'hospital_group',
      region: 'R',
      fullName: 'F',
      email: admin.email,
      password: PASSWORD,
    };
    const send = (extra) => call('post', '/v1/tenants', { ip: randomIp(), body: { ...body, ...extra } });
    assert.equal((await send({})).status, 409);
    assert.equal((await send({ email: `a-${unique()}@example.test`, password: 'short' })).status, 400);
    const injected = await send({ email: `a-${unique()}@example.test`, role: 'tenant_admin' });
    assert.equal(injected.body.error.code, 'VALIDATION_ERROR');
  });
  it('locks an account after 5 failures, even for the right password, with a Redis TTL', async () => {
    const user = await inviteUser(call, admin.token, 'dispatcher');
    for (let i = 0; i < 5; i += 1) assert.equal((await login(user.email, 'wrong-password-1')).status, 401);
    const locked = await login(user.email, PASSWORD);
    assert.equal(locked.status, 429);
    assert.equal(locked.body.error.code, 'RATE_LIMITED');

    const { getRedis } = await import('../../src/config/database/redis.js');
    const key = `login:fail:${createHash('sha256').update(user.email.toLowerCase()).digest('hex')}`;
    const ttl = await getRedis().ttl(key);
    assert.ok(ttl > 0 && ttl <= 900);
  });
  it('rate limits the auth endpoints per client address', async () => {
    const ip = randomIp();
    const statuses = [];
    for (let i = 0; i < 21; i += 1) {
      statuses.push((await login(`x-${unique()}@example.test`, 'wrong-password-1', { ip })).status);
    }
    assert.deepEqual(statuses.slice(-2), [401, 429]);
    const { getRedis } = await import('../../src/config/database/redis.js');
    const ttl = await getRedis().ttl(`rl:auth:${ip}`);
    assert.ok(ttl > 0 && ttl <= 60);
  });
});

describe('client address', () => {
  const attempts = async (app, addresses) => {
    const send = client(app);
    const statuses = [];
    for (const ip of addresses) {
      const body = { email: `x-${unique()}@example.test`, password: 'wrong-password-1' };
      statuses.push((await send('post', '/v1/auth/login', { ip, body })).status);
    }
    return statuses;
  };

  it('ignores X-Forwarded-For unless it comes from the configured proxy', async () => {
    const { createApp } = await import('../../src/app.js');
    const limits = { auth: { max: 3, windowSeconds: 60 } };
    for (const trustProxy of [false, '172.28.0.10']) {
      const { getRedis } = await import('../../src/config/database/redis.js');
      const keys = await getRedis().keys('rl:auth:*127.0.0.1');
      if (keys.length) await getRedis().del(...keys);
      const app = createApp({ rateLimits: limits, trustProxy });
      const spoofed = Array.from({ length: 5 }, randomIp);
      assert.deepEqual(await attempts(app, spoofed), [401, 401, 401, 429, 429], String(trustProxy));
    }
  });

  it('records the client address on a failed login', async () => {
    const user = await inviteUser(call, admin.token, 'dispatcher');
    const ip = randomIp();
    assert.equal((await login(user.email, 'wrong-password-1', { ip })).status, 401);
    const { rows } = await context.pool.query(
      "SELECT details FROM audit_events WHERE target_id = $1 AND action = 'auth.login_failed'",
      [user.user.id],
    );
    assert.equal(rows[0].details.ip, ip);
  });
});

describe('refresh rotation', () => {
  it('rotates, and reuse of an old token revokes the whole session', async () => {
    const first = await login(admin.email, PASSWORD);
    const token = first.body.data.accessToken;
    const second = await refresh(cookieOf(first));
    expectStatus(second, 200);
    assert.notEqual(cookieOf(second).split(';')[0], cookieOf(first).split(';')[0]);

    assert.equal((await refresh(cookieOf(first))).status, 401); // reuse
    assert.equal((await refresh(cookieOf(second))).status, 401); // newest token is dead too
    assert.equal((await call('get', '/v1/me', { token })).status, 401);
    assert.equal((await call('get', '/v1/me', { token: second.body.data.accessToken })).status, 401);
    const { rows } = await context.pool.query(
      "SELECT 1 FROM audit_events WHERE actor_id = $1 AND action = 'auth.refresh_reuse_detected'",
      [admin.user.id],
    );
    assert.equal(rows.length, 1);
  });
  it('lets only one of two concurrent rotations succeed', async () => {
    const session = await login(admin.email, PASSWORD);
    const results = await Promise.all([refresh(cookieOf(session)), refresh(cookieOf(session))]);
    assert.deepEqual(results.map((r) => r.status).sort(), [200, 401]);
  });
  it('rejects a foreign Origin and works for the configured one', async () => {
    const session = await login(admin.email, PASSWORD);
    const foreign = await refresh(cookieOf(session), { Origin: 'http://evil.example' });
    assert.equal(foreign.status, 403);
    expectStatus(await refresh(cookieOf(session), { Origin: 'http://localhost:8080' }), 200);
    assert.equal((await call('post', '/v1/auth/refresh')).status, 401);
  });
  it('ends a session at its absolute lifetime, however often it was refreshed', async () => {
    const session = await login(admin.email, PASSWORD);
    const { sid } = jwt.decode(session.body.data.accessToken);
    const age = (hours) =>
      context.pool.query(
        'UPDATE sessions SET created_at = now() - make_interval(hours => $2) WHERE id = $1',
        [sid, hours],
      );
    await age(23);
    const renewed = await refresh(cookieOf(session));
    expectStatus(renewed, 200);
    await age(25);
    assert.equal((await refresh(cookieOf(renewed))).status, 401);
    const { rows } = await context.pool.query('SELECT revoke_reason FROM sessions WHERE id = $1', [sid]);
    assert.equal(rows[0].revoke_reason, 'max_lifetime');
    const token = renewed.body.data.accessToken;
    assert.equal((await call('get', '/v1/me', { token })).status, 401);
  });
  it('logout revokes the session immediately', async () => {
    const session = await login(admin.email, PASSWORD);
    const token = session.body.data.accessToken;
    const out = await call('post', '/v1/auth/logout', { token, headers: { Cookie: cookieOf(session) } });
    assert.deepEqual(expectStatus(out, 200), { loggedOut: true });
    assert.equal((await call('get', '/v1/me', { token })).status, 401);
    assert.equal((await refresh(cookieOf(session))).status, 401);
  });
});

describe('user administration', () => {
  it('accepts an invite once', async () => {
    const email = `once-${unique()}@example.test`;
    const invited = expectStatus(
      await call('post', '/v1/users/invite', {
        token: admin.token,
        body: { email, fullName: 'Once', role: 'dispatcher' },
      }),
      201,
    );
    const accept = () =>
      call('post', '/v1/auth/accept-invite', {
        ip: randomIp(),
        body: { token: invited.inviteToken, password: PASSWORD },
      });
    assert.equal(invited.user.status, 'invited');
    assert.equal((await login(email, PASSWORD)).status, 401);
    expectStatus(await accept(), 200);
    assert.equal((await accept()).status, 400);
  });
  it('disabling a user ends their access at once; admins cannot disable themselves', async () => {
    const user = await inviteUser(call, admin.token, 'dispatcher');
    expectStatus(await call('get', '/v1/me', { token: user.token }), 200);
    expectStatus(
      await call('patch', `/v1/users/${user.user.id}`, { token: admin.token, body: { status: 'disabled' } }),
      200,
    );
    assert.equal((await call('get', '/v1/me', { token: user.token })).status, 401);
    assert.equal((await login(user.email, PASSWORD)).status, 401);
    for (const body of [{ status: 'disabled' }, { role: 'dispatcher' }]) {
      const response = await call('patch', `/v1/users/${admin.user.id}`, { token: admin.token, body });
      assert.equal(response.status, 403);
    }
  });
});
