// Transactional outbox. Claiming is system-wide (background dispatcher); rows carry their tenantId.
import { pool } from '../../config/database/postgres.js';
import { many, one } from './sql.js';

export async function createOutboxEvent({ tenantId, eventType, payload }, db = pool) {
  return one(
    await db.query(
      'INSERT INTO outbox_events (tenant_id, event_type, payload) VALUES ($1, $2, $3) RETURNING *',
      [tenantId, eventType, JSON.stringify(payload)],
    ),
  );
}

/**
 * Leases due events: counts an attempt and hides them for `leaseSeconds`, so concurrent dispatchers
 * never get the same row and a crashed one is retried. No transaction needs to stay open.
 */
export async function claimDueOutboxEvents({ limit = 20, leaseSeconds = 30 } = {}, db = pool) {
  return many(
    await db.query(
      `UPDATE outbox_events SET attempts = attempts + 1,
              next_attempt_at = now() + make_interval(secs => $2), updated_at = now()
        WHERE id IN (
          SELECT id FROM outbox_events WHERE status = 'pending' AND next_attempt_at <= now()
           ORDER BY next_attempt_at LIMIT $1 FOR UPDATE SKIP LOCKED)
        RETURNING *`,
      [limit, leaseSeconds],
    ),
  );
}

export async function markOutboxEventDone(tenantId, eventId, db = pool) {
  await db.query(
    `UPDATE outbox_events SET status = 'done', last_error = NULL, updated_at = now()
      WHERE tenant_id = $1 AND id = $2`,
    [tenantId, eventId],
  );
}

/** Exponential backoff (2^attempts seconds, at most 1 hour); `dead` once `maxAttempts` is reached. */
export async function markOutboxEventFailed(
  tenantId,
  eventId,
  errorMessage,
  { maxAttempts = 8 } = {},
  db = pool,
) {
  return one(
    await db.query(
      `UPDATE outbox_events
          SET status = CASE WHEN attempts >= $4 THEN 'dead' ELSE 'pending' END,
              next_attempt_at = now() + make_interval(secs => LEAST(power(2, attempts), 3600)),
              last_error = left($3, 2000), updated_at = now()
        WHERE tenant_id = $1 AND id = $2 AND status = 'pending'
        RETURNING *`,
      [tenantId, eventId, String(errorMessage), maxAttempts],
    ),
  );
}

/** System-wide: gives events that have been dead for the cool-off a fresh set of attempts. */
export async function requeueDeadOutboxEvents({ cooldownSeconds }, db = pool) {
  return many(
    await db.query(
      `UPDATE outbox_events SET status = 'pending', attempts = 0, next_attempt_at = now(), updated_at = now()
        WHERE status = 'dead' AND updated_at <= now() - make_interval(secs => $1)
        RETURNING id, tenant_id`,
      [cooldownSeconds],
    ),
  );
}
