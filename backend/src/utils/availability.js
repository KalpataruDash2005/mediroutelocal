// Same rules as the optimization service (app/core/freshness.py).
const MAX_FUTURE_SKEW_MS = 2 * 60 * 1000;

/**
 * unknown: no report, status 'unknown' or a timestamp more than 2 minutes in the future.
 * fresh: age up to and including the limit. stale: older.
 */
export function availabilityOf(report, freshnessMinutes, now = new Date()) {
  if (!report) {
    return {
      state: 'unknown',
      status: 'unknown',
      source: null,
      reportedAt: null,
      ageMinutes: null,
      openBays: null,
    };
  }
  const reportedAt = new Date(report.reportedAt);
  const age = now.getTime() - reportedAt.getTime();
  const unverifiable = !Number.isFinite(age) || -age > MAX_FUTURE_SKEW_MS;
  let state = age <= freshnessMinutes * 60_000 ? 'fresh' : 'stale';
  if (unverifiable || report.status === 'unknown') state = 'unknown';
  return {
    state,
    status: report.status,
    source: report.source,
    reportedAt: report.reportedAt,
    ageMinutes: Number.isFinite(age) ? Math.max(0, Math.floor(age / 60_000)) : null,
    openBays: report.openBays ?? null, // information only: never implies acceptance
  };
}
