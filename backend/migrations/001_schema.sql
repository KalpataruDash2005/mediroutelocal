-- MediRoute relational schema. Tenant-owned rows that link to other tenant-owned rows use
-- composite (tenant_id, x_id) foreign keys so cross-tenant references are impossible.

CREATE TABLE tenants (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name        text NOT NULL CHECK (length(btrim(name)) > 0),
  type        text NOT NULL CHECK (type IN ('hospital_group','ambulance_operator','emergency_coordination')),
  region      text NOT NULL CHECK (length(btrim(region)) > 0),
  status      text NOT NULL DEFAULT 'active' CHECK (status IN ('active','suspended')),
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE roles (
  key         text PRIMARY KEY,
  description text NOT NULL
);

CREATE TABLE permissions (
  key         text PRIMARY KEY,
  description text NOT NULL
);

CREATE TABLE role_permissions (
  role_key       text NOT NULL REFERENCES roles(key),
  permission_key text NOT NULL REFERENCES permissions(key),
  PRIMARY KEY (role_key, permission_key)
);

CREATE TABLE capability_catalog (
  code   text PRIMARY KEY CHECK (code ~ '^[a-z][a-z0-9_]*$'),
  label  text NOT NULL
);

CREATE TABLE facilities (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id     uuid NOT NULL REFERENCES tenants(id),
  name          text NOT NULL CHECK (length(btrim(name)) > 0),
  latitude      double precision NOT NULL CHECK (latitude BETWEEN -90 AND 90),
  longitude     double precision NOT NULL CHECK (longitude BETWEEN -180 AND 180),
  address       text NOT NULL,
  contact_name  text NOT NULL,
  contact_phone text NOT NULL,
  data_owner    text NOT NULL,
  verified_by   uuid,
  verified_at   timestamptz,
  is_synthetic  boolean NOT NULL DEFAULT false,
  is_active     boolean NOT NULL DEFAULT true,
  created_at    timestamptz NOT NULL DEFAULT now(),
  updated_at    timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id)
);

CREATE TABLE ambulances (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id    uuid NOT NULL REFERENCES tenants(id),
  call_sign    text NOT NULL CHECK (length(btrim(call_sign)) > 0),
  vehicle_type text NOT NULL,
  status       text NOT NULL DEFAULT 'available' CHECK (status IN ('available','assigned','out_of_service')),
  is_synthetic boolean NOT NULL DEFAULT false,
  created_at   timestamptz NOT NULL DEFAULT now(),
  updated_at   timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, call_sign)
);

CREATE TABLE users (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id         uuid NOT NULL REFERENCES tenants(id),
  email             text NOT NULL UNIQUE CHECK (email = lower(email)),
  full_name         text NOT NULL CHECK (length(btrim(full_name)) > 0),
  password_hash     text,
  role              text NOT NULL REFERENCES roles(key),
  facility_id       uuid,
  ambulance_id      uuid,
  status            text NOT NULL DEFAULT 'invited' CHECK (status IN ('invited','active','disabled')),
  invite_token_hash text UNIQUE,
  invite_expires_at timestamptz,
  created_at        timestamptz NOT NULL DEFAULT now(),
  updated_at        timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, facility_id) REFERENCES facilities (tenant_id, id),
  FOREIGN KEY (tenant_id, ambulance_id) REFERENCES ambulances (tenant_id, id),
  CONSTRAINT users_hospital_needs_facility CHECK (role <> 'hospital_operator' OR facility_id IS NOT NULL),
  CONSTRAINT users_crew_needs_ambulance CHECK (role <> 'ambulance_operator' OR ambulance_id IS NOT NULL),
  CONSTRAINT users_active_needs_password CHECK (status <> 'active' OR password_hash IS NOT NULL)
);
CREATE INDEX users_tenant_idx ON users (tenant_id, created_at);
CREATE INDEX users_facility_idx ON users (tenant_id, facility_id) WHERE facility_id IS NOT NULL;
CREATE INDEX users_ambulance_idx ON users (tenant_id, ambulance_id) WHERE ambulance_id IS NOT NULL;

ALTER TABLE facilities
  ADD CONSTRAINT facilities_verified_by_fk FOREIGN KEY (tenant_id, verified_by) REFERENCES users (tenant_id, id);
CREATE INDEX facilities_tenant_idx ON facilities (tenant_id, name);

CREATE TABLE sessions (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id       uuid NOT NULL,
  tenant_id     uuid NOT NULL,
  created_at    timestamptz NOT NULL DEFAULT now(),
  revoked_at    timestamptz,
  revoke_reason text,
  FOREIGN KEY (tenant_id, user_id) REFERENCES users (tenant_id, id)
);
CREATE INDEX sessions_user_idx ON sessions (tenant_id, user_id) WHERE revoked_at IS NULL;

CREATE TABLE refresh_tokens (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  session_id uuid NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
  token_hash text NOT NULL UNIQUE,
  expires_at timestamptz NOT NULL,
  used_at    timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX refresh_tokens_session_idx ON refresh_tokens (session_id);

CREATE TABLE facility_capabilities (
  facility_id     uuid NOT NULL,
  tenant_id       uuid NOT NULL,
  capability_code text NOT NULL REFERENCES capability_catalog(code),
  status          text NOT NULL CHECK (status IN ('available','unavailable','unknown')),
  source          text NOT NULL,
  verified_by     uuid,
  updated_at      timestamptz NOT NULL DEFAULT now(),
  UNIQUE (facility_id, capability_code),
  FOREIGN KEY (tenant_id, facility_id) REFERENCES facilities (tenant_id, id),
  FOREIGN KEY (tenant_id, verified_by) REFERENCES users (tenant_id, id)
);
CREATE INDEX facility_capabilities_tenant_idx ON facility_capabilities (tenant_id, facility_id);

CREATE TABLE facility_status_reports (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  seq         bigint GENERATED ALWAYS AS IDENTITY,
  tenant_id   uuid NOT NULL,
  facility_id uuid NOT NULL,
  status      text NOT NULL CHECK (status IN ('accepting','limited','not_accepting','unknown')),
  source      text NOT NULL,
  note        text,
  reported_by uuid,
  reported_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  FOREIGN KEY (tenant_id, facility_id) REFERENCES facilities (tenant_id, id),
  FOREIGN KEY (tenant_id, reported_by) REFERENCES users (tenant_id, id)
);
CREATE INDEX facility_status_latest_idx
  ON facility_status_reports (tenant_id, facility_id, reported_at DESC, seq DESC);

CREATE TABLE ambulance_locations (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id    uuid NOT NULL,
  ambulance_id uuid NOT NULL,
  latitude     double precision NOT NULL CHECK (latitude BETWEEN -90 AND 90),
  longitude    double precision NOT NULL CHECK (longitude BETWEEN -180 AND 180),
  source       text NOT NULL CHECK (source IN ('manual','simulated','gps')),
  recorded_by  uuid,
  recorded_at  timestamptz NOT NULL DEFAULT clock_timestamp(),
  FOREIGN KEY (tenant_id, ambulance_id) REFERENCES ambulances (tenant_id, id),
  FOREIGN KEY (tenant_id, recorded_by) REFERENCES users (tenant_id, id)
);
CREATE INDEX ambulance_locations_latest_idx ON ambulance_locations (tenant_id, ambulance_id, recorded_at DESC);

CREATE TABLE incidents (
  id                       uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id                uuid NOT NULL REFERENCES tenants(id),
  reference                text NOT NULL DEFAULT ('INC-' || upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 10))),
  status                   text NOT NULL DEFAULT 'open' CHECK (status IN
                             ('open','awaiting_acceptance','destination_confirmed','arrived','handed_over','cancelled')),
  pickup_latitude          double precision NOT NULL CHECK (pickup_latitude BETWEEN -90 AND 90),
  pickup_longitude         double precision NOT NULL CHECK (pickup_longitude BETWEEN -180 AND 180),
  pickup_description       text NOT NULL,
  occurred_at              timestamptz NOT NULL DEFAULT now(),
  ambulance_id             uuid,
  created_by               uuid NOT NULL,
  selected_facility_id     uuid,
  version                  integer NOT NULL DEFAULT 1 CHECK (version > 0),
  requirements_recorded_by uuid,
  requirements_recorded_at timestamptz,
  arrived_at               timestamptz,
  handover_completed_at    timestamptz,
  closed_at                timestamptz,
  idempotency_key          text,
  is_synthetic             boolean NOT NULL DEFAULT false,
  created_at               timestamptz NOT NULL DEFAULT now(),
  updated_at               timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, reference),
  UNIQUE (tenant_id, idempotency_key),
  FOREIGN KEY (tenant_id, ambulance_id) REFERENCES ambulances (tenant_id, id),
  FOREIGN KEY (tenant_id, created_by) REFERENCES users (tenant_id, id),
  FOREIGN KEY (tenant_id, selected_facility_id) REFERENCES facilities (tenant_id, id),
  FOREIGN KEY (tenant_id, requirements_recorded_by) REFERENCES users (tenant_id, id),
  CONSTRAINT incidents_destination_required CHECK (
    status NOT IN ('destination_confirmed','arrived','handed_over') OR selected_facility_id IS NOT NULL)
);
CREATE INDEX incidents_tenant_status_idx ON incidents (tenant_id, status, created_at DESC);
CREATE INDEX incidents_ambulance_idx ON incidents (tenant_id, ambulance_id, created_at DESC);
CREATE INDEX incidents_destination_idx ON incidents (tenant_id, selected_facility_id);

CREATE TABLE incident_requirements (
  tenant_id       uuid NOT NULL,
  incident_id     uuid NOT NULL,
  capability_code text NOT NULL REFERENCES capability_catalog(code),
  entered_by      uuid NOT NULL,
  entered_at      timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (incident_id, capability_code),
  FOREIGN KEY (tenant_id, incident_id) REFERENCES incidents (tenant_id, id),
  FOREIGN KEY (tenant_id, entered_by) REFERENCES users (tenant_id, id)
);

CREATE TABLE receiving_requests (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id    uuid NOT NULL,
  incident_id  uuid NOT NULL,
  facility_id  uuid NOT NULL,
  status       text NOT NULL DEFAULT 'pending' CHECK (status IN
                 ('pending','accepted','declined','withdrawn','expired','cancelled')),
  requested_by uuid NOT NULL,
  requested_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  expires_at   timestamptz NOT NULL,
  responded_at timestamptz,
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, id, incident_id, facility_id),
  FOREIGN KEY (tenant_id, incident_id) REFERENCES incidents (tenant_id, id),
  FOREIGN KEY (tenant_id, facility_id) REFERENCES facilities (tenant_id, id),
  FOREIGN KEY (tenant_id, requested_by) REFERENCES users (tenant_id, id),
  CHECK (expires_at > requested_at)
);
CREATE UNIQUE INDEX receiving_requests_one_open_idx
  ON receiving_requests (tenant_id, incident_id, facility_id) WHERE status IN ('pending','accepted');
CREATE INDEX receiving_requests_incident_idx ON receiving_requests (tenant_id, incident_id, requested_at);
CREATE INDEX receiving_requests_inbox_idx ON receiving_requests (tenant_id, facility_id, status, requested_at DESC);
CREATE INDEX receiving_requests_due_idx ON receiving_requests (expires_at) WHERE status = 'pending';

CREATE TABLE receiving_responses (
  id                   uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id            uuid NOT NULL,
  receiving_request_id uuid NOT NULL,
  decision             text NOT NULL CHECK (decision IN ('accept','decline','withdraw')),
  responder_id         uuid NOT NULL,
  reason               text,
  responded_at         timestamptz NOT NULL DEFAULT clock_timestamp(),
  FOREIGN KEY (tenant_id, receiving_request_id) REFERENCES receiving_requests (tenant_id, id),
  FOREIGN KEY (tenant_id, responder_id) REFERENCES users (tenant_id, id),
  CONSTRAINT receiving_responses_reason CHECK (decision = 'accept' OR length(btrim(coalesce(reason, ''))) > 0)
);
CREATE INDEX receiving_responses_request_idx ON receiving_responses (tenant_id, receiving_request_id, responded_at);

CREATE TABLE optimization_runs (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id    uuid NOT NULL,
  incident_id  uuid NOT NULL,
  objective    text NOT NULL CHECK (objective IN ('eta','distance')),
  status       text NOT NULL CHECK (status IN ('feasible','infeasible','failed')),
  provider     text NOT NULL,
  is_simulated boolean NOT NULL,
  duration_ms  integer NOT NULL CHECK (duration_ms >= 0),
  requested_by uuid NOT NULL,
  created_at   timestamptz NOT NULL DEFAULT clock_timestamp(),
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, id, incident_id),
  FOREIGN KEY (tenant_id, incident_id) REFERENCES incidents (tenant_id, id),
  FOREIGN KEY (tenant_id, requested_by) REFERENCES users (tenant_id, id)
);
CREATE INDEX optimization_runs_incident_idx ON optimization_runs (tenant_id, incident_id, created_at DESC);

CREATE TABLE destination_decisions (
  id                   uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id            uuid NOT NULL,
  incident_id          uuid NOT NULL,
  facility_id          uuid NOT NULL,
  previous_facility_id uuid,
  decision_type        text NOT NULL CHECK (decision_type IN ('selection','change')),
  confirmed_by         uuid NOT NULL,
  confirmed_at         timestamptz NOT NULL DEFAULT clock_timestamp(),
  reason               text,
  receiving_request_id uuid NOT NULL,
  optimization_run_id  uuid,
  distance_km          double precision CHECK (distance_km >= 0),
  eta_minutes          double precision CHECK (eta_minutes >= 0),
  route_provider       text,
  route_data_at        timestamptz,
  FOREIGN KEY (tenant_id, incident_id) REFERENCES incidents (tenant_id, id),
  FOREIGN KEY (tenant_id, facility_id) REFERENCES facilities (tenant_id, id),
  FOREIGN KEY (tenant_id, previous_facility_id) REFERENCES facilities (tenant_id, id),
  FOREIGN KEY (tenant_id, confirmed_by) REFERENCES users (tenant_id, id),
  -- the accepted request must belong to this very incident and facility
  FOREIGN KEY (tenant_id, receiving_request_id, incident_id, facility_id)
    REFERENCES receiving_requests (tenant_id, id, incident_id, facility_id),
  FOREIGN KEY (tenant_id, optimization_run_id, incident_id) REFERENCES optimization_runs (tenant_id, id, incident_id),
  CONSTRAINT destination_change_needs_reason CHECK (
    decision_type = 'selection'
    OR (previous_facility_id IS NOT NULL AND length(btrim(coalesce(reason, ''))) > 0))
);
CREATE INDEX destination_decisions_incident_idx ON destination_decisions (tenant_id, incident_id, confirmed_at);

CREATE TABLE audit_events (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  seq         bigint GENERATED ALWAYS AS IDENTITY,
  tenant_id   uuid NOT NULL REFERENCES tenants(id),
  actor_id    uuid,
  actor_role  text,
  action      text NOT NULL CHECK (length(action) > 0),
  incident_id uuid,
  target_type text,
  target_id   uuid,
  reason      text,
  details     jsonb NOT NULL DEFAULT '{}'::jsonb,
  request_id  text,
  created_at  timestamptz NOT NULL DEFAULT clock_timestamp(),
  FOREIGN KEY (tenant_id, actor_id) REFERENCES users (tenant_id, id),
  FOREIGN KEY (tenant_id, incident_id) REFERENCES incidents (tenant_id, id)
);
CREATE INDEX audit_events_tenant_idx ON audit_events (tenant_id, created_at DESC, seq DESC);
CREATE INDEX audit_events_incident_idx ON audit_events (tenant_id, incident_id, created_at, seq);

CREATE TABLE outbox_events (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id       uuid NOT NULL REFERENCES tenants(id),
  event_type      text NOT NULL,
  payload         jsonb NOT NULL,
  status          text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','done','dead')),
  attempts        integer NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  next_attempt_at timestamptz NOT NULL DEFAULT now(),
  last_error      text,
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX outbox_events_due_idx ON outbox_events (next_attempt_at) WHERE status = 'pending';
CREATE INDEX outbox_events_tenant_idx ON outbox_events (tenant_id, created_at DESC);

-- Append-only history (D14). A superuser can still disable these triggers.
CREATE FUNCTION reject_mutation() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION '% is append-only', TG_TABLE_NAME USING ERRCODE = 'restrict_violation';
END;
$$;

CREATE TRIGGER audit_events_append_only BEFORE UPDATE OR DELETE ON audit_events
  FOR EACH ROW EXECUTE FUNCTION reject_mutation();
CREATE TRIGGER audit_events_no_truncate BEFORE TRUNCATE ON audit_events
  FOR EACH STATEMENT EXECUTE FUNCTION reject_mutation();
CREATE TRIGGER destination_decisions_append_only BEFORE UPDATE OR DELETE ON destination_decisions
  FOR EACH ROW EXECUTE FUNCTION reject_mutation();
CREATE TRIGGER destination_decisions_no_truncate BEFORE TRUNCATE ON destination_decisions
  FOR EACH STATEMENT EXECUTE FUNCTION reject_mutation();
CREATE TRIGGER receiving_responses_append_only BEFORE UPDATE OR DELETE ON receiving_responses
  FOR EACH ROW EXECUTE FUNCTION reject_mutation();
CREATE TRIGGER receiving_responses_no_truncate BEFORE TRUNCATE ON receiving_responses
  FOR EACH STATEMENT EXECUTE FUNCTION reject_mutation();
CREATE TRIGGER facility_status_reports_append_only BEFORE UPDATE OR DELETE ON facility_status_reports
  FOR EACH ROW EXECUTE FUNCTION reject_mutation();
CREATE TRIGGER facility_status_reports_no_truncate BEFORE TRUNCATE ON facility_status_reports
  FOR EACH STATEMENT EXECUTE FUNCTION reject_mutation();
