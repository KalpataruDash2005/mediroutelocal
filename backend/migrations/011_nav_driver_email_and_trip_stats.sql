ALTER TABLE nav_drivers ADD COLUMN IF NOT EXISTS email text;

ALTER TABLE nav_trips ADD COLUMN IF NOT EXISTS vehicle_id uuid REFERENCES nav_vehicles(id) ON DELETE SET NULL;

ALTER TABLE nav_vehicles ADD COLUMN IF NOT EXISTS completed_trips integer NOT NULL DEFAULT 0;
ALTER TABLE nav_vehicles ADD COLUMN IF NOT EXISTS total_distance_km double precision NOT NULL DEFAULT 0;
ALTER TABLE nav_vehicles ADD COLUMN IF NOT EXISTS total_fuel_liters double precision NOT NULL DEFAULT 0;
ALTER TABLE nav_vehicles ADD COLUMN IF NOT EXISTS total_co2_kg double precision NOT NULL DEFAULT 0;
ALTER TABLE nav_vehicles ADD COLUMN IF NOT EXISTS total_running_seconds integer NOT NULL DEFAULT 0;
