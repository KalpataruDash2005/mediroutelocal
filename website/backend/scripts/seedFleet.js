// Idempotent fleet & RBAC seed script.
// Creates two distinct organizations, registered vehicles (Ambulance 1..4), drivers, and org admins.
// Does NOT fabricate GPS locations or active trips.
import { pathToFileURL } from 'node:url';
import { closePostgres, pool, withTransaction } from '../src/config/database/postgres.js';
import { hashPassword } from '../src/utils/password.js';

const ORG_1 = '11111111-1111-4111-8111-111111111101';
const ORG_2 = '22222222-2222-4222-8222-222222222202';

const ORG_1_AMBULANCES = [
  { id: '11111111-1111-4111-8111-aaaaaaaa0001', callSign: 'AMB-01', displayName: 'Ambulance 1', type: 'ALS Ambulance', fuel: 14.5 },
  { id: '11111111-1111-4111-8111-aaaaaaaa0002', callSign: 'AMB-02', displayName: 'Ambulance 2', type: 'BLS Ambulance', fuel: 13.8 },
  { id: '11111111-1111-4111-8111-aaaaaaaa0003', callSign: 'AMB-03', displayName: 'Ambulance 3', type: 'ICU Mobile', fuel: 16.2 },
  { id: '11111111-1111-4111-8111-aaaaaaaa0004', callSign: 'AMB-04', displayName: 'Ambulance 4', type: 'Trauma Unit', fuel: 15.0 },
];

const ORG_2_AMBULANCES = [
  { id: '22222222-2222-4222-8222-aaaaaaaa0001', callSign: 'SRT-01', displayName: 'Surat Ambulance 1', type: 'ALS Ambulance', fuel: 14.0 },
  { id: '22222222-2222-4222-8222-aaaaaaaa0002', callSign: 'SRT-02', displayName: 'Surat Ambulance 2', type: 'BLS Ambulance', fuel: 13.5 },
];

const DEFAULT_PASSWORD = process.env.SEED_PASSWORD || 'MediRoute!2026';

export async function seedFleet({ log = console.log } = {}) {
  const passwordHash = await hashPassword(DEFAULT_PASSWORD);

  await withTransaction(async (db) => {
    const navRes = await db.query(
      'SELECT id FROM nav_clients WHERE active AND NOT simulated ORDER BY created_at ASC LIMIT 1',
    );
    const navClientId = navRes.rows[0]?.id ?? null;

    await db.query(
      `INSERT INTO tenants (id, name, type, region, status, nav_client_id)
       VALUES
         ($1, 'Vadodara Emergency Medical Services', 'ambulance_operator', 'Vadodara', 'active', $3),
         ($2, 'Surat Metro Ambulance Fleet', 'ambulance_operator', 'Surat', 'active', $3)
       ON CONFLICT (id) DO UPDATE SET
         name = EXCLUDED.name,
         nav_client_id = COALESCE(tenants.nav_client_id, EXCLUDED.nav_client_id)`,
      [ORG_1, ORG_2, navClientId],
    );

    const insertVehicle = async (tenantId, v) => {
      await db.query(
        `INSERT INTO ambulances (id, tenant_id, call_sign, display_name, vehicle_type, status, fuel_consumption_l_per_100km)
         VALUES ($1, $2, $3, $4, $5, 'available', $6)
         ON CONFLICT (id) DO UPDATE SET
           display_name = EXCLUDED.display_name,
           vehicle_type = EXCLUDED.vehicle_type,
           fuel_consumption_l_per_100km = COALESCE(ambulances.fuel_consumption_l_per_100km, EXCLUDED.fuel_consumption_l_per_100km)`,
        [v.id, tenantId, v.callSign, v.displayName, v.type, v.fuel],
      );
    };

    for (const v of ORG_1_AMBULANCES) await insertVehicle(ORG_1, v);
    for (const v of ORG_2_AMBULANCES) await insertVehicle(ORG_2, v);

    const upsertUser = async ({ id, tenantId, email, fullName, role, ambulanceId = null }) => {
      await db.query(
        `INSERT INTO users (id, tenant_id, email, full_name, password_hash, role, ambulance_id, status)
         VALUES ($1, $2, $3, $4, $5, $6, $7, 'active')
         ON CONFLICT (email) DO UPDATE SET
           full_name = EXCLUDED.full_name,
           role = EXCLUDED.role,
           ambulance_id = EXCLUDED.ambulance_id,
           status = 'active'`,
        [id, tenantId, email, fullName, passwordHash, role, ambulanceId],
      );
    };

    // Platform Super Admin (for Test Center & platform:manage)
    await upsertUser({
      id: '11111111-1111-4111-8111-bbbbbbbb9999',
      tenantId: ORG_1,
      email: 'superadmin@mediroute.local',
      fullName: 'MediRoute Super Admin',
      role: 'SUPER_ADMIN',
    });

    // Org 1 Admin & Drivers
    await upsertUser({
      id: '11111111-1111-4111-8111-bbbbbbbb0000',
      tenantId: ORG_1,
      email: 'admin@vadodara-ems.org',
      fullName: 'Aarav Patel (Vadodara Admin)',
      role: 'ORGANIZATION_ADMIN',
    });
    const driverNames1 = ['Rohan Sharma', 'Priya Nair', 'Vikram Desai', 'Meera Joshi'];
    for (let i = 0; i < ORG_1_AMBULANCES.length; i++) {
      const driverId = `11111111-1111-4111-8111-bbbbbbbb000${i + 1}`;
      await upsertUser({
        id: driverId,
        tenantId: ORG_1,
        email: `driver${i + 1}@vadodara-ems.org`,
        fullName: driverNames1[i],
        role: 'DRIVER',
        ambulanceId: ORG_1_AMBULANCES[i].id,
      });
      await db.query(
        'UPDATE ambulances SET assigned_driver_id = $3 WHERE tenant_id = $1 AND id = $2',
        [ORG_1, ORG_1_AMBULANCES[i].id, driverId],
      );
    }

    // Org 2 Admin & Driver
    await upsertUser({
      id: '22222222-2222-4222-8222-bbbbbbbb0000',
      tenantId: ORG_2,
      email: 'admin@surat-ems.org',
      fullName: 'Karan Mehta (Surat Admin)',
      role: 'ORGANIZATION_ADMIN',
    });
    const suratDriverId = '22222222-2222-4222-8222-bbbbbbbb0001';
    await upsertUser({
      id: suratDriverId,
      tenantId: ORG_2,
      email: 'driver1@surat-ems.org',
      fullName: 'Neha Verma',
      role: 'DRIVER',
      ambulanceId: ORG_2_AMBULANCES[0].id,
    });
    await db.query(
      'UPDATE ambulances SET assigned_driver_id = $3 WHERE tenant_id = $1 AND id = $2',
      [ORG_2, ORG_2_AMBULANCES[0].id, suratDriverId],
    );
  });

  log('Seeded organizations, ambulances (Ambulance 1..4 + Surat), drivers, and org admins.');
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  seedFleet()
    .catch((error) => {
      console.error(error);
      process.exitCode = 1;
    })
    .finally(closePostgres);
}
