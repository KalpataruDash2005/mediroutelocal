import { randomUUID } from 'node:crypto';
import { pool } from '../../config/database/postgres.js';

export async function getOverviewMetrics() {
  const [scenarios, groups, execs, findings, secChecks, perfRuns, recentActivity] = await Promise.all([
    pool.query('SELECT COUNT(*)::int AS total FROM test_scenarios WHERE NOT archived'),
    pool.query('SELECT COUNT(*)::int AS total FROM test_groups WHERE NOT archived'),
    pool.query(`
      SELECT
        COUNT(*)::int AS total,
        COUNT(*) FILTER (WHERE result = 'PASS')::int AS passed,
        COUNT(*) FILTER (WHERE result = 'FAIL')::int AS failed,
        COUNT(*) FILTER (WHERE result = 'PARTIAL')::int AS partial,
        COUNT(*) FILTER (WHERE status = 'RUNNING')::int AS running,
        COUNT(*) FILTER (WHERE result = 'BLOCKED' OR status = 'BLOCKED')::int AS blocked,
        AVG((metrics->>'routingResponseMs')::double precision) FILTER (WHERE metrics ? 'routingResponseMs') AS avg_routing_ms,
        AVG((metrics->>'reroutingResponseMs')::double precision) FILTER (WHERE metrics ? 'reroutingResponseMs') AS avg_rerouting_ms
      FROM test_executions
    `),
    pool.query(`
      SELECT
        COUNT(*) FILTER (WHERE status NOT IN ('Closed', 'Wont Fix'))::int AS open_findings,
        COUNT(*) FILTER (WHERE severity = 'critical' AND status NOT IN ('Closed', 'Wont Fix'))::int AS critical_findings,
        COUNT(*) FILTER (WHERE category = 'security' AND status NOT IN ('Closed', 'Wont Fix'))::int AS security_findings,
        COUNT(*) FILTER (WHERE status IN ('Fixed', 'Ready for Retest'))::int AS pending_retests
      FROM test_findings
    `),
    pool.query(`
      SELECT
        COUNT(*)::int AS total,
        COUNT(*) FILTER (WHERE status = 'FAIL')::int AS failed
      FROM test_security_checks
    `),
    pool.query('SELECT COUNT(*)::int AS total FROM test_perf_runs'),
    pool.query(`
      SELECT e.id, e.status, e.result, e.environment, e.started_at, e.ended_at, e.created_at,
             s.name AS scenario_name, s.code AS scenario_code, g.name AS group_name
      FROM test_executions e
      LEFT JOIN test_scenarios s ON s.id = e.scenario_id
      LEFT JOIN test_groups g ON g.id = e.group_id
      ORDER BY e.created_at DESC
      LIMIT 12
    `),
  ]);

  const e = execs.rows[0] ?? {};
  const f = findings.rows[0] ?? {};
  const sc = secChecks.rows[0] ?? {};

  return {
    environment: 'simulation',
    totalScenarios: scenarios.rows[0]?.total ?? 0,
    totalGroups: groups.rows[0]?.total ?? 0,
    totalExecutions: e.total ?? 0,
    passedExecutions: e.passed ?? 0,
    failedExecutions: e.failed ?? 0,
    partialExecutions: e.partial ?? 0,
    runningExecutions: e.running ?? 0,
    blockedExecutions: e.blocked ?? 0,
    openFindings: f.open_findings ?? 0,
    criticalFindings: f.critical_findings ?? 0,
    securityFindings: f.security_findings ?? 0,
    pendingRetests: f.pending_retests ?? 0,
    securityChecksTotal: sc.total ?? 0,
    securityChecksFailed: sc.failed ?? 0,
    perfRunsTotal: perfRuns.rows[0]?.total ?? 0,
    avgRoutingResponseMs: e.avg_routing_ms !== null && e.avg_routing_ms !== undefined ? Math.round(e.avg_routing_ms * 10) / 10 : null,
    avgReroutingResponseMs: e.avg_rerouting_ms !== null && e.avg_rerouting_ms !== undefined ? Math.round(e.avg_rerouting_ms * 10) / 10 : null,
    recentActivity: recentActivity.rows,
  };
}

export async function getProductionMonitoringSummary() {
  const [trips, vehicles, reports] = await Promise.all([
    pool.query(`
      SELECT
        COUNT(*) FILTER (WHERE status = 'active')::int AS active_trips,
        COUNT(*) FILTER (WHERE status = 'ended')::int AS ended_trips,
        MAX(updated_at) AS latest_trip_update
      FROM nav_trips
      WHERE client_id IN (SELECT id FROM nav_clients WHERE NOT simulated)
    `).catch(() => ({ rows: [{ active_trips: 0, ended_trips: 0, latest_trip_update: null }] })),
    pool.query(`
      SELECT
        COUNT(*) FILTER (WHERE duty_enabled)::int AS on_duty_vehicles,
        COUNT(*) FILTER (WHERE last_location_at > now() - interval '60 seconds')::int AS fresh_gps_vehicles,
        MAX(last_location_at) AS latest_gps_at
      FROM nav_vehicles
    `).catch(() => ({ rows: [{ on_duty_vehicles: 0, fresh_gps_vehicles: 0, latest_gps_at: null }] })),
    pool.query(`
      SELECT COUNT(*) FILTER (WHERE expires_at > now())::int AS active_reports
      FROM road_reports
      WHERE client_id IN (SELECT id FROM nav_clients WHERE NOT simulated)
    `).catch(() => ({ rows: [{ active_reports: 0 }] })),
  ]);

  return {
    environment: 'production',
    activeTrips: trips.rows[0]?.active_trips ?? 0,
    endedTrips: trips.rows[0]?.ended_trips ?? 0,
    latestTripUpdate: trips.rows[0]?.latest_trip_update ?? null,
    onDutyVehicles: vehicles.rows[0]?.on_duty_vehicles ?? 0,
    freshGpsVehicles: vehicles.rows[0]?.fresh_gps_vehicles ?? 0,
    latestGpsAt: vehicles.rows[0]?.latest_gps_at ?? null,
    activeRoadReports: reports.rows[0]?.active_reports ?? 0,
  };
}

// --- Scenarios ---
export async function listScenarios({ category, archived = false } = {}) {
  const params = [Boolean(archived)];
  let where = 'WHERE archived = $1';
  if (category) {
    params.push(category);
    where += ` AND category = $${params.length}`;
  }
  const { rows } = await pool.query(
    `SELECT * FROM test_scenarios ${where} ORDER BY created_at DESC LIMIT 200`,
    params,
  );
  return rows;
}

export async function getScenario(id) {
  const { rows } = await pool.query('SELECT * FROM test_scenarios WHERE id = $1', [id]);
  return rows[0] ?? null;
}

export async function createScenario(data, userId) {
  const code = data.code || `SCN-${Date.now().toString(36).toUpperCase()}-${randomUUID().slice(0, 4).toUpperCase()}`;
  const { rows } = await pool.query(
    `INSERT INTO test_scenarios (
       code, name, description, category, severity, environment,
       origin, destination, vehicle_config, route_config, hurdles,
       trigger_conditions, duration_sec, expected_outcomes, acceptance_criteria,
       tags, created_by
     ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17)
     RETURNING *`,
    [
      code,
      data.name,
      data.description ?? '',
      data.category,
      data.severity ?? 'medium',
      data.environment ?? 'simulation',
      JSON.stringify(data.origin),
      JSON.stringify(data.destination),
      JSON.stringify(data.vehicleConfig ?? { vehicleType: 'ALS Ambulance', fuelConsumptionLPer100Km: 14.5, speedKph: 45 }),
      JSON.stringify(data.routeConfig ?? { useAlternatives: true, avoidSimulationHurdles: true }),
      JSON.stringify(data.hurdles ?? []),
      JSON.stringify(data.triggerConditions ?? {}),
      data.durationSec ?? 120,
      JSON.stringify(data.expectedOutcomes ?? {}),
      JSON.stringify(data.acceptanceCriteria ?? []),
      data.tags ?? [],
      userId,
    ],
  );
  return rows[0];
}

export async function updateScenario(id, data) {
  const existing = await getScenario(id);
  if (!existing) return null;
  const { rows } = await pool.query(
    `UPDATE test_scenarios SET
       name = $2,
       description = $3,
       category = $4,
       severity = $5,
       origin = $6,
       destination = $7,
       vehicle_config = $8,
       route_config = $9,
       hurdles = $10,
       trigger_conditions = $11,
       duration_sec = $12,
       expected_outcomes = $13,
       acceptance_criteria = $14,
       tags = $15,
       archived = $16,
       updated_at = now()
     WHERE id = $1
     RETURNING *`,
    [
      id,
      data.name ?? existing.name,
      data.description ?? existing.description,
      data.category ?? existing.category,
      data.severity ?? existing.severity,
      JSON.stringify(data.origin ?? existing.origin),
      JSON.stringify(data.destination ?? existing.destination),
      JSON.stringify(data.vehicleConfig ?? existing.vehicle_config),
      JSON.stringify(data.routeConfig ?? existing.route_config),
      JSON.stringify(data.hurdles ?? existing.hurdles),
      JSON.stringify(data.triggerConditions ?? existing.trigger_conditions),
      data.durationSec ?? existing.duration_sec,
      JSON.stringify(data.expectedOutcomes ?? existing.expected_outcomes),
      JSON.stringify(data.acceptanceCriteria ?? existing.acceptance_criteria),
      data.tags ?? existing.tags,
      data.archived ?? existing.archived,
    ],
  );
  return rows[0];
}

export async function duplicateScenario(id, userId) {
  const existing = await getScenario(id);
  if (!existing) return null;
  return createScenario(
    {
      name: `${existing.name} (Copy)`,
      description: existing.description,
      category: existing.category,
      severity: existing.severity,
      environment: existing.environment,
      origin: existing.origin,
      destination: existing.destination,
      vehicleConfig: existing.vehicle_config,
      routeConfig: existing.route_config,
      hurdles: existing.hurdles,
      triggerConditions: existing.trigger_conditions,
      durationSec: existing.duration_sec,
      expectedOutcomes: existing.expected_outcomes,
      acceptanceCriteria: existing.acceptance_criteria,
      tags: existing.tags,
    },
    userId,
  );
}

// --- Test Groups ---
export async function listGroups({ archived = false } = {}) {
  const { rows } = await pool.query(
    `SELECT g.*,
       COALESCE(
         json_agg(
           json_build_object('id', s.id, 'code', s.code, 'name', s.name, 'category', s.category, 'severity', s.severity, 'sort_order', gs.sort_order)
           ORDER BY gs.sort_order ASC
         ) FILTER (WHERE s.id IS NOT NULL),
         '[]'::json
       ) AS scenarios
     FROM test_groups g
     LEFT JOIN test_group_scenarios gs ON gs.group_id = g.id
     LEFT JOIN test_scenarios s ON s.id = gs.scenario_id AND NOT s.archived
     WHERE g.archived = $1
     GROUP BY g.id
     ORDER BY g.created_at DESC`,
    [Boolean(archived)],
  );
  return rows;
}

export async function getGroup(id) {
  const { rows } = await pool.query(
    `SELECT g.*,
       COALESCE(
         json_agg(
           json_build_object('id', s.id, 'code', s.code, 'name', s.name, 'category', s.category, 'severity', s.severity, 'sort_order', gs.sort_order)
           ORDER BY gs.sort_order ASC
         ) FILTER (WHERE s.id IS NOT NULL),
         '[]'::json
       ) AS scenarios
     FROM test_groups g
     LEFT JOIN test_group_scenarios gs ON gs.group_id = g.id
     LEFT JOIN test_scenarios s ON s.id = gs.scenario_id AND NOT s.archived
     WHERE g.id = $1
     GROUP BY g.id`,
    [id],
  );
  return rows[0] ?? null;
}

export async function createGroup(data, userId) {
  const { rows } = await pool.query(
    `INSERT INTO test_groups (name, description, execution_mode, max_concurrency, created_by)
     VALUES ($1, $2, $3, $4, $5) RETURNING *`,
    [data.name, data.description ?? '', data.executionMode ?? 'sequential', data.maxConcurrency ?? 2, userId],
  );
  const group = rows[0];
  if (Array.isArray(data.scenarioIds) && data.scenarioIds.length > 0) {
    await setGroupScenarios(group.id, data.scenarioIds);
  }
  return getGroup(group.id);
}

export async function updateGroup(id, data) {
  const existing = await getGroup(id);
  if (!existing) return null;
  await pool.query(
    `UPDATE test_groups SET
       name = $2,
       description = $3,
       execution_mode = $4,
       max_concurrency = $5,
       archived = $6,
       updated_at = now()
     WHERE id = $1`,
    [
      id,
      data.name ?? existing.name,
      data.description ?? existing.description,
      data.executionMode ?? existing.execution_mode,
      data.maxConcurrency ?? existing.max_concurrency,
      data.archived ?? existing.archived,
    ],
  );
  if (Array.isArray(data.scenarioIds)) {
    await setGroupScenarios(id, data.scenarioIds);
  }
  return getGroup(id);
}

export async function setGroupScenarios(groupId, scenarioIds) {
  await pool.query('DELETE FROM test_group_scenarios WHERE group_id = $1', [groupId]);
  for (let i = 0; i < scenarioIds.length; i += 1) {
    await pool.query(
      `INSERT INTO test_group_scenarios (group_id, scenario_id, sort_order)
       VALUES ($1, $2, $3) ON CONFLICT DO NOTHING`,
      [groupId, scenarioIds[i], i],
    );
  }
}

// --- Simulations ---
export async function createSimulation(data, userId) {
  const { rows } = await pool.query(
    `INSERT INTO test_simulations (
       scenario_id, environment, status, origin, destination, vehicle_config,
       current_position, current_speed_kph, playback_speed, current_step_index,
       gps_points, gps_history, active_hurdles, initial_route, current_route,
       alternative_routes, gps_signal_status, last_gps_at, created_by
     ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19)
     RETURNING *`,
    [
      data.scenarioId ?? null,
      data.environment ?? 'simulation',
      data.status ?? 'IDLE',
      JSON.stringify(data.origin),
      JSON.stringify(data.destination),
      JSON.stringify(data.vehicleConfig ?? {}),
      JSON.stringify(data.currentPosition ?? data.origin),
      data.currentSpeedKph ?? 0,
      data.playbackSpeed ?? 1,
      data.currentStepIndex ?? 0,
      JSON.stringify(data.gpsPoints ?? []),
      JSON.stringify(data.gpsHistory ?? []),
      JSON.stringify(data.activeHurdles ?? []),
      data.initialRoute ? JSON.stringify(data.initialRoute) : null,
      data.currentRoute ? JSON.stringify(data.currentRoute) : null,
      JSON.stringify(data.alternativeRoutes ?? []),
      data.gpsSignalStatus ?? 'ok',
      data.lastGpsAt ?? null,
      userId,
    ],
  );
  return rows[0];
}

export async function getSimulation(id) {
  const { rows } = await pool.query('SELECT * FROM test_simulations WHERE id = $1', [id]);
  return rows[0] ?? null;
}

export async function listSimulations() {
  const { rows } = await pool.query('SELECT * FROM test_simulations ORDER BY updated_at DESC LIMIT 30');
  return rows;
}

export async function updateSimulation(id, fields) {
  const existing = await getSimulation(id);
  if (!existing) return null;
  const { rows } = await pool.query(
    `UPDATE test_simulations SET
       status = $2,
       current_position = $3,
       current_speed_kph = $4,
       playback_speed = $5,
       current_step_index = $6,
       gps_points = $7,
       gps_history = $8,
       active_hurdles = $9,
       initial_route = $10,
       current_route = $11,
       alternative_routes = $12,
       reroute_count = $13,
       deviation_count = $14,
       consecutive_off_route = $15,
       off_route = $16,
       gps_signal_status = $17,
       last_gps_at = $18,
       updated_at = now()
     WHERE id = $1
     RETURNING *`,
    [
      id,
      fields.status ?? existing.status,
      JSON.stringify(fields.current_position ?? existing.current_position),
      fields.current_speed_kph ?? existing.current_speed_kph,
      fields.playback_speed ?? existing.playback_speed,
      fields.current_step_index ?? existing.current_step_index,
      JSON.stringify(fields.gps_points ?? existing.gps_points),
      JSON.stringify(fields.gps_history ?? existing.gps_history),
      JSON.stringify(fields.active_hurdles ?? existing.active_hurdles),
      fields.initial_route !== undefined ? (fields.initial_route ? JSON.stringify(fields.initial_route) : null) : (existing.initial_route ? JSON.stringify(existing.initial_route) : null),
      fields.current_route !== undefined ? (fields.current_route ? JSON.stringify(fields.current_route) : null) : (existing.current_route ? JSON.stringify(existing.current_route) : null),
      JSON.stringify(fields.alternative_routes ?? existing.alternative_routes),
      fields.reroute_count ?? existing.reroute_count,
      fields.deviation_count ?? existing.deviation_count,
      fields.consecutive_off_route ?? existing.consecutive_off_route,
      fields.off_route ?? existing.off_route,
      fields.gps_signal_status ?? existing.gps_signal_status,
      fields.last_gps_at !== undefined ? fields.last_gps_at : existing.last_gps_at,
    ],
  );
  return rows[0];
}

// --- Executions & Events ---
export async function createExecution(data, userId) {
  const { rows } = await pool.query(
    `INSERT INTO test_executions (
       scenario_id, group_id, simulation_id, environment, status, result,
       initiated_by, config, expected_output, started_at
     ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)
     RETURNING *`,
    [
      data.scenarioId ?? null,
      data.groupId ?? null,
      data.simulationId ?? null,
      data.environment ?? 'simulation',
      data.status ?? 'READY',
      data.result ?? 'NOT_RUN',
      userId,
      JSON.stringify(data.config ?? {}),
      JSON.stringify(data.expectedOutput ?? {}),
      data.startedAt ?? null,
    ],
  );
  return rows[0];
}

export async function updateExecution(id, fields) {
  const existing = await getExecution(id);
  if (!existing) return null;
  const { rows } = await pool.query(
    `UPDATE test_executions SET
       status = $2,
       result = $3,
       simulation_id = $4,
       input_events = $5,
       actual_output = $6,
       assertions = $7,
       routing_comparison = $8,
       fuel_comparison = $9,
       metrics = $10,
       failure_reason = $11,
       started_at = $12,
       ended_at = $13,
       updated_at = now()
     WHERE id = $1
     RETURNING *`,
    [
      id,
      fields.status ?? existing.status,
      fields.result ?? existing.result,
      fields.simulation_id ?? existing.simulation_id,
      JSON.stringify(fields.input_events ?? existing.input_events),
      JSON.stringify(fields.actual_output ?? existing.actual_output),
      JSON.stringify(fields.assertions ?? existing.assertions),
      fields.routing_comparison !== undefined ? JSON.stringify(fields.routing_comparison) : (existing.routing_comparison ? JSON.stringify(existing.routing_comparison) : null),
      fields.fuel_comparison !== undefined ? JSON.stringify(fields.fuel_comparison) : (existing.fuel_comparison ? JSON.stringify(existing.fuel_comparison) : null),
      JSON.stringify(fields.metrics ?? existing.metrics),
      fields.failure_reason !== undefined ? fields.failure_reason : existing.failure_reason,
      fields.started_at !== undefined ? fields.started_at : existing.started_at,
      fields.ended_at !== undefined ? fields.ended_at : existing.ended_at,
    ],
  );
  return rows[0];
}

export async function getExecution(id) {
  const { rows } = await pool.query(
    `SELECT e.*, s.name AS scenario_name, s.code AS scenario_code, s.category AS scenario_category,
            s.severity AS scenario_severity, g.name AS group_name, u.full_name AS initiated_by_name
     FROM test_executions e
     LEFT JOIN test_scenarios s ON s.id = e.scenario_id
     LEFT JOIN test_groups g ON g.id = e.group_id
     LEFT JOIN users u ON u.id = e.initiated_by
     WHERE e.id = $1`,
    [id],
  );
  return rows[0] ?? null;
}

export async function listExecutions({ result, category, environment, scenarioId, groupId, limit = 50 } = {}) {
  const params = [];
  const clauses = [];
  if (result) {
    params.push(result);
    clauses.push(`e.result = $${params.length}`);
  }
  if (environment) {
    params.push(environment);
    clauses.push(`e.environment = $${params.length}`);
  }
  if (scenarioId) {
    params.push(scenarioId);
    clauses.push(`e.scenario_id = $${params.length}`);
  }
  if (groupId) {
    params.push(groupId);
    clauses.push(`e.group_id = $${params.length}`);
  }
  if (category) {
    params.push(category);
    clauses.push(`s.category = $${params.length}`);
  }
  const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
  params.push(Math.min(200, Math.max(1, Number(limit) || 50)));

  const { rows } = await pool.query(
    `SELECT e.*, s.name AS scenario_name, s.code AS scenario_code, s.category AS scenario_category,
            s.severity AS scenario_severity, g.name AS group_name, u.full_name AS initiated_by_name,
            (SELECT COUNT(*)::int FROM test_findings tf WHERE tf.execution_id = e.id) AS findings_count
     FROM test_executions e
     LEFT JOIN test_scenarios s ON s.id = e.scenario_id
     LEFT JOIN test_groups g ON g.id = e.group_id
     LEFT JOIN users u ON u.id = e.initiated_by
     ${where}
     ORDER BY e.created_at DESC
     LIMIT $${params.length}`,
    params,
  );
  return rows;
}

export async function appendExecutionEvent(executionId, { seq = 0, eventType, level = 'info', message, payload = {} }) {
  const { rows } = await pool.query(
    `INSERT INTO test_execution_events (execution_id, seq, event_type, level, message, payload)
     VALUES ($1, $2, $3, $4, $5, $6) RETURNING *`,
    [executionId, seq, eventType, level, message, JSON.stringify(payload)],
  );
  return rows[0];
}

export async function listExecutionEvents(executionId) {
  const { rows } = await pool.query(
    'SELECT * FROM test_execution_events WHERE execution_id = $1 ORDER BY seq ASC, id ASC',
    [executionId],
  );
  return rows;
}

export async function recoverStaleExecutions(staleMinutes = 15) {
  const { rowCount } = await pool.query(
    `UPDATE test_executions
     SET status = 'FAILED',
         result = 'BLOCKED',
         failure_reason = 'Recovered stale execution that exceeded timeout window.',
         ended_at = now(),
         updated_at = now()
     WHERE status IN ('RUNNING', 'QUEUED')
       AND updated_at < now() - ($1::int || ' minutes')::interval`,
    [staleMinutes],
  );
  return rowCount;
}

// --- Findings ---
export async function listFindings({ status, severity, category } = {}) {
  const params = [];
  const clauses = [];
  if (status) {
    params.push(status);
    clauses.push(`f.status = $${params.length}`);
  }
  if (severity) {
    params.push(severity);
    clauses.push(`f.severity = $${params.length}`);
  }
  if (category) {
    params.push(category);
    clauses.push(`f.category = $${params.length}`);
  }
  const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
  const { rows } = await pool.query(
    `SELECT f.*, s.name AS scenario_name, u.full_name AS created_by_name
     FROM test_findings f
     LEFT JOIN test_scenarios s ON s.id = f.scenario_id
     LEFT JOIN users u ON u.id = f.created_by
     ${where}
     ORDER BY f.created_at DESC LIMIT 200`,
    params,
  );
  return rows;
}

export async function getFinding(id) {
  const { rows } = await pool.query('SELECT * FROM test_findings WHERE id = $1', [id]);
  return rows[0] ?? null;
}

export async function createFinding(data, userId) {
  const code = `FND-${Date.now().toString(36).toUpperCase()}-${randomUUID().slice(0, 4).toUpperCase()}`;
  const { rows } = await pool.query(
    `INSERT INTO test_findings (
       code, title, description, category, severity, priority, status,
       scenario_id, execution_id, expected_behaviour, actual_behaviour,
       reproduction_steps, evidence, logs, root_cause, recommended_fix,
       wont_fix_reason, cvss_score, affected_component, regression_test_ref, created_by
     ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21)
     RETURNING *`,
    [
      code,
      data.title,
      data.description ?? '',
      data.category ?? 'functional',
      data.severity ?? 'medium',
      data.priority ?? 'P2',
      data.status ?? 'New',
      data.scenarioId ?? null,
      data.executionId ?? null,
      data.expectedBehaviour ?? '',
      data.actualBehaviour ?? '',
      data.reproductionSteps ?? '',
      JSON.stringify(data.evidence ?? {}),
      data.logs ?? '',
      data.rootCause ?? '',
      data.recommendedFix ?? '',
      data.wontFixReason ?? null,
      data.cvssScore ?? null,
      data.affectedComponent ?? '',
      data.regressionTestRef ?? '',
      userId,
    ],
  );
  return rows[0];
}

export async function updateFinding(id, data) {
  const existing = await getFinding(id);
  if (!existing) return null;
  const { rows } = await pool.query(
    `UPDATE test_findings SET
       title = $2,
       description = $3,
       category = $4,
       severity = $5,
       priority = $6,
       status = $7,
       expected_behaviour = $8,
       actual_behaviour = $9,
       reproduction_steps = $10,
       evidence = $11,
       logs = $12,
       root_cause = $13,
       recommended_fix = $14,
       wont_fix_reason = $15,
       dev_task = $16,
       cvss_score = $17,
       affected_component = $18,
       regression_test_ref = $19,
       retest_status = $20,
       updated_at = now()
     WHERE id = $1
     RETURNING *`,
    [
      id,
      data.title ?? existing.title,
      data.description ?? existing.description,
      data.category ?? existing.category,
      data.severity ?? existing.severity,
      data.priority ?? existing.priority,
      data.status ?? existing.status,
      data.expectedBehaviour ?? existing.expected_behaviour,
      data.actualBehaviour ?? existing.actual_behaviour,
      data.reproductionSteps ?? existing.reproduction_steps,
      JSON.stringify(data.evidence ?? existing.evidence),
      data.logs ?? existing.logs,
      data.rootCause ?? existing.root_cause,
      data.recommendedFix ?? existing.recommended_fix,
      data.wontFixReason !== undefined ? data.wontFixReason : existing.wont_fix_reason,
      data.devTask !== undefined ? JSON.stringify(data.devTask) : (existing.dev_task ? JSON.stringify(existing.dev_task) : null),
      data.cvssScore !== undefined ? data.cvssScore : existing.cvss_score,
      data.affectedComponent ?? existing.affected_component,
      data.regressionTestRef ?? existing.regression_test_ref,
      data.retestStatus ?? existing.retest_status,
    ],
  );
  return rows[0];
}

// --- Notes ---
export async function listNotes({ q, category, severity, scenarioId, executionId, findingId } = {}) {
  const params = [];
  const clauses = [];
  if (q) {
    params.push(`%${q}%`);
    clauses.push(`(title ILIKE $${params.length} OR content ILIKE $${params.length})`);
  }
  if (category) {
    params.push(category);
    clauses.push(`category = $${params.length}`);
  }
  if (severity) {
    params.push(severity);
    clauses.push(`severity = $${params.length}`);
  }
  if (scenarioId) {
    params.push(scenarioId);
    clauses.push(`scenario_id = $${params.length}`);
  }
  if (executionId) {
    params.push(executionId);
    clauses.push(`execution_id = $${params.length}`);
  }
  if (findingId) {
    params.push(findingId);
    clauses.push(`finding_id = $${params.length}`);
  }
  const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
  const { rows } = await pool.query(
    `SELECT * FROM test_notes ${where} ORDER BY updated_at DESC LIMIT 200`,
    params,
  );
  return rows;
}

export async function createNote(data, userId) {
  const { rows } = await pool.query(
    `INSERT INTO test_notes (title, content, category, severity, scenario_id, execution_id, finding_id, tags, created_by)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING *`,
    [
      data.title,
      data.content ?? '',
      data.category ?? 'observation',
      data.severity ?? 'info',
      data.scenarioId ?? null,
      data.executionId ?? null,
      data.findingId ?? null,
      data.tags ?? [],
      userId,
    ],
  );
  return rows[0];
}

export async function updateNote(id, data) {
  const { rows: found } = await pool.query('SELECT * FROM test_notes WHERE id = $1', [id]);
  const existing = found[0];
  if (!existing) return null;
  const { rows } = await pool.query(
    `UPDATE test_notes SET
       title = $2,
       content = $3,
       category = $4,
       severity = $5,
       finding_id = $6,
       tags = $7,
       updated_at = now()
     WHERE id = $1 RETURNING *`,
    [
      id,
      data.title ?? existing.title,
      data.content ?? existing.content,
      data.category ?? existing.category,
      data.severity ?? existing.severity,
      data.findingId !== undefined ? data.findingId : existing.finding_id,
      data.tags ?? existing.tags,
    ],
  );
  return rows[0];
}

// --- Security Checks & Performance Runs ---
export async function insertSecurityCheck(data, userId) {
  const { rows } = await pool.query(
    `INSERT INTO test_security_checks (check_name, category, status, severity, endpoint, details, evidence, executed_by)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING *`,
    [
      data.checkName,
      data.category,
      data.status,
      data.severity ?? 'medium',
      data.endpoint ?? '',
      data.details ?? '',
      JSON.stringify(data.evidence ?? {}),
      userId,
    ],
  );
  return rows[0];
}

export async function listSecurityChecks() {
  const { rows } = await pool.query('SELECT * FROM test_security_checks ORDER BY created_at DESC LIMIT 100');
  return rows;
}

export async function createPerfRun(data, userId) {
  const { rows } = await pool.query(
    `INSERT INTO test_perf_runs (name, status, config, created_by)
     VALUES ($1, $2, $3, $4) RETURNING *`,
    [data.name, data.status ?? 'RUNNING', JSON.stringify(data.config ?? {}), userId],
  );
  return rows[0];
}

export async function updatePerfRun(id, fields) {
  const { rows } = await pool.query(
    `UPDATE test_perf_runs SET
       status = COALESCE($2, status),
       summary = COALESCE($3, summary),
       samples_count = COALESCE($4, samples_count),
       ended_at = COALESCE($5, ended_at)
     WHERE id = $1 RETURNING *`,
    [
      id,
      fields.status ?? null,
      fields.summary ? JSON.stringify(fields.summary) : null,
      fields.samplesCount ?? null,
      fields.endedAt ?? null,
    ],
  );
  return rows[0] ?? null;
}

export async function listPerfRuns() {
  const { rows } = await pool.query('SELECT * FROM test_perf_runs ORDER BY created_at DESC LIMIT 50');
  return rows;
}
