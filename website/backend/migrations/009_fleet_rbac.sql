-- Phase 1 & Phase 7: Organization RBAC, Driver-to-Vehicle assignment, Fleet telemetry, and Fuel configuration.
-- Preserves all existing tables and data.

-- 1. Add required RBAC roles (preserving existing legacy roles for compatibility)
INSERT INTO roles (key, description) VALUES
  ('DRIVER', 'Ambulance driver with individual navigation, GPS reporting, and incident reporting'),
  ('ORGANIZATION_ADMIN', 'Organization administrator with full organization fleet monitoring and analytics'),
  ('SUPER_ADMIN', 'Platform super administrator (reserved for future multi-organization management)')
ON CONFLICT (key) DO NOTHING;

-- 2. Add fleet & driver permissions
INSERT INTO permissions (key, description) VALUES
  ('driver:dashboard', 'Access own driver navigation dashboard'),
  ('driver:trip:own', 'Start, view, update, and complete own trips'),
  ('driver:route:navigate', 'Plan and navigate routes for own ambulance'),
  ('driver:incident:report', 'Report road incidents'),
  ('fleet:read', 'Access organization fleet dashboard and overview'),
  ('fleet:ambulances:read', 'View all ambulances belonging to own organization'),
  ('fleet:trips:read', 'Monitor all active and completed trips in own organization'),
  ('fleet:analytics:read', 'View fleet analytics, fuel estimates, and trip history'),
  ('fleet:incidents:read', 'View organization-wide reported incidents'),
  ('fleet:vehicles:manage', 'Configure organization vehicles and driver assignments'),
  ('platform:manage', 'Future super admin platform-wide management')
ON CONFLICT (key) DO NOTHING;

-- 3. Map permissions to DRIVER, ORGANIZATION_ADMIN, SUPER_ADMIN
INSERT INTO role_permissions (role_key, permission_key)
SELECT role_key, permission_key
FROM (VALUES
  ('driver:dashboard',       ARRAY['DRIVER']),
  ('driver:trip:own',        ARRAY['DRIVER']),
  ('driver:route:navigate',  ARRAY['DRIVER']),
  ('driver:incident:report', ARRAY['DRIVER']),
  ('ambulance:location',     ARRAY['DRIVER', 'ORGANIZATION_ADMIN', 'SUPER_ADMIN']),
  ('facility:read',          ARRAY['DRIVER', 'ORGANIZATION_ADMIN', 'SUPER_ADMIN']),
  ('fleet:read',             ARRAY['ORGANIZATION_ADMIN', 'SUPER_ADMIN']),
  ('fleet:ambulances:read',  ARRAY['ORGANIZATION_ADMIN', 'SUPER_ADMIN']),
  ('fleet:trips:read',       ARRAY['ORGANIZATION_ADMIN', 'SUPER_ADMIN']),
  ('fleet:analytics:read',   ARRAY['ORGANIZATION_ADMIN', 'SUPER_ADMIN']),
  ('fleet:incidents:read',   ARRAY['ORGANIZATION_ADMIN', 'SUPER_ADMIN']),
  ('fleet:vehicles:manage',  ARRAY['ORGANIZATION_ADMIN', 'SUPER_ADMIN']),
  ('ambulance:read',         ARRAY['ORGANIZATION_ADMIN', 'SUPER_ADMIN']),
  ('ambulance:manage',       ARRAY['ORGANIZATION_ADMIN', 'SUPER_ADMIN']),
  ('user:manage',            ARRAY['ORGANIZATION_ADMIN', 'SUPER_ADMIN']),
  ('audit:read',             ARRAY['ORGANIZATION_ADMIN', 'SUPER_ADMIN']),
  ('tenant:manage',          ARRAY['ORGANIZATION_ADMIN', 'SUPER_ADMIN']),
  ('platform:manage',        ARRAY['SUPER_ADMIN'])
) AS matrix(permission_key, role_keys)
CROSS JOIN LATERAL unnest(role_keys) AS role_key
ON CONFLICT (role_key, permission_key) DO NOTHING;

-- 4. Extend tenants with optional nav_client_id link
ALTER TABLE tenants
  ADD COLUMN IF NOT EXISTS nav_client_id uuid REFERENCES nav_clients(id);

-- 5. Extend ambulances with display_name, fuel consumption (L/100km), network health, and assigned driver
ALTER TABLE ambulances
  ADD COLUMN IF NOT EXISTS display_name text,
  ADD COLUMN IF NOT EXISTS fuel_consumption_l_per_100km double precision NOT NULL DEFAULT 14.0 CHECK (fuel_consumption_l_per_100km > 0),
  ADD COLUMN IF NOT EXISTS network_status text NOT NULL DEFAULT 'online' CHECK (network_status IN ('online', 'offline', 'degraded')),
  ADD COLUMN IF NOT EXISTS last_seen_at timestamptz,
  ADD COLUMN IF NOT EXISTS assigned_driver_id uuid;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'ambulances_assigned_driver_fk'
  ) THEN
    ALTER TABLE ambulances
      ADD CONSTRAINT ambulances_assigned_driver_fk
      FOREIGN KEY (tenant_id, assigned_driver_id) REFERENCES users (tenant_id, id);
  END IF;
END $$;

-- 6. Extend ambulance_locations with accuracy, speed, heading, and network_status
ALTER TABLE ambulance_locations
  ADD COLUMN IF NOT EXISTS accuracy_m double precision,
  ADD COLUMN IF NOT EXISTS speed_kph double precision,
  ADD COLUMN IF NOT EXISTS heading_deg double precision,
  ADD COLUMN IF NOT EXISTS network_status text DEFAULT 'online';

-- 7. Extend nav_trips with organization, vehicle, driver, distance travelled, and fuel consumption snapshot
ALTER TABLE nav_trips
  ADD COLUMN IF NOT EXISTS tenant_id uuid REFERENCES tenants(id),
  ADD COLUMN IF NOT EXISTS ambulance_id uuid,
  ADD COLUMN IF NOT EXISTS driver_user_id uuid,
  ADD COLUMN IF NOT EXISTS distance_travelled_km double precision NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS fuel_consumption_l_per_100km double precision;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'nav_trips_ambulance_fk'
  ) THEN
    ALTER TABLE nav_trips
      ADD CONSTRAINT nav_trips_ambulance_fk
      FOREIGN KEY (tenant_id, ambulance_id) REFERENCES ambulances (tenant_id, id);
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'nav_trips_driver_fk'
  ) THEN
    ALTER TABLE nav_trips
      ADD CONSTRAINT nav_trips_driver_fk
      FOREIGN KEY (tenant_id, driver_user_id) REFERENCES users (tenant_id, id);
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS nav_trips_tenant_status_idx ON nav_trips (tenant_id, status, created_at DESC);
CREATE INDEX IF NOT EXISTS nav_trips_ambulance_idx ON nav_trips (tenant_id, ambulance_id, status, created_at DESC);
CREATE INDEX IF NOT EXISTS nav_trips_driver_idx ON nav_trips (driver_user_id, created_at DESC);

-- 8. Extend road_reports with organization, ambulance, and reporter association
ALTER TABLE road_reports
  ADD COLUMN IF NOT EXISTS tenant_id uuid REFERENCES tenants(id),
  ADD COLUMN IF NOT EXISTS ambulance_id uuid,
  ADD COLUMN IF NOT EXISTS reported_by uuid;

CREATE INDEX IF NOT EXISTS road_reports_tenant_active_idx ON road_reports (tenant_id, expires_at);
