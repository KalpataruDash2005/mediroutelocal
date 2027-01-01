import { pool } from '../../config/database/postgres.js';
import { many, one } from './sql.js';

export async function insertClient({ name, keyHash, simulated = false, role = 'driver' }, db = pool) {
  return one(
    await db.query('INSERT INTO nav_clients (name, key_hash, simulated, role) VALUES ($1, $2, $3, $4) RETURNING id, name, role', [
      name,
      keyHash,
      simulated,
      role,
    ]),
  );
}

export async function findClientByKeyHash(keyHash, db = pool) {
  return one(await db.query('SELECT id, name, simulated, role FROM nav_clients WHERE key_hash = $1 AND active', [keyHash]));
}

export async function findDefaultDriverClient(db = pool) {
  return one(
    await db.query(
      "SELECT id, name, simulated, role FROM nav_clients WHERE role = 'driver' AND active ORDER BY created_at ASC LIMIT 1",
    ),
  );
}

export async function upsertAdminKey({ name, keyHash }, db = pool) {
  const existing = one(await db.query("SELECT id, name, role FROM nav_clients WHERE role = 'admin' AND active LIMIT 1"));
  if (existing) {
    await db.query('UPDATE nav_clients SET key_hash = $2, name = $3 WHERE id = $1', [existing.id, keyHash, name]);
    return existing;
  }
  return insertClient({ name, keyHash, role: 'admin' }, db);
}

export async function insertTrip(trip, db = pool) {
  return one(
    await db.query(
      `INSERT INTO nav_trips (client_id, tenant_id, ambulance_id, driver_user_id, vehicle_id, fuel_consumption_l_per_100km, vehicle, origin, destination, state)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10) RETURNING *`,
      [
        trip.clientId,
        trip.tenantId ?? null,
        trip.ambulanceId ?? null,
        trip.driverUserId ?? null,
        trip.vehicleId ?? null,
        trip.fuelConsumptionLPer100km ?? null,
        trip.vehicle,
        trip.origin,
        trip.destination,
        trip.state,
      ],
    ),
  );
}

/** Every trip read is scoped to the company that created it. */
export async function findTrip(clientId, tripId, { lock } = {}, db = pool) {
  return one(
    await db.query(`SELECT * FROM nav_trips WHERE client_id = $1 AND id = $2 ${lock ? 'FOR UPDATE' : ''}`, [
      clientId,
      tripId,
    ]),
  );
}

/** For the traffic simulator: the trip a real vehicle most recently reported from. */
export async function findLatestRealTrip(db = pool) {
  return one(
    await db.query(
      `SELECT t.origin, t.state FROM nav_trips t JOIN nav_clients c ON c.id = t.client_id
        WHERE t.status = 'active' AND NOT c.simulated AND t.updated_at > now() - interval '10 minutes'
        ORDER BY t.updated_at DESC LIMIT 1`,
    ),
  );
}

export async function updateTrip(tripId, { state, status, distanceTravelledKm }, db = pool) {
  await db.query(
    `UPDATE nav_trips
     SET state = COALESCE($2, state),
         status = COALESCE($3, status),
         distance_travelled_km = COALESCE($4, distance_travelled_km),
         updated_at = now()
      WHERE id = $1`,
    [tripId, state ?? null, status ?? null, distanceTravelledKm ?? null],
  );
}

export async function setShareToken(clientId, tripId, { tokenHash, hours = 6 }, db = pool) {
  return one(
    await db.query(
      `UPDATE nav_trips
       SET share_token_hash = $3, share_expires_at = now() + make_interval(hours => $4)
       WHERE client_id = $1 AND id = $2
       RETURNING id, share_expires_at`,
      [clientId, tripId, tokenHash, hours],
    ),
  );
}

export async function findTripByShareToken(tokenHash, db = pool) {
  return one(
    await db.query(
      `SELECT id, status, destination, state, created_at, updated_at, share_expires_at
       FROM nav_trips
       WHERE share_token_hash = $1 AND share_expires_at > now()`,
      [tokenHash],
    ),
  );
}

export async function insertReport(report, db = pool) {
  return one(
    await db.query(
      `INSERT INTO road_reports (client_id, tenant_id, ambulance_id, reported_by, latitude, longitude, type, description, expires_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, now() + make_interval(mins => $9))
       RETURNING id, tenant_id, ambulance_id, reported_by, latitude, longitude, type, description, expires_at`,
      [
        report.clientId,
        report.tenantId ?? null,
        report.ambulanceId ?? null,
        report.reportedBy ?? null,
        report.latitude,
        report.longitude,
        report.type,
        report.description ?? null,
        report.minutes,
      ],
    ),
  );
}

export async function listActiveReports({ south, north, west, east }, limit = 500, db = pool) {
  return many(
    await db.query(
      `SELECT id, latitude, longitude, type, description, expires_at FROM road_reports
        WHERE expires_at > now() AND latitude BETWEEN $1 AND $2 AND longitude BETWEEN $3 AND $4
        ORDER BY created_at DESC LIMIT $5`,
      [south, north, west, east, limit],
    ),
  );
}

/** Operational statistics for one company derived from actual trip and report records. */
export async function getStats(clientId, db = pool) {
  const tripRow = one(
    await db.query(
      `SELECT
         COUNT(*)::int AS total_trips,
         COUNT(*) FILTER (WHERE status = 'active')::int AS active_trips,
         COUNT(*) FILTER (WHERE status = 'ended')::int AS completed_trips,
         COALESCE(SUM((state->'route'->>'distanceKm')::double precision), 0) AS total_distance_km,
         AVG((state->'route'->>'durationSeconds')::double precision) AS avg_estimated_seconds,
         AVG(EXTRACT(EPOCH FROM (updated_at - created_at))) FILTER (WHERE status = 'ended') AS avg_duration_seconds,
         COALESCE(SUM(COALESCE((state->>'deviations')::int, 0)), 0)::int AS total_deviations,
         COALESCE(SUM(COALESCE((state->>'reroutes')::int, 0)), 0)::int AS total_reroutes
       FROM nav_trips
       WHERE client_id = $1`,
      [clientId],
    ),
  );
  const reportRow = one(
    await db.query('SELECT COUNT(*)::int AS road_blockage_events FROM road_reports WHERE client_id = $1', [clientId]),
  );
  const recentTrips = many(
    await db.query(
      `SELECT id, status, origin, destination,
              (state->'route'->>'distanceKm')::double precision AS distance_km,
              (state->'route'->>'durationSeconds')::int AS estimated_seconds,
              COALESCE((state->>'deviations')::int, 0)::int AS deviations,
              COALESCE((state->>'reroutes')::int, 0)::int AS reroutes,
              COALESCE(state->>'etaSeverity', 'normal') AS eta_severity,
              created_at, updated_at
       FROM nav_trips
       WHERE client_id = $1
       ORDER BY created_at DESC
       LIMIT 8`,
      [clientId],
    ),
  );
  const shiftRow = one(
    await db.query(
      `SELECT
         COUNT(*)::int AS trips,
         COUNT(*) FILTER (WHERE status = 'ended')::int AS completed_trips,
         COALESCE(SUM((state->'route'->>'distanceKm')::double precision), 0) AS distance_km,
         COALESCE(SUM(COALESCE((state->>'deviations')::int, 0)), 0)::int AS deviations,
         COALESCE(SUM(COALESCE((state->>'reroutes')::int, 0)), 0)::int AS reroutes
       FROM nav_trips
       WHERE client_id = $1 AND created_at > now() - interval '12 hours'`,
      [clientId],
    ),
  );
  const totalTrips = tripRow.totalTrips;
  return {
    totalTrips,
    activeTrips: tripRow.activeTrips,
    completedTrips: tripRow.completedTrips,
    totalDistanceKm: Math.round(Number(tripRow.totalDistanceKm) * 10) / 10,
    avgEstimatedSeconds:
      tripRow.avgEstimatedSeconds === null ? null : Math.round(Number(tripRow.avgEstimatedSeconds)),
    avgDurationSeconds:
      tripRow.avgDurationSeconds === null ? null : Math.round(Number(tripRow.avgDurationSeconds)),
    totalDeviations: tripRow.totalDeviations,
    totalReroutes: tripRow.totalReroutes,
    roadBlockageEvents: reportRow.roadBlockageEvents,
    shift: {
      trips: shiftRow.trips,
      completedTrips: shiftRow.completedTrips,
      distanceKm: Math.round(Number(shiftRow.distanceKm) * 10) / 10,
      deviations: shiftRow.deviations,
      reroutes: shiftRow.reroutes,
    },
    analytics: {
      completionRatePct: totalTrips ? Math.round((tripRow.completedTrips / totalTrips) * 100) : null,
      avgReroutesPerTrip: totalTrips ? Math.round((tripRow.totalReroutes / totalTrips) * 100) / 100 : null,
    },
    recentTrips,
  };
}

/** Lists active and recent trips, scoped to tenant/driver when authenticated via JWT, or clientId. */
export async function listTrips(clientId, limit = 50, { tenantId = null, driverUserId = null } = {}, db = pool) {
  if (tenantId) {
    return many(
      await db.query(
        `SELECT * FROM nav_trips
         WHERE tenant_id = $1 AND ($2::uuid IS NULL OR driver_user_id = $2)
         ORDER BY (status = 'active') DESC, updated_at DESC
         LIMIT $3`,
        [tenantId, driverUserId, limit],
      ),
    );
  }
  return many(
    await db.query(
      clientId
        ? `SELECT * FROM nav_trips
           WHERE client_id = $1
           ORDER BY (status = 'active') DESC, updated_at DESC
           LIMIT $2`
        : `SELECT * FROM nav_trips
           ORDER BY (status = 'active') DESC, updated_at DESC
           LIMIT $1`,
      clientId ? [clientId, limit] : [limit],
    ),
  );
}

/** A company can only withdraw its own report. */
export async function expireReport(clientId, reportId, db = pool) {
  const result = await db.query(
    'UPDATE road_reports SET expires_at = now() WHERE client_id = $1 AND id = $2 AND expires_at > now()',
    [clientId, reportId],
  );
  return result.rowCount === 1;
}
