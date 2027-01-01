import { pool } from '../../config/database/postgres.js';
import { one } from './sql.js';

/** `id` may be supplied so the outbox payload can reference it inside the same transaction. */
export async function createOptimizationRun(run, db = pool) {
  return one(
    await db.query(
      `INSERT INTO optimization_runs (id, tenant_id, incident_id, objective, status, provider, is_simulated,
                                      duration_ms, requested_by)
       VALUES (COALESCE($1, gen_random_uuid()), $2, $3, $4, $5, $6, $7, $8, $9) RETURNING *`,
      [
        run.id ?? null,
        run.tenantId,
        run.incidentId,
        run.objective,
        run.status,
        run.provider,
        run.isSimulated,
        run.durationMs,
        run.requestedBy,
      ],
    ),
  );
}

export async function findOptimizationRunById(tenantId, runId, db = pool) {
  return one(
    await db.query('SELECT * FROM optimization_runs WHERE tenant_id = $1 AND id = $2', [tenantId, runId]),
  );
}

export async function findLatestOptimizationRun(tenantId, incidentId, db = pool) {
  return one(
    await db.query(
      `SELECT * FROM optimization_runs WHERE tenant_id = $1 AND incident_id = $2
        ORDER BY created_at DESC LIMIT 1`,
      [tenantId, incidentId],
    ),
  );
}
