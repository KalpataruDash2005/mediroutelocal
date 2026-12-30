import { pool } from '../../config/database/postgres.js';
import { many, one } from './sql.js';

export async function getTenantInfo(tenantId, db = pool) {
  return one(
    await db.query('SELECT id, name, type, region, status FROM tenants WHERE id = $1', [tenantId]),
  );
}

export async function listFleetAmbulances(tenantId, db = pool) {
  return many(
    await db.query(
      `SELECT a.id, a.call_sign, a.display_name, a.vehicle_type, a.status AS vehicle_status,
              a.fuel_consumption_l_per_100km, a.network_status, a.last_seen_at,
              a.assigned_driver_id,
              u.full_name AS driver_name, u.email AS driver_email,
              l.latitude AS gps_latitude, l.longitude AS gps_longitude,
              l.source AS gps_source, l.recorded_at AS gps_recorded_at,
              l.accuracy_m AS gps_accuracy_m, l.speed_kph AS gps_speed_kph, l.heading_deg AS gps_heading_deg
       FROM ambulances a
       LEFT JOIN users u ON u.tenant_id = a.tenant_id AND u.id = a.assigned_driver_id
       LEFT JOIN LATERAL (
         SELECT latitude, longitude, source, recorded_at, accuracy_m, speed_kph, heading_deg
         FROM ambulance_locations
         WHERE tenant_id = a.tenant_id AND ambulance_id = a.id
         ORDER BY recorded_at DESC
         LIMIT 1
       ) l ON true
       WHERE a.tenant_id = $1
       ORDER BY a.call_sign ASC, a.created_at ASC`,
      [tenantId],
    ),
  );
}

export async function findFleetAmbulanceById(tenantId, ambulanceId, db = pool) {
  return one(
    await db.query(
      `SELECT a.id, a.call_sign, a.display_name, a.vehicle_type, a.status AS vehicle_status,
              a.fuel_consumption_l_per_100km, a.network_status, a.last_seen_at,
              a.assigned_driver_id,
              u.full_name AS driver_name, u.email AS driver_email,
              l.latitude AS gps_latitude, l.longitude AS gps_longitude,
              l.source AS gps_source, l.recorded_at AS gps_recorded_at,
              l.accuracy_m AS gps_accuracy_m, l.speed_kph AS gps_speed_kph, l.heading_deg AS gps_heading_deg
       FROM ambulances a
       LEFT JOIN users u ON u.tenant_id = a.tenant_id AND u.id = a.assigned_driver_id
       LEFT JOIN LATERAL (
         SELECT latitude, longitude, source, recorded_at, accuracy_m, speed_kph, heading_deg
         FROM ambulance_locations
         WHERE tenant_id = a.tenant_id AND ambulance_id = a.id
         ORDER BY recorded_at DESC
         LIMIT 1
       ) l ON true
       WHERE a.tenant_id = $1 AND a.id = $2`,
      [tenantId, ambulanceId],
    ),
  );
}

export async function updateFleetAmbulance(tenantId, ambulanceId, patch, db = pool) {
  const sets = [];
  const values = [tenantId, ambulanceId];
  if (patch.displayName !== undefined) {
    values.push(patch.displayName);
    sets.push(`display_name = $${values.length}`);
  }
  if (patch.fuelConsumptionLPer100Km !== undefined) {
    values.push(patch.fuelConsumptionLPer100Km);
    sets.push(`fuel_consumption_l_per_100km = $${values.length}`);
  }
  if (patch.status !== undefined) {
    values.push(patch.status);
    sets.push(`status = $${values.length}`);
  }
  if (patch.networkStatus !== undefined) {
    values.push(patch.networkStatus);
    sets.push(`network_status = $${values.length}`);
  }
  if (sets.length === 0) return findFleetAmbulanceById(tenantId, ambulanceId, db);

  const res = await db.query(
    `UPDATE ambulances SET ${sets.join(', ')}, updated_at = now()
     WHERE tenant_id = $1 AND id = $2 RETURNING id`,
    values,
  );
  if (res.rowCount === 0) return null;
  return findFleetAmbulanceById(tenantId, ambulanceId, db);
}

export async function listFleetTrips(tenantId, { status = null, limit = 100 } = {}, db = pool) {
  return many(
    await db.query(
      `SELECT t.id, t.tenant_id, t.ambulance_id, t.driver_user_id, t.vehicle, t.origin, t.destination,
              t.status, t.state, t.distance_travelled_km, t.fuel_consumption_l_per_100km,
              t.created_at, t.updated_at,
              a.display_name AS ambulance_display_name, a.call_sign AS ambulance_call_sign,
              a.fuel_consumption_l_per_100km AS vehicle_fuel_consumption,
              u.full_name AS driver_name
       FROM nav_trips t
       LEFT JOIN ambulances a ON a.tenant_id = t.tenant_id AND a.id = t.ambulance_id
       LEFT JOIN users u ON u.tenant_id = t.tenant_id AND u.id = t.driver_user_id
       WHERE t.tenant_id = $1 AND ($2::text IS NULL OR t.status = $2)
       ORDER BY t.created_at DESC
       LIMIT $3`,
      [tenantId, status, limit],
    ),
  );
}

export async function listDriverTrips(tenantId, driverUserId, { limit = 50 } = {}, db = pool) {
  return many(
    await db.query(
      `SELECT t.id, t.tenant_id, t.ambulance_id, t.driver_user_id, t.vehicle, t.origin, t.destination,
              t.status, t.state, t.distance_travelled_km, t.fuel_consumption_l_per_100km,
              t.created_at, t.updated_at,
              a.display_name AS ambulance_display_name, a.call_sign AS ambulance_call_sign,
              a.fuel_consumption_l_per_100km AS vehicle_fuel_consumption
       FROM nav_trips t
       LEFT JOIN ambulances a ON a.tenant_id = t.tenant_id AND a.id = t.ambulance_id
       WHERE t.tenant_id = $1 AND t.driver_user_id = $2
       ORDER BY t.created_at DESC
       LIMIT $3`,
      [tenantId, driverUserId, limit],
    ),
  );
}

export async function listFleetIncidents(tenantId, db = pool) {
  return many(
    await db.query(
      `SELECT r.id, r.latitude, r.longitude, r.type, r.description, r.created_at, r.expires_at,
              r.ambulance_id, r.reported_by,
              a.display_name AS ambulance_display_name, a.call_sign AS ambulance_call_sign,
              u.full_name AS reporter_name
       FROM road_reports r
       LEFT JOIN ambulances a ON a.tenant_id = r.tenant_id AND a.id = r.ambulance_id
       LEFT JOIN users u ON u.tenant_id = r.tenant_id AND u.id = r.reported_by
       WHERE r.tenant_id = $1 AND r.expires_at > now()
       ORDER BY r.created_at DESC`,
      [tenantId],
    ),
  );
}

export async function updateAmbulanceNetworkStatus(tenantId, ambulanceId, networkStatus, db = pool) {
  const res = await db.query(
    `UPDATE ambulances SET network_status = $3, updated_at = now()
     WHERE tenant_id = $1 AND id = $2
     RETURNING id, network_status, last_seen_at`,
    [tenantId, ambulanceId, networkStatus],
  );
  return res.rows[0] ?? null;
}
