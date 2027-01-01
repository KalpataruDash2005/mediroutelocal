-- Migration 012: Super Admin Testing, Simulation, QA & Security Control Center
-- Strictly isolated from production ambulances, ambulance_locations, nav_vehicles, and real nav_trips.

CREATE TABLE IF NOT EXISTS test_scenarios (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  code text UNIQUE NOT NULL,
  name text NOT NULL,
  description text NOT NULL DEFAULT '',
  category text NOT NULL CHECK (category IN ('road_traffic', 'gps', 'routing', 'network_infra', 'performance', 'security')),
  severity text NOT NULL DEFAULT 'medium' CHECK (severity IN ('low', 'medium', 'high', 'critical')),
  environment text NOT NULL DEFAULT 'simulation' CHECK (environment IN ('simulation', 'staging', 'isolated_test')),
  origin jsonb NOT NULL,
  destination jsonb NOT NULL,
  vehicle_config jsonb NOT NULL DEFAULT '{"vehicleType":"ALS Ambulance","fuelConsumptionLPer100Km":14.5,"speedKph":45}'::jsonb,
  route_config jsonb NOT NULL DEFAULT '{"useAlternatives":true,"avoidSimulationHurdles":true}'::jsonb,
  hurdles jsonb NOT NULL DEFAULT '[]'::jsonb,
  trigger_conditions jsonb NOT NULL DEFAULT '{}'::jsonb,
  duration_sec integer NOT NULL DEFAULT 120 CHECK (duration_sec BETWEEN 5 AND 3600),
  expected_outcomes jsonb NOT NULL DEFAULT '{}'::jsonb,
  acceptance_criteria jsonb NOT NULL DEFAULT '[]'::jsonb,
  tags text[] NOT NULL DEFAULT '{}',
  archived boolean NOT NULL DEFAULT false,
  created_by uuid REFERENCES users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS test_scenarios_category_idx ON test_scenarios (category, archived, created_at DESC);

CREATE TABLE IF NOT EXISTS test_groups (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL,
  description text NOT NULL DEFAULT '',
  execution_mode text NOT NULL DEFAULT 'sequential' CHECK (execution_mode IN ('sequential', 'parallel')),
  max_concurrency integer NOT NULL DEFAULT 2 CHECK (max_concurrency BETWEEN 1 AND 5),
  archived boolean NOT NULL DEFAULT false,
  created_by uuid REFERENCES users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS test_group_scenarios (
  group_id uuid NOT NULL REFERENCES test_groups(id) ON DELETE CASCADE,
  scenario_id uuid NOT NULL REFERENCES test_scenarios(id) ON DELETE CASCADE,
  sort_order integer NOT NULL DEFAULT 0,
  PRIMARY KEY (group_id, scenario_id)
);

CREATE TABLE IF NOT EXISTS test_simulations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  scenario_id uuid REFERENCES test_scenarios(id) ON DELETE SET NULL,
  environment text NOT NULL DEFAULT 'simulation' CHECK (environment IN ('simulation', 'isolated_test')),
  status text NOT NULL DEFAULT 'IDLE' CHECK (status IN ('IDLE', 'RUNNING', 'PAUSED', 'STOPPED', 'COMPLETED')),
  origin jsonb NOT NULL,
  destination jsonb NOT NULL,
  vehicle_config jsonb NOT NULL DEFAULT '{"vehicleType":"ALS Ambulance","fuelConsumptionLPer100Km":14.5,"speedKph":45}'::jsonb,
  current_position jsonb,
  current_speed_kph double precision NOT NULL DEFAULT 0,
  playback_speed double precision NOT NULL DEFAULT 1 CHECK (playback_speed IN (0.5, 1, 2, 5, 10)),
  current_step_index integer NOT NULL DEFAULT 0,
  gps_points jsonb NOT NULL DEFAULT '[]'::jsonb,
  gps_history jsonb NOT NULL DEFAULT '[]'::jsonb,
  active_hurdles jsonb NOT NULL DEFAULT '[]'::jsonb,
  initial_route jsonb,
  current_route jsonb,
  alternative_routes jsonb NOT NULL DEFAULT '[]'::jsonb,
  reroute_count integer NOT NULL DEFAULT 0,
  deviation_count integer NOT NULL DEFAULT 0,
  consecutive_off_route integer NOT NULL DEFAULT 0,
  off_route boolean NOT NULL DEFAULT false,
  gps_signal_status text NOT NULL DEFAULT 'ok' CHECK (gps_signal_status IN ('ok', 'delayed', 'lost', 'stale', 'invalid', 'reconnected')),
  last_gps_at timestamptz,
  created_by uuid REFERENCES users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS test_simulations_status_idx ON test_simulations (status, updated_at DESC);

CREATE TABLE IF NOT EXISTS test_executions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  scenario_id uuid REFERENCES test_scenarios(id) ON DELETE SET NULL,
  group_id uuid REFERENCES test_groups(id) ON DELETE SET NULL,
  simulation_id uuid REFERENCES test_simulations(id) ON DELETE SET NULL,
  environment text NOT NULL DEFAULT 'simulation' CHECK (environment IN ('simulation', 'staging', 'isolated_test')),
  status text NOT NULL DEFAULT 'DRAFT' CHECK (status IN ('DRAFT', 'READY', 'QUEUED', 'RUNNING', 'COMPLETED', 'FAILED', 'CANCELLED', 'BLOCKED')),
  result text NOT NULL DEFAULT 'NOT_RUN' CHECK (result IN ('PASS', 'FAIL', 'PARTIAL', 'BLOCKED', 'NOT_RUN')),
  initiated_by uuid REFERENCES users(id) ON DELETE SET NULL,
  config jsonb NOT NULL DEFAULT '{}'::jsonb,
  input_events jsonb NOT NULL DEFAULT '[]'::jsonb,
  expected_output jsonb NOT NULL DEFAULT '{}'::jsonb,
  actual_output jsonb NOT NULL DEFAULT '{}'::jsonb,
  assertions jsonb NOT NULL DEFAULT '[]'::jsonb,
  routing_comparison jsonb,
  fuel_comparison jsonb,
  metrics jsonb NOT NULL DEFAULT '{}'::jsonb,
  failure_reason text,
  started_at timestamptz,
  ended_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS test_executions_status_idx ON test_executions (status, result, created_at DESC);
CREATE INDEX IF NOT EXISTS test_executions_scenario_idx ON test_executions (scenario_id, created_at DESC);

CREATE TABLE IF NOT EXISTS test_execution_events (
  id bigserial PRIMARY KEY,
  execution_id uuid NOT NULL REFERENCES test_executions(id) ON DELETE CASCADE,
  seq integer NOT NULL DEFAULT 0,
  event_type text NOT NULL,
  level text NOT NULL DEFAULT 'info' CHECK (level IN ('debug', 'info', 'warn', 'error')),
  message text NOT NULL,
  payload jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS test_execution_events_exec_idx ON test_execution_events (execution_id, seq ASC);

CREATE TABLE IF NOT EXISTS test_findings (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  code text UNIQUE NOT NULL,
  title text NOT NULL,
  description text NOT NULL DEFAULT '',
  category text NOT NULL DEFAULT 'functional' CHECK (category IN ('functional', 'routing', 'gps', 'security', 'performance', 'ui', 'data_isolation')),
  severity text NOT NULL DEFAULT 'medium' CHECK (severity IN ('low', 'medium', 'high', 'critical')),
  priority text NOT NULL DEFAULT 'P2' CHECK (priority IN ('P0', 'P1', 'P2', 'P3')),
  status text NOT NULL DEFAULT 'New' CHECK (status IN (
    'New', 'Investigating', 'Confirmed', 'Fix Required', 'In Progress',
    'Fixed', 'Ready for Retest', 'Retest Passed', 'Retest Failed', 'Closed', 'Wont Fix'
  )),
  scenario_id uuid REFERENCES test_scenarios(id) ON DELETE SET NULL,
  execution_id uuid REFERENCES test_executions(id) ON DELETE SET NULL,
  expected_behaviour text NOT NULL DEFAULT '',
  actual_behaviour text NOT NULL DEFAULT '',
  reproduction_steps text NOT NULL DEFAULT '',
  evidence jsonb NOT NULL DEFAULT '{}'::jsonb,
  logs text NOT NULL DEFAULT '',
  root_cause text NOT NULL DEFAULT '',
  recommended_fix text NOT NULL DEFAULT '',
  wont_fix_reason text,
  dev_task jsonb,
  cvss_score double precision CHECK (cvss_score IS NULL OR (cvss_score >= 0 AND cvss_score <= 10)),
  affected_component text NOT NULL DEFAULT '',
  regression_test_ref text NOT NULL DEFAULT '',
  retest_status text NOT NULL DEFAULT 'pending' CHECK (retest_status IN ('pending', 'passed', 'failed', 'not_applicable')),
  created_by uuid REFERENCES users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS test_findings_status_idx ON test_findings (status, severity, created_at DESC);

CREATE TABLE IF NOT EXISTS test_notes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  title text NOT NULL,
  content text NOT NULL DEFAULT '',
  category text NOT NULL DEFAULT 'observation',
  severity text NOT NULL DEFAULT 'info' CHECK (severity IN ('info', 'low', 'medium', 'high', 'critical')),
  scenario_id uuid REFERENCES test_scenarios(id) ON DELETE SET NULL,
  execution_id uuid REFERENCES test_executions(id) ON DELETE SET NULL,
  finding_id uuid REFERENCES test_findings(id) ON DELETE SET NULL,
  tags text[] NOT NULL DEFAULT '{}',
  created_by uuid REFERENCES users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS test_security_checks (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  check_name text NOT NULL,
  category text NOT NULL,
  status text NOT NULL CHECK (status IN ('PASS', 'FAIL', 'WARN', 'ERROR')),
  severity text NOT NULL DEFAULT 'medium' CHECK (severity IN ('low', 'medium', 'high', 'critical')),
  endpoint text NOT NULL DEFAULT '',
  details text NOT NULL DEFAULT '',
  evidence jsonb NOT NULL DEFAULT '{}'::jsonb,
  executed_by uuid REFERENCES users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS test_perf_runs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL,
  status text NOT NULL DEFAULT 'RUNNING' CHECK (status IN ('RUNNING', 'COMPLETED', 'CANCELLED', 'FAILED')),
  config jsonb NOT NULL DEFAULT '{}'::jsonb,
  summary jsonb NOT NULL DEFAULT '{}'::jsonb,
  samples_count integer NOT NULL DEFAULT 0,
  created_by uuid REFERENCES users(id) ON DELETE SET NULL,
  started_at timestamptz NOT NULL DEFAULT now(),
  ended_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
