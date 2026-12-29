import { pool } from '../../config/database/postgres.js';
import { assignments, lockClause, many, one } from './sql.js';

// Never includes password_hash or invite_token_hash.
const PUBLIC = `u.id, u.tenant_id, u.email, u.full_name, u.role, u.facility_id, u.ambulance_id, u.status,
  u.invite_expires_at, u.created_at, u.updated_at, t.name AS tenant_name, t.status AS tenant_status`;
const FROM = 'FROM users u JOIN tenants t ON t.id = u.tenant_id';

/** Throws pg error 23505 (constraint users_email_key) when the email is taken in any tenant. */
export async function createUser(user, db = pool) {
  const result = await db.query(
    `INSERT INTO users (tenant_id, email, full_name, password_hash, role, facility_id, ambulance_id, status,
                        invite_token_hash, invite_expires_at)
     VALUES ($1, lower($2), $3, $4, $5, $6, $7, $8, $9, $10) RETURNING id`,
    [
      user.tenantId,
      user.email,
      user.fullName,
      user.passwordHash ?? null,
      user.role,
      user.facilityId ?? null,
      user.ambulanceId ?? null,
      user.status ?? 'invited',
      user.inviteTokenHash ?? null,
      user.inviteExpiresAt ?? null,
    ],
  );
  return findUserById(user.tenantId, result.rows[0].id, undefined, db);
}

export async function findUserById(tenantId, userId, { lock } = {}, db = pool) {
  return one(
    await db.query(`SELECT ${PUBLIC} ${FROM} WHERE u.tenant_id = $1 AND u.id = $2 ${lockClause(lock, 'u')}`, [
      tenantId,
      userId,
    ]),
  );
}

/** Login lookup: the only email query that is not tenant-scoped. Includes passwordHash. */
export async function findUserByEmailForLogin(email, db = pool) {
  return one(await db.query(`SELECT ${PUBLIC}, u.password_hash ${FROM} WHERE u.email = lower($1)`, [email]));
}

/** Accept-invite lookup by token hash (not tenant-scoped). The caller checks status and inviteExpiresAt. */
export async function findUserByInviteTokenHash(tokenHash, { lock } = {}, db = pool) {
  return one(
    await db.query(`SELECT ${PUBLIC} ${FROM} WHERE u.invite_token_hash = $1 ${lockClause(lock, 'u')}`, [
      tokenHash,
    ]),
  );
}

export async function listUsers(tenantId, db = pool) {
  return many(
    await db.query(`SELECT ${PUBLIC} ${FROM} WHERE u.tenant_id = $1 ORDER BY u.created_at, u.email`, [
      tenantId,
    ]),
  );
}

export async function updateUser(tenantId, userId, patch, db = pool) {
  const { sets, values } = assignments(
    patch,
    {
      fullName: 'full_name',
      role: 'role',
      status: 'status',
      facilityId: 'facility_id',
      ambulanceId: 'ambulance_id',
    },
    3,
  );
  if (sets.length) {
    const result = await db.query(
      `UPDATE users SET ${sets.join(', ')}, updated_at = now() WHERE tenant_id = $1 AND id = $2`,
      [tenantId, userId, ...values],
    );
    if (result.rowCount === 0) return null;
  }
  return findUserById(tenantId, userId, undefined, db);
}

/** The previous link stops working. */
export async function replaceInvite(tenantId, userId, tokenHash, expiresAt, db = pool) {
  await db.query(
    `UPDATE users SET invite_token_hash = $3, invite_expires_at = $4, updated_at = now()
      WHERE tenant_id = $1 AND id = $2 AND status = 'invited'`,
    [tenantId, userId, tokenHash, expiresAt],
  );
  return findUserById(tenantId, userId, undefined, db);
}

/** Sets the password, activates an invited user and consumes the invite. Null if not in `invited` state. */
export async function activateInvitedUser(tenantId, userId, passwordHash, db = pool) {
  const result = await db.query(
    `UPDATE users SET password_hash = $3, status = 'active', invite_token_hash = NULL,
                      invite_expires_at = NULL, updated_at = now()
      WHERE tenant_id = $1 AND id = $2 AND status = 'invited'`,
    [tenantId, userId, passwordHash],
  );
  return result.rowCount ? findUserById(tenantId, userId, undefined, db) : null;
}
