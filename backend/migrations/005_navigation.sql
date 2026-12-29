-- Routing API: companies with a key, their trips, and road-block reports shared by all of them.
CREATE TABLE nav_clients (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL,
  key_hash text NOT NULL UNIQUE,
  active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE nav_trips (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  client_id uuid NOT NULL REFERENCES nav_clients (id),
  vehicle jsonb NOT NULL,
  destination jsonb NOT NULL,
  origin jsonb NOT NULL,
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'ended')),
  -- Current route, pending offer and rerouting bookkeeping.
  state jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX nav_trips_client ON nav_trips (client_id, created_at DESC);

CREATE TABLE road_reports (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  client_id uuid NOT NULL REFERENCES nav_clients (id),
  latitude double precision NOT NULL,
  longitude double precision NOT NULL,
  type text NOT NULL CHECK (type IN ('road_blocked', 'accident', 'flooded')),
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL
);
CREATE INDEX road_reports_active ON road_reports (expires_at);
