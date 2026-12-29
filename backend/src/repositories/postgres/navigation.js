import { pool } from '../../config/database/postgres.js';
import { many, one } from './sql.js';

export async function insertClient({ name, keyHash }, db = pool) {
  return one(
    await db.query('INSERT INTO nav_clients (name, key_hash) VALUES ($1, $2) RETURNING id, name', [name, keyHash]),
  );
}

export async function findClientByKeyHash(keyHash, db = pool) {
  return one(await db.query('SELECT id, name FROM nav_clients WHERE key_hash = $1 AND active', [keyHash]));
}

export async function insertTrip(trip, db = pool) {
  return one(
    await db.query(
      `INSERT INTO nav_trips (client_id, vehicle, origin, destination, state)
       VALUES ($1, $2, $3, $4, $5) RETURNING *`,
      [trip.clientId, trip.vehicle, trip.origin, trip.destination, trip.state],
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

export async function updateTrip(tripId, { state, status }, db = pool) {
  await db.query(
    `UPDATE nav_trips SET state = COALESCE($2, state), status = COALESCE($3, status), updated_at = now()
      WHERE id = $1`,
    [tripId, state ?? null, status ?? null],
  );
}

export async function insertReport(report, db = pool) {
  return one(
    await db.query(
      `INSERT INTO road_reports (client_id, latitude, longitude, type, expires_at)
       VALUES ($1, $2, $3, $4, now() + make_interval(mins => $5))
       RETURNING id, latitude, longitude, type, expires_at`,
      [report.clientId, report.latitude, report.longitude, report.type, report.minutes],
    ),
  );
}

export async function listActiveReports({ south, north, west, east }, limit = 500, db = pool) {
  return many(
    await db.query(
      `SELECT id, latitude, longitude, type, expires_at FROM road_reports
        WHERE expires_at > now() AND latitude BETWEEN $1 AND $2 AND longitude BETWEEN $3 AND $4
        ORDER BY created_at DESC LIMIT $5`,
      [south, north, west, east, limit],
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
