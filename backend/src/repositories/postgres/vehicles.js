import { randomBytes } from 'node:crypto';
import { pool } from '../../config/database/postgres.js';
import { many, one } from './sql.js';

export async function createDriver({ name, phone, passwordHash }, db = pool) {
  return one(
    await db.query(
      `INSERT INTO nav_drivers (name, phone, password_hash)
       VALUES ($1, $2, $3)
       RETURNING id, name, phone, created_at`,
      [name, phone, passwordHash],
    ),
  );
}

export async function findDriverByPhone(phone, db = pool) {
  return one(await db.query('SELECT * FROM nav_drivers WHERE phone = $1', [phone]));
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
  return many(
    await db.query(
      driverId
        ? `SELECT v.*, d.name AS driver_name, d.phone AS driver_phone
           FROM nav_vehicles v
           LEFT JOIN nav_drivers d ON d.id = v.driver_id
           WHERE v.driver_id = $1
           ORDER BY v.duty_enabled DESC, v.created_at DESC`
        : `SELECT v.*, d.name AS driver_name, d.phone AS driver_phone
           FROM nav_vehicles v
           LEFT JOIN nav_drivers d ON d.id = v.driver_id
           ORDER BY v.duty_enabled DESC, v.last_location_at DESC NULLS LAST, v.created_at DESC`,
      driverId ? [driverId] : [],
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
