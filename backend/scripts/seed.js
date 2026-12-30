// Rerunning is safe: nothing is duplicated and reports or capabilities entered by users are never
// overwritten. Only demo logins are reset, and demo status reports are renewed once they have aged.
// SYNTHETIC demonstration data only. Every name, address, phone number, coordinate and status below is
// invented; none describes a real hospital, vehicle, person or place. Safe to run repeatedly.
import bcrypt from 'bcrypt';
import { pathToFileURL } from 'node:url';
import { env } from '../src/config/env.js';
import { closeMongo } from '../src/config/database/mongodb.js';
import { closePostgres, withTransaction } from '../src/config/database/postgres.js';
import { closeRedis, connectRedis } from '../src/config/database/redis.js';
import { findFacilityProfile, upsertFacilityProfile } from '../src/repositories/mongodb/facilityProfiles.js';
import { addAmbulanceLocation, findAmbulanceById } from '../src/repositories/postgres/ambulances.js';
import {
  createStatusReport,
  findFacilityById,
  upsertFacilityCapabilities,
} from '../src/repositories/postgres/facilities.js';
import { invalidateFacilityCache } from '../src/repositories/redis/facilityCache.js';

const id = (tenant, kind, n) =>
  `${tenant}0000000-0000-4000-8000-${kind}000000000${String(n).padStart(2, '0')}`;
const DEMO = id('d', '0', 0);
const OTHER = id('e', '0', 0);
const facilityId = (n) => id('d', 'f', n);
const ambulanceId = (n) => id('d', 'a', n);
const SOURCE = 'synthetic-seed';

const tenants = [
  [DEMO, 'Demo Emergency Coordination (SYNTHETIC)', 'emergency_coordination', 'Vadodara (demo)'],
  [OTHER, 'Other Demo Organization (SYNTHETIC)', 'ambulance_operator', 'Elsewhere (fictional)'],
];

// minutesAgo: age of the status report written by this run; no `status` means never reported.
const facilities = [
  {
    id: facilityId(1),
    tenantId: DEMO,
    name: 'Lakeside Demo General Hospital (SYNTHETIC)',
    at: [22.3215, 73.187],
    available: [
      'emergency_department',
      'icu',
      'trauma_center',
      'cardiac_cath_lab',
      'ventilator',
      'imaging_ct_mri',
      'operating_theater',
    ],
    status: 'accepting',
    openBays: 3,
    minutesAgo: 2,
  },
  {
    id: facilityId(2),
    tenantId: DEMO,
    name: 'Northgate Demo Medical Centre (SYNTHETIC)',
    at: [22.34, 73.179],
    available: [
      'emergency_department',
      'icu',
      'stroke_unit',
      'cardiac_cath_lab',
      'ventilator',
      'imaging_ct_mri',
    ],
    status: 'accepting',
    openBays: 2,
    minutesAgo: 4,
  },
  {
    id: facilityId(3),
    tenantId: DEMO,
    name: 'Riverbend Demo Trauma Institute (SYNTHETIC)',
    at: [22.278, 73.165],
    available: [
      'emergency_department',
      'icu',
      'trauma_center',
      'burn_unit',
      'ventilator',
      'operating_theater',
    ],
    status: 'limited',
    openBays: 1,
    minutesAgo: 6,
  },
  {
    id: facilityId(4),
    tenantId: DEMO,
    name: 'Eastfield Demo Community Hospital (SYNTHETIC)',
    at: [22.31, 73.215],
    available: ['emergency_department', 'stroke_unit'],
    unavailable: ['icu', 'ventilator'],
    status: 'accepting',
    minutesAgo: 3,
  },
  {
    id: facilityId(5),
    tenantId: DEMO,
    name: 'Hillcrest Demo Children and Family Hospital (SYNTHETIC)',
    at: [22.292, 73.218],
    available: ['emergency_department', 'icu', 'pediatric_emergency', 'ventilator'],
    status: 'accepting',
    minutesAgo: 180, // stale on purpose
  },
  {
    id: facilityId(6),
    tenantId: DEMO,
    name: 'Southport Demo Clinic (SYNTHETIC)',
    at: [22.265, 73.192],
    available: ['emergency_department', 'icu'],
    unknown: ['ventilator'],
  },
  {
    id: id('e', 'f', 1),
    tenantId: OTHER,
    name: 'Other-Tenant Demo Hospital (SYNTHETIC)',
    at: [22.315, 73.185],
    available: ['emergency_department', 'icu'],
    status: 'accepting',
    minutesAgo: 2,
  },
];

const ambulances = [
  {
    id: ambulanceId(1),
    callSign: 'DEMO-AMB-1',
    vehicleType: 'advanced_life_support',
    at: [22.3072, 73.1812],
  },
  { id: ambulanceId(2), callSign: 'DEMO-AMB-2', vehicleType: 'basic_life_support', at: [22.297, 73.195] },
];

const users = [
  [id('d', 'b', 7), DEMO, 'paramedic@demo.mediroute.test', 'Demo Paramedic', 'paramedic'],
  [id('d', 'b', 1), DEMO, 'admin@demo.mediroute.test', 'Demo Admin', 'tenant_admin'],
  [id('d', 'b', 2), DEMO, 'ops@demo.mediroute.test', 'Demo Operations Manager', 'operations_manager'],
  [id('d', 'b', 3), DEMO, 'dispatcher@demo.mediroute.test', 'Demo Dispatcher', 'dispatcher'],
  [
    id('d', 'b', 4),
    DEMO,
    'ambulance@demo.mediroute.test',
    'Demo Ambulance Crew',
    'ambulance_operator',
    null,
    ambulanceId(1),
  ],
  [
    id('d', 'b', 5),
    DEMO,
    'hospital1@demo.mediroute.test',
    'Demo Lakeside Operator',
    'hospital_operator',
    facilityId(1),
  ],
  [
    id('d', 'b', 6),
    DEMO,
    'hospital2@demo.mediroute.test',
    'Demo Northgate Operator',
    'hospital_operator',
    facilityId(2),
  ],
  [id('e', 'b', 1), OTHER, 'dispatcher@other.mediroute.test', 'Other Tenant Dispatcher', 'dispatcher'],
];

export async function seed({ log = console.log } = {}) {
  if (!env.SEED_PASSWORD) throw new Error('SEED_PASSWORD (10+ characters) is required to seed demo users');
  const passwordHash = await bcrypt.hash(env.SEED_PASSWORD, env.BCRYPT_ROUNDS);

  await withTransaction(async (db) => {
    for (const tenant of tenants) {
      await db.query(
        `INSERT INTO tenants (id, name, type, region) VALUES ($1, $2, $3, $4)
         ON CONFLICT (id) DO UPDATE SET name = EXCLUDED.name, type = EXCLUDED.type, region = EXCLUDED.region`,
        tenant,
      );
    }

    for (const f of facilities) {
      await db.query(
        `INSERT INTO facilities (id, tenant_id, name, latitude, longitude, address, contact_name, contact_phone,
                                 data_owner, is_synthetic)
         VALUES ($1, $2, $3, $4, $5, 'Fictional address, Vadodara', 'Demo Contact (fictional)', '000-000-0000',
                 'Synthetic seed data', true)
         ON CONFLICT (id) DO UPDATE SET name = EXCLUDED.name, latitude = EXCLUDED.latitude,
           longitude = EXCLUDED.longitude, address = EXCLUDED.address, updated_at = now()`,
        [f.id, f.tenantId, f.name, ...f.at],
      );
    }

    for (const a of ambulances) {
      await db.query(
        `INSERT INTO ambulances (id, tenant_id, call_sign, vehicle_type, is_synthetic) VALUES ($1, $2, $3, $4, true)
         ON CONFLICT (id) DO UPDATE SET vehicle_type = EXCLUDED.vehicle_type, updated_at = now()`,
        [a.id, DEMO, a.callSign, a.vehicleType],
      );
    }

    for (const [userId, tenantId, email, fullName, role, facility = null, ambulance = null] of users) {
      await db.query(
        `INSERT INTO users (id, tenant_id, email, full_name, password_hash, role, facility_id, ambulance_id, status)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 'active')
         ON CONFLICT (email) DO UPDATE SET full_name = EXCLUDED.full_name, password_hash = EXCLUDED.password_hash,
           role = EXCLUDED.role, facility_id = EXCLUDED.facility_id, ambulance_id = EXCLUDED.ambulance_id,
           status = 'active', updated_at = now()`,
        [userId, tenantId, email, fullName, passwordHash, role, facility, ambulance],
      );
    }

    const verifier = (tenantId) => users.find((u) => u[1] === tenantId && u[4] !== 'paramedic')[0];
    const now = Date.now();
    const freshMs = env.STATUS_FRESHNESS_MINUTES * 60_000;
    for (const f of facilities) {
      const existing = await findFacilityById(f.tenantId, f.id, undefined, db);
      const recordedCodes = new Set(existing.capabilities.map((c) => c.code));
      // Write only what is missing; leave anything a user has reported since.
      const capabilities = ['available', 'unavailable', 'unknown']
        .flatMap((status) => (f[status] ?? []).map((code) => ({ code, status })))
        .filter(({ code }) => !recordedCodes.has(code));
      if (capabilities.length) {
        await upsertFacilityCapabilities(
          f.tenantId,
          f.id,
          capabilities,
          { source: SOURCE, verifiedBy: verifier(f.tenantId) },
          db,
        );
      }

      // Status reports are append-only: add one only when there is none, or the demo one has aged.
      if (!f.status) continue;
      const latest = existing.latestStatus;
      if (latest && latest.source !== SOURCE) continue;
      if (latest && latest.status === f.status && latest.openBays === (f.openBays ?? null)) {
        const age = now - latest.reportedAt.getTime();
        const meantFresh = f.minutesAgo * 60_000 < freshMs;
        if (meantFresh ? age < freshMs / 2 : age > freshMs) continue;
      }
      // A backdated row must still become the latest one, or every rerun would add another.
      const intended = now - f.minutesAgo * 60_000;
      const reportedAt = latest && latest.reportedAt.getTime() >= intended ? now : intended;
      await createStatusReport(
        {
          tenantId: f.tenantId,
          facilityId: f.id,
          status: f.status,
          openBays: f.openBays,
          source: SOURCE,
          note: 'Synthetic demo status',
          reportedAt: new Date(reportedAt),
        },
        db,
      );
    }

    for (const a of ambulances) {
      // Keep a reported position unless it is nowhere near the demo area (over about 50 km away).
      const { location } = await findAmbulanceById(DEMO, a.id, undefined, db);
      const near = location && Math.abs(location.latitude - a.at[0]) < 0.5 && Math.abs(location.longitude - a.at[1]) < 0.5;
      if (near) continue;
      await addAmbulanceLocation(
        { tenantId: DEMO, ambulanceId: a.id, latitude: a.at[0], longitude: a.at[1], source: 'simulated' },
        db,
      );
    }
  });

  for (const f of facilities.slice(0, 2)) {
    if (await findFacilityProfile(f.tenantId, f.id)) continue;
    await upsertFacilityProfile(f.tenantId, f.id, {
      attributes: { synthetic: true, helipad: f.id === facilityId(1) },
      equipment: ['ct_scanner', 'defibrillator'],
      notes: 'SYNTHETIC demo profile',
    });
  }

  await connectRedis();
  for (const [tenantId] of tenants) await invalidateFacilityCache(tenantId);

  log(
    `seeded SYNTHETIC data: ${tenants.length} tenants, ${users.length} users, ${facilities.length} facilities, ${ambulances.length} ambulances`,
  );
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  seed()
    .catch((error) => {
      console.error(`seed failed: ${error.message}`);
      process.exitCode = 1;
    })
    .finally(() => Promise.allSettled([closePostgres(), closeMongo(), closeRedis()]));
}
