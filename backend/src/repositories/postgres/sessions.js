import { pool } from '../../config/database/postgres.js';
import { one } from './sql.js';

export async function createSession({ tenantId, userId }, db = pool) {
  return one(
    await db.query('INSERT INTO sessions (tenant_id, user_id) VALUES ($1, $2) RETURNING *', [
      tenantId,
      userId,
    ]),
  );
}

export async function findSessionById(tenantId, sessionId, db = pool) {
  return one(
    await db.query('SELECT * FROM sessions WHERE tenant_id = $1 AND id = $2', [tenantId, sessionId]),
  );
}

export async function revokeSession(tenantId, sessionId, reason, db = pool) {
  const result = await db.query(
    `UPDATE sessions SET revoked_at = now(), revoke_reason = $3
      WHERE tenant_id = $1 AND id = $2 AND revoked_at IS NULL`,
    [tenantId, sessionId, reason],
  );
  return result.rowCount > 0;
}

export async function revokeUserSessions(tenantId, userId, reason, db = pool) {
  const result = await db.query(
    `UPDATE sessions SET revoked_at = now(), revoke_reason = $3
      WHERE tenant_id = $1 AND user_id = $2 AND revoked_at IS NULL`,
    [tenantId, userId, reason],
  );
  return result.rowCount;
}

export async function createRefreshToken({ sessionId, tokenHash, expiresAt }, db = pool) {
  return one(
    await db.query(
      'INSERT INTO refresh_tokens (session_id, token_hash, expires_at) VALUES ($1, $2, $3) RETURNING *',
      [sessionId, tokenHash, expiresAt],
    ),
  );
}

/** Refresh lookup by token hash (not tenant-scoped). `{ lock: 'update' }` serialises concurrent rotation. */
export async function findRefreshTokenByHash(tokenHash, { lock } = {}, db = pool) {
  const suffix = lock === 'update' ? 'FOR UPDATE OF r, s' : '';
  return one(
    await db.query(
      `SELECT r.id, r.session_id, r.expires_at, r.used_at, s.user_id, s.tenant_id, s.revoked_at,
              s.created_at AS session_created_at
         FROM refresh_tokens r JOIN sessions s ON s.id = r.session_id
        WHERE r.token_hash = $1 ${suffix}`,
      [tokenHash],
    ),
  );
}

/** Returns false when the token was already used (reuse: the caller should revoke the session). */
export async function markRefreshTokenUsed(sessionId, tokenId, db = pool) {
  const result = await db.query(
    'UPDATE refresh_tokens SET used_at = now() WHERE id = $2 AND session_id = $1 AND used_at IS NULL',
    [sessionId, tokenId],
  );
  return result.rowCount > 0;
}
