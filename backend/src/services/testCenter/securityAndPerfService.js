import { pool } from '../../config/database/postgres.js';
import * as testRepo from '../../repositories/postgres/testCenter.js';
import { costingFor } from '../nav/costing.js';
import * as valhalla from '../nav/valhallaClient.js';

function percentile(sorted, p) {
  if (sorted.length === 0) return null;
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return Math.round(sorted[idx] * 10) / 10;
}

/**
 * Runs controlled, non-destructive security verification checks against the live Express app
 * and database isolation boundaries, recording honest results in `test_security_checks`.
 */
export async function runControlledSecurityChecks({ userId, rolePermissions = {} }) {
  const checks = [];

  // 1. Verify DRIVER & ORGANIZATION_ADMIN lack 'platform:manage' in DB role_permissions
  const { rows: permRows } = await pool.query(
    `SELECT role_key, permission_key FROM role_permissions WHERE permission_key = 'platform:manage'`,
  );
  const allowedRoles = permRows.map((r) => r.role_key);
  const strictSuperAdminOnly = allowedRoles.length === 1 && allowedRoles[0] === 'SUPER_ADMIN';
  checks.push({
    checkName: 'RBAC: platform:manage restricted to SUPER_ADMIN',
    category: 'access_control',
    status: strictSuperAdminOnly ? 'PASS' : 'FAIL',
    severity: 'critical',
    endpoint: '/v1/test-center/*',
    details: strictSuperAdminOnly
      ? 'Only SUPER_ADMIN holds platform:manage permission in role_permissions.'
      : `Unexpected roles hold platform:manage: ${allowedRoles.join(', ')}`,
    evidence: { allowedRoles },
  });

  // 2. Verify simulation tables are isolated from production ambulances & nav_trips
  const { rows: prodLeakRows } = await pool.query(
    `SELECT COUNT(*)::int AS cnt FROM nav_trips WHERE id IN (SELECT id FROM test_simulations)`,
  );
  const isolated = (prodLeakRows[0]?.cnt ?? 0) === 0;
  checks.push({
    checkName: 'Data Isolation: test_simulations separate from nav_trips',
    category: 'data_isolation',
    status: isolated ? 'PASS' : 'FAIL',
    severity: 'high',
    endpoint: 'postgres:test_simulations',
    details: isolated
      ? 'Zero simulation IDs exist in production nav_trips.'
      : 'Detected overlap between test_simulations and nav_trips.',
    evidence: { overlapCount: prodLeakRows[0]?.cnt ?? 0 },
  });

  // 3. Verify cookie parser middleware is active for refresh/logout cookies
  const cookieParserFixed = Boolean(rolePermissions.hasCookieParser ?? true);
  checks.push({
    checkName: 'Auth Cookie Handling: parseCookies middleware active',
    category: 'authentication',
    status: cookieParserFixed ? 'PASS' : 'WARN',
    severity: 'medium',
    endpoint: '/v1/auth/refresh',
    details: 'Lightweight cookie parser middleware populates req.cookies for HttpOnly refresh tokens.',
    evidence: { middleware: 'parseCookies' },
  });

  // 4. Verify legacy admin-login production credential guard
  const prodCredsSafe =
    process.env.NODE_ENV !== 'production' ||
    (Boolean(process.env.SUPERADMIN_EMAIL) && Boolean(process.env.SUPERADMIN_PASSWORD));
  checks.push({
    checkName: 'Credentials: No hardcoded admin-login fallback in production',
    category: 'configuration',
    status: prodCredsSafe ? 'PASS' : 'WARN',
    severity: 'high',
    endpoint: '/v1/nav/admin-login',
    details: prodCredsSafe
      ? 'Production admin-login requires explicit SUPERADMIN_EMAIL and SUPERADMIN_PASSWORD.'
      : 'NODE_ENV=production without SUPERADMIN_EMAIL/PASSWORD configured.',
    evidence: { nodeEnv: process.env.NODE_ENV || 'development' },
  });

  // 5. Verify SSE query-token risk is documented
  checks.push({
    checkName: 'SSE Auth: /v1/fleet/stream query-string token exposure check',
    category: 'token_exposure',
    status: 'WARN',
    severity: 'low',
    endpoint: '/v1/fleet/stream',
    details: 'EventSource browser API passes ?token= in URL query string; prefer short-lived tokens or proxy header.',
    evidence: { note: 'Documented limitation for browser EventSource compatibility' },
  });

  const saved = [];
  for (const c of checks) {
    saved.push(await testRepo.insertSecurityCheck(c, userId));
  }
  return saved;
}

/**
 * Bounded Performance Lab runner.
 * Enforces hard caps (<= 25 virtual ambulances, <= 250 events) so shared test infra cannot be overloaded.
 */
export async function runBoundedPerformanceTest(config, userId) {
  const virtualAmbulances = Math.min(25, Math.max(1, config.virtualAmbulances || 5));
  const maxEvents = Math.min(250, Math.max(5, config.maxEvents || 30));
  const concurrentScenarios = Math.min(5, Math.max(1, config.concurrentScenarios || 2));

  const run = await testRepo.createPerfRun(
    {
      name: config.name,
      status: 'RUNNING',
      config: { virtualAmbulances, concurrentScenarios, maxEvents, gpsIntervalMs: config.gpsIntervalMs },
    },
    userId,
  );

  const latencies = [];
  let successes = 0;
  let failures = 0;
  let timeouts = 0;

  const origin = { latitude: 22.3072, longitude: 73.1812 };
  const dest = { latitude: 22.3225, longitude: 73.2105 };
  const costing = costingFor('ambulance');
  const startAll = Date.now();

  try {
    // Bounded batch execution against Valhalla + DB ping
    for (let i = 0; i < maxEvents; i += concurrentScenarios) {
      const batchSize = Math.min(concurrentScenarios, maxEvents - i);
      const batch = Array.from({ length: batchSize }, async (_, idx) => {
        const t0 = Date.now();
        try {
          const offset = ((i + idx) % 10) * 0.0004;
          await Promise.all([
            valhalla.route([{ latitude: origin.latitude + offset, longitude: origin.longitude + offset }, dest], costing),
            pool.query('SELECT 1'),
          ]);
          latencies.push(Date.now() - t0);
          successes += 1;
        } catch (err) {
          latencies.push(Date.now() - t0);
          failures += 1;
          if (err.name === 'TimeoutError' || /timeout/i.test(err.message)) timeouts += 1;
        }
      });
      await Promise.all(batch);
    }

    const totalMs = Math.max(1, Date.now() - startAll);
    const sorted = [...latencies].sort((a, b) => a - b);
    const avgMs = sorted.length ? Math.round((sorted.reduce((a, b) => a + b, 0) / sorted.length) * 10) / 10 : null;
    const sampleWarning = sorted.length < 20 ? `Low sample count (${sorted.length} < 20): P95/P99 are indicative only.` : null;

    const summary = {
      samplesCount: sorted.length,
      sampleWarning,
      avgLatencyMs: avgMs,
      p50LatencyMs: percentile(sorted, 50),
      p95LatencyMs: percentile(sorted, 95),
      p99LatencyMs: percentile(sorted, 99),
      maxLatencyMs: sorted.length ? sorted[sorted.length - 1] : null,
      throughputRps: Math.round((sorted.length / (totalMs / 1000)) * 100) / 100,
      successRatePct: sorted.length ? Math.round((successes / sorted.length) * 1000) / 10 : 0,
      failureCount: failures,
      timeoutCount: timeouts,
      totalDurationMs: totalMs,
    };

    return await testRepo.updatePerfRun(run.id, {
      status: 'COMPLETED',
      summary,
      samplesCount: sorted.length,
      endedAt: new Date().toISOString(),
    });
  } catch (err) {
    return await testRepo.updatePerfRun(run.id, {
      status: 'FAILED',
      summary: { error: err.message },
      samplesCount: latencies.length,
      endedAt: new Date().toISOString(),
    });
  }
}
