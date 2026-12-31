import { randomBytes } from 'node:crypto';
import { pool } from '../../config/database/postgres.js';
import { many, one } from './sql.js';

export async function createDriver({ name, phone, email = null, passwordHash }, db = pool) {
  return one(
    await db.query(
      `INSERT INTO nav_drivers (name, phone, email, password_hash)
       VALUES ($1, $2, $3, $4)
       RETURNING id, name, phone, email, created_at`,
      [name, phone, email, passwordHash],
    ),
  );
}

export async function findDriverByPhone(phone, db = pool) {
  return one(await db.query('SELECT * FROM nav_drivers WHERE phone = $1', [phone]));
}

export async function findDriverByEmail(email, db = pool) {
  return one(await db.query('SELECT * FROM nav_drivers WHERE lower(email) = lower($1)', [email]));
}

export async function createVehicle({ driverId, callSign, vehicleType = 'ambulance' }, db = pool) {
  const code = `VEH-${randomBytes(2).toString('hex').toUpperCase()}`;
  return one(
    await db.query(
      `INSERT INTO nav_vehicles (vehicle_code, driver_id, call_sign, vehicle_type)
       VALUES ($1, $2, $3, $4)
       RETURNING *`,
      [code, driverId ?? null, callSign, vehicleType],
    ),
  );
}

export async function listVehicles(driverId = null, db = pool) {
  const rows = many(
    await db.query(
      driverId
        ? `SELECT v.*, d.name AS driver_name, d.phone AS driver_phone, d.email AS driver_email,
                  t.id AS active_trip_id, t.origin AS active_origin, t.destination AS active_destination,
                  t.state AS active_trip_state, t.created_at AS active_trip_started_at
           FROM nav_vehicles v
           LEFT JOIN nav_drivers d ON d.id = v.driver_id
           LEFT JOIN LATERAL (
             SELECT id, origin, destination, state, created_at
             FROM nav_trips
             WHERE vehicle_id = v.id AND status = 'active'
             ORDER BY created_at DESC
             LIMIT 1
           ) t ON true
           WHERE v.driver_id = $1
           ORDER BY v.duty_enabled DESC, v.created_at DESC`
        : `SELECT v.*, d.name AS driver_name, d.phone AS driver_phone, d.email AS driver_email,
                  t.id AS active_trip_id, t.origin AS active_origin, t.destination AS active_destination,
                  t.state AS active_trip_state, t.created_at AS active_trip_started_at
           FROM nav_vehicles v
           LEFT JOIN nav_drivers d ON d.id = v.driver_id
           LEFT JOIN LATERAL (
             SELECT id, origin, destination, state, created_at
             FROM nav_trips
             WHERE vehicle_id = v.id AND status = 'active'
             ORDER BY created_at DESC
             LIMIT 1
           ) t ON true
           ORDER BY v.duty_enabled DESC, v.last_location_at DESC NULLS LAST, v.created_at DESC`,
      driverId ? [driverId] : [],
    ),
  );
  return rows.map((row) => {
    const tripState = row.activeTripState ?? null;
    const { activeTripState: _drop, ...rest } = row;
    return {
      ...rest,
      activeRouteGeometry: tripState?.route?.geometry ?? null,
      activeDistanceKm: tripState?.route?.distanceKm ?? null,
      activeEtaSeconds: tripState?.route?.durationSeconds ?? null,
      activeReroutes: tripState?.reroutes ?? 0,
      activeLogs: Array.isArray(tripState?.logs) ? tripState.logs.slice(-5) : [],
    };
  });
}

export async function getFleetSummary(db = pool) {
  const driverRow = one(await db.query('SELECT count(*)::int AS count FROM nav_drivers'));
  const vehRow = one(
    await db.query(`
      SELECT
        count(*)::int AS registered_vehicles_count,
        count(*) FILTER (WHERE duty_enabled)::int AS on_duty_count,
        count(*) FILTER (WHERE NOT duty_enabled)::int AS off_duty_count,
        COALESCE(SUM(completed_trips), 0)::int AS total_completed_trips,
        COALESCE(SUM(total_distance_km), 0)::double precision AS total_distance_km,
        COALESCE(SUM(total_fuel_liters), 0)::double precision AS total_fuel_liters,
        COALESCE(SUM(total_co2_kg), 0)::double precision AS total_co2_kg,
        COALESCE(SUM(total_running_seconds), 0)::int AS total_running_seconds
      FROM nav_vehicles
    `),
  );
  const fuel = Number(vehRow?.totalFuelLiters || 0);
  const dist = Number(vehRow?.totalDistanceKm || 0);
  return {
    registeredDriversCount: driverRow?.count ?? 0,
    registeredVehiclesCount: vehRow?.registeredVehiclesCount ?? 0,
    onDutyCount: vehRow?.onDutyCount ?? 0,
    offDutyCount: vehRow?.offDutyCount ?? 0,
    totalCompletedTrips: vehRow?.totalCompletedTrips ?? 0,
    totalDistanceKm: Math.round(dist * 10) / 10,
    totalFuelLiters: Math.round(fuel * 100) / 100,
    totalCo2Kg: Math.round(Number(vehRow?.totalCo2Kg || 0) * 100) / 100,
    totalRunningSeconds: vehRow?.totalRunningSeconds ?? 0,
    avgFuelEfficiencyKmPerL: fuel > 0 ? Math.round((dist / fuel) * 10) / 10 : null,
  };
}

export async function recordVehicleTripCompletion(
  id,
  { distanceKm = 0, durationSeconds = 0, fuelLiters = 0, co2Kg = 0 },
  db = pool,
) {
  return one(
    await db.query(
      `UPDATE nav_vehicles
       SET completed_trips = completed_trips + 1,
           total_distance_km = total_distance_km + $2,
           total_running_seconds = total_running_seconds + $3,
           total_fuel_liters = total_fuel_liters + $4,
           total_co2_kg = total_co2_kg + $5
       WHERE id = $1
       RETURNING *`,
      [
        id,
        Math.max(0, Number(distanceKm) || 0),
        Math.max(0, Math.round(Number(durationSeconds) || 0)),
        Math.max(0, Number(fuelLiters) || 0),
        Math.max(0, Number(co2Kg) || 0),
      ],
    ),
  );
}

export async function findVehicleById(id, db = pool) {
  return one(await db.query('SELECT * FROM nav_vehicles WHERE id = $1', [id]));
}

export async function setVehicleDuty(id, enabled, db = pool) {
  return one(
    await db.query(
      `UPDATE nav_vehicles
       SET duty_enabled = $2,
           duty_started_at = CASE WHEN $2 THEN COALESCE(duty_started_at, now()) ELSE NULL END
       WHERE id = $1
       RETURNING *`,
      [id, Boolean(enabled)],
    ),
  );
}

export async function recordVehicleLocation(id, { latitude, longitude, accuracy, speedKph }, db = pool) {
  return one(
    await db.query(
      `UPDATE nav_vehicles
       SET last_latitude = $2,
           last_longitude = $3,
           last_accuracy = $4,
           last_speed_kph = $5,
           last_location_at = now()
       WHERE id = $1 AND duty_enabled = true
       RETURNING *`,
      [id, latitude, longitude, accuracy ?? null, speedKph ?? null],
    ),
  );
}
