import { env } from '../config/env.js';
import { pool, withTransaction } from '../config/database/postgres.js';
import { reference, sessions, tenants, users } from '../repositories/postgres/index.js';
import * as vehiclesRepo from '../repositories/postgres/vehicles.js';
import { loginFailures } from '../repositories/redis/index.js';
import { LOGIN_MAX_FAILURES } from '../constants/index.js';
import { AppError, conflict, forbidden, invalid, notFound, unauthenticated } from '../utils/errors.js';
import { logger } from '../utils/logger.js';
import { hashPassword, verifyPassword } from '../utils/password.js';
import { hashToken, randomToken, signAccessToken, verifyAccessToken } from '../utils/tokens.js';
import { hashKey, newKey } from './nav/keys.js';
import { record } from './auditService.js';

export const refreshTtlMs = env.REFRESH_TOKEN_TTL_DAYS * 24 * 60 * 60 * 1000;

export async function presentUser(user, db) {
  return {
    id: user.id,
    email: user.email,
    fullName: user.fullName,
    role: user.role,
    permissions: await reference.listPermissionsForRole(user.role, db),
    facilityId: user.facilityId ?? null,
    ambulanceId: user.ambulanceId ?? null,
    status: user.status,
    tenant: { id: user.tenantId, name: user.tenantName },
  };
}

const actorOf = (user, requestId) => ({
  tenantId: user.tenantId,
  userId: user.id,
  role: user.role,
  requestId,
});

async function addRefreshToken(sessionId, db) {
  const refreshToken = randomToken();
  await sessions.createRefreshToken(
    { sessionId, tokenHash: hashToken(refreshToken), expiresAt: new Date(Date.now() + refreshTtlMs) },
    db,
  );
  return refreshToken;
}

async function buildSession(user, sessionId, refreshToken, db) {
  return {
    refreshToken,
    session: {
      accessToken: signAccessToken({ userId: user.id, tenantId: user.tenantId, sessionId }),
      expiresIn: env.ACCESS_TOKEN_TTL_SECONDS,
      user: await presentUser(user, db),
    },
  };
}

async function startSession(user, db) {
  const { id } = await sessions.createSession({ tenantId: user.tenantId, userId: user.id }, db);
  return buildSession(user, id, await addRefreshToken(id, db), db);
}

export async function registerTenant(input, requestId) {
  const passwordHash = await hashPassword(input.password);
  try {
    return await withTransaction(async (db) => {
      const tenant = await tenants.createTenant(
        { name: input.organizationName, type: input.organizationType, region: input.region },
        db,
      );
      const user = await users.createUser(
        {
          tenantId: tenant.id,
          email: input.email,
          fullName: input.fullName,
          passwordHash,
          role: 'tenant_admin',
          status: 'active',
        },
        db,
      );
      await record(
        actorOf(user, requestId),
        'tenant.registered',
        { targetType: 'tenant', targetId: tenant.id },
        db,
      );
      return startSession(user, db);
    });
  } catch (error) {
    if (error.code === '23505') throw conflict('An account with this email already exists.');
    throw error;
  }
}

async function ensureNavClientId(db) {
  const existing = await db.query(
    'SELECT id FROM nav_clients WHERE active AND NOT simulated ORDER BY created_at ASC LIMIT 1',
  );
  if (existing.rows[0]) return existing.rows[0].id;
  const created = await db.query(
    `INSERT INTO nav_clients (name, key_hash, role) VALUES ('MediRoute GPS Client', $1, 'driver') RETURNING id`,
    [hashKey(newKey())],
  );
  return created.rows[0].id;
}

export async function registerUser(input, requestId) {
  if (input.role && input.role !== 'DRIVER') {
    throw forbidden('Superadmin accounts cannot be self-registered. Sign in with an existing Superadmin account.');
  }
  const passwordHash = await hashPassword(input.password);
  try {
    return await withTransaction(async (db) => {
      const navClientId = await ensureNavClientId(db);
      let tenant;
      if (input.role === 'SUPER_ADMIN') {
        const orgName = input.organizationName?.trim() || `${input.fullName}'s Fleet`;
        const res = await db.query(
          `INSERT INTO tenants (name, type, region, nav_client_id) VALUES ($1, 'ambulance_operator', 'India', $2) RETURNING *`,
          [orgName, navClientId],
        );
        tenant = res.rows[0];
      } else {
        const existingTenant = await db.query(
          `SELECT * FROM tenants WHERE status = 'active' ORDER BY (nav_client_id IS NOT NULL) DESC, created_at ASC LIMIT 1`,
        );
        if (existingTenant.rows[0]) {
          tenant = existingTenant.rows[0];
          if (!tenant.nav_client_id) {
            await db.query('UPDATE tenants SET nav_client_id = $2 WHERE id = $1', [tenant.id, navClientId]);
          }
        } else {
          const res = await db.query(
            `INSERT INTO tenants (name, type, region, nav_client_id) VALUES ('MediRoute Public Fleet', 'ambulance_operator', 'India', $1) RETURNING *`,
            [navClientId],
          );
          tenant = res.rows[0];
        }
      }

      let user = await users.createUser(
        {
          tenantId: tenant.id,
          email: input.email,
          fullName: input.fullName,
          passwordHash,
          role: input.role,
          status: 'active',
        },
        db,
      );

      if (input.role === 'DRIVER' && input.vehicleCallSign?.trim()) {
        const callSign = input.vehicleCallSign.trim().toUpperCase();
        const vehicleType = (input.vehicleType || 'ambulance').trim();
        const ambRes = await db.query(
          `INSERT INTO ambulances (tenant_id, call_sign, display_name, vehicle_type, status, assigned_driver_id)
           VALUES ($1, $2, $2, $4, 'available', $3)
           ON CONFLICT (tenant_id, call_sign) DO UPDATE SET assigned_driver_id = EXCLUDED.assigned_driver_id
           RETURNING id`,
          [tenant.id, callSign, user.id, vehicleType],
        );
        user = await users.updateUser(tenant.id, user.id, { ambulanceId: ambRes.rows[0].id }, db);
        let navDriver = await vehiclesRepo.findDriverByEmail(input.email, db);
        if (!navDriver) {
          navDriver = await vehiclesRepo.createDriver(
            {
              name: input.fullName,
              phone: input.email,
              email: input.email,
              passwordHash,
            },
            db,
          );
        }
        await vehiclesRepo.createVehicle(
          { driverId: navDriver.id, callSign, vehicleType },
          db,
        );
      }

      await record(
        actorOf(user, requestId),
        'user.registered',
        { targetType: 'user', targetId: user.id, details: { role: user.role } },
        db,
      );
      return startSession(user, db);
    });
  } catch (error) {
    if (error.code === '23505') throw conflict('An account with this email already exists.');
    throw error;
  }
}

function roleMatches(actualRole, requestedRole) {
  if (!requestedRole) return true;
  if (requestedRole === 'DRIVER') return actualRole === 'DRIVER' || actualRole === 'ambulance_operator';
  if (requestedRole === 'SUPER_ADMIN') {
    return actualRole === 'SUPER_ADMIN' || actualRole === 'ORGANIZATION_ADMIN' || actualRole === 'tenant_admin';
  }
  return actualRole === requestedRole;
}

const badCredentials = () => unauthenticated('Invalid email or password.');
const lockedOut = () => new AppError('RATE_LIMITED', 'Too many failed sign-in attempts. Try again later.');

export async function login({ email, password, role }, { requestId, ip }) {
  if ((await loginFailures.getLoginFailures(email)) >= LOGIN_MAX_FAILURES) throw lockedOut();
  // Reserve the attempt before comparing, so parallel guesses cannot exceed the threshold.
  const attempts = await loginFailures.recordLoginFailure(email);
  if (attempts > LOGIN_MAX_FAILURES) throw lockedOut();

  const user = await users.findUserByEmailForLogin(email);
  if (!user) {
    logger.warn('failed login for unknown account', { requestId, ip });
    throw unauthenticated('Account not registered. Please register first.');
  }
  const matches = await verifyPassword(password, user.passwordHash);
  if (!matches || user.status !== 'active' || user.tenantStatus !== 'active') {
    await record(actorOf(user, requestId), 'auth.login_failed', {
      targetType: 'user',
      targetId: user.id,
      details: { attempts, locked: attempts >= LOGIN_MAX_FAILURES, ip },
    });
    throw badCredentials();
  }
  if (!roleMatches(user.role, role)) {
    await record(actorOf(user, requestId), 'auth.login_role_mismatch', {
      targetType: 'user',
      targetId: user.id,
      details: { actualRole: user.role, requestedRole: role, ip },
    });
    throw forbidden(`Role mismatch: your account is registered as ${user.role}, not ${role}.`);
  }
  await loginFailures.clearLoginFailures(email);
  return withTransaction(async (db) => {
    await record(actorOf(user, requestId), 'auth.login', { targetType: 'user', targetId: user.id }, db);
    return startSession(user, db);
  });
}

/** Rotates the refresh token. Presenting a used token revokes the whole session. */
export async function refresh(token, requestId) {
  if (!token) throw unauthenticated('No refresh token.');
  const result = await withTransaction(async (db) => {
    const found = await sessions.findRefreshTokenByHash(hashToken(token), { lock: 'update' }, db);
    if (!found || found.revokedAt) return null;
    const user = await users.findUserById(found.tenantId, found.userId, undefined, db);
    if (Date.now() - found.sessionCreatedAt.getTime() >= env.SESSION_MAX_HOURS * 60 * 60 * 1000) {
      await sessions.revokeSession(found.tenantId, found.sessionId, 'max_lifetime', db);
      await record(
        actorOf(user, requestId),
        'auth.session_expired',
        { targetType: 'session', targetId: found.sessionId },
        db,
      );
      return null;
    }
    if (found.usedAt) {
      // Returned (not thrown) so that the revocation commits.
      await sessions.revokeSession(found.tenantId, found.sessionId, 'refresh_token_reuse', db);
      await record(
        actorOf(user, requestId),
        'auth.refresh_reuse_detected',
        { targetType: 'session', targetId: found.sessionId },
        db,
      );
      return null;
    }
    if (found.expiresAt <= new Date() || user?.status !== 'active' || user.tenantStatus !== 'active') {
      return null;
    }
    if (!(await sessions.markRefreshTokenUsed(found.sessionId, found.id, db))) return null;
    return buildSession(user, found.sessionId, await addRefreshToken(found.sessionId, db), db);
  });
  if (!result) throw unauthenticated('The session is no longer valid. Sign in again.');
  return result;
}

function claimsOrNull(token) {
  try {
    return verifyAccessToken(token);
  } catch {
    return null;
  }
}

/** Revokes the session named by the refresh cookie, or else by a verified access token. */
export async function logout({ refreshToken, accessToken }, requestId) {
  const accessClaims = accessToken ? claimsOrNull(accessToken) : null;
  await withTransaction(async (db) => {
    const found = refreshToken
      ? await sessions.findRefreshTokenByHash(hashToken(refreshToken), undefined, db)
      : null;
    const target = found ?? accessClaims;
    if (!target) return;
    const user = await users.findUserById(target.tenantId, target.userId, undefined, db);
    if (user && (await sessions.revokeSession(target.tenantId, target.sessionId, 'logout', db))) {
      await record(
        actorOf(user, requestId),
        'auth.logout',
        { targetType: 'session', targetId: target.sessionId },
        db,
      );
    }
  });
}

export async function acceptInvite({ token, password }, requestId) {
  const passwordHash = await hashPassword(password);
  return withTransaction(async (db) => {
    const invited = await users.findUserByInviteTokenHash(hashToken(token), { lock: 'update' }, db);
    if (!invited || invited.status !== 'invited' || !(invited.inviteExpiresAt > new Date())) {
      throw invalid('This invitation is invalid or has expired.');
    }
    const user = await users.activateInvitedUser(invited.tenantId, invited.id, passwordHash, db);
    await record(
      actorOf(user, requestId),
      'auth.invite_accepted',
      { targetType: 'user', targetId: user.id },
      db,
    );
    return startSession(user, db);
  });
}

/** Loads the principal of a verified access token. */
export async function resolveSession({ userId, tenantId, sessionId }) {
  const [session, user] = await Promise.all([
    sessions.findSessionById(tenantId, sessionId),
    users.findUserById(tenantId, userId),
  ]);
  if (!session || session.revokedAt || session.userId !== userId || user?.status !== 'active') {
    throw unauthenticated('The session is no longer valid.');
  }
  return {
    userId,
    tenantId,
    sessionId,
    role: user.role,
    facilityId: user.facilityId,
    ambulanceId: user.ambulanceId,
    tenantStatus: user.tenantStatus,
    permissions: await reference.listPermissionsForRole(user.role),
  };
}

export async function getMe(ctx) {
  const user = await users.findUserById(ctx.tenantId, ctx.userId);
  const presented = await presentUser(user);
  let ambulance = null;
  if (user.ambulanceId) {
    const res = await pool.query(
      `SELECT id, call_sign AS "callSign", display_name AS "displayName", vehicle_type AS "vehicleType", status,
              fuel_consumption_l_per_100km AS "fuelConsumptionLPer100km", network_status AS "networkStatus", last_seen_at AS "lastSeenAt"
       FROM ambulances WHERE tenant_id = $1 AND id = $2`,
      [ctx.tenantId, user.ambulanceId],
    );
    ambulance = res.rows[0] ?? null;
  }
  return { ...presented, ambulance };
}

/**
 * Temporary development-only role/account listing for testing RBAC without hardcoded production bypasses.
 */
export async function listDevAccounts() {
  if (!env.DEV_AUTH_ENABLED) throw forbidden('Development role selector is disabled in production.');
  const { rows } = await pool.query(
    `SELECT u.id, u.email, u.full_name, u.role, u.tenant_id, t.name AS tenant_name, t.region,
            u.ambulance_id, a.display_name AS ambulance_display_name, a.call_sign AS ambulance_call_sign,
            a.fuel_consumption_l_per_100km
     FROM users u
     JOIN tenants t ON t.id = u.tenant_id
     LEFT JOIN ambulances a ON a.tenant_id = u.tenant_id AND a.id = u.ambulance_id
     WHERE u.status = 'active' AND t.status = 'active'
     ORDER BY t.name, CASE u.role WHEN 'ORGANIZATION_ADMIN' THEN 1 WHEN 'DRIVER' THEN 2 ELSE 3 END, a.call_sign NULLS LAST, u.full_name`,
  );
  return rows;
}

/**
 * Temporary development-only login by userId; issues a real JWT session so all RBAC checks run normally.
 */
export async function devLogin(userId, requestId) {
  if (!env.DEV_AUTH_ENABLED) throw forbidden('Development role selector is disabled in production.');
  const { rows } = await pool.query(
    `SELECT u.*, t.name AS tenant_name, t.status AS tenant_status
     FROM users u
     JOIN tenants t ON t.id = u.tenant_id
     WHERE u.id = $1 AND u.status = 'active' AND t.status = 'active'`,
    [userId],
  );
  const user = rows[0];
  if (!user) throw notFound('User');
  return withTransaction(async (db) => {
    await record(actorOf(user, requestId), 'auth.dev_login', { targetType: 'user', targetId: user.id }, db);
    return startSession(user, db);
  });
}
