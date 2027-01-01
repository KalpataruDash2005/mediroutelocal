-- External hospital discovery is deliberately separated from tenant-owned operational facilities.
-- Unverified directory/map candidates must never become eligible routing destinations.
CREATE TABLE facility_discovery_candidates (
  id                         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  source                     text NOT NULL CHECK (source IN ('official_directory','local_business_listing','abdm_hfr','openstreetmap','manual')),
  source_key                 text NOT NULL UNIQUE,
  source_record_id           text,
  source_reference            text,
  source_url                 text,
  facility_name              text NOT NULL CHECK (length(btrim(facility_name)) > 0),
  facility_type              text,
  address                    text NOT NULL DEFAULT '',
  phone                      text,
  district                   text NOT NULL DEFAULT 'Vadodara',
  latitude                   double precision CHECK (latitude IS NULL OR latitude BETWEEN -90 AND 90),
  longitude                  double precision CHECK (longitude IS NULL OR longitude BETWEEN -180 AND 180),
  coordinates_status         text NOT NULL DEFAULT 'not_geocoded'
    CHECK (coordinates_status IN ('not_geocoded','needs_review','verified')),
  verification_status        text NOT NULL DEFAULT 'discovered'
    CHECK (verification_status IN ('discovered','contacted','verified','rejected')),
  emergency_capability_status text NOT NULL DEFAULT 'unknown'
    CHECK (emergency_capability_status IN ('unknown','verified_available','verified_unavailable')),
  capabilities_status        text NOT NULL DEFAULT 'unverified'
    CHECK (capabilities_status IN ('unverified','partially_verified','verified')),
  live_resource_status       text NOT NULL DEFAULT 'unknown'
    CHECK (live_resource_status IN ('unknown','available','unavailable','stale')),
  receiving_participation_status text NOT NULL DEFAULT 'unknown'
    CHECK (receiving_participation_status IN ('unknown','invited','participating','declined')),
  data_owner                  text,
  verified_by                 text,
  verified_at                 timestamptz,
  source_checked_at           timestamptz NOT NULL DEFAULT now(),
  raw_payload                 jsonb NOT NULL DEFAULT '{}'::jsonb,
  notes                       text,
  created_at                  timestamptz NOT NULL DEFAULT now(),
  updated_at                  timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT discovery_coordinates_pair CHECK ((latitude IS NULL) = (longitude IS NULL)),
  CONSTRAINT discovery_verified_needs_actor CHECK (verification_status <> 'verified' OR (verified_by IS NOT NULL AND verified_at IS NOT NULL)),
  CONSTRAINT discovery_live_unknown_until_verified CHECK (
    live_resource_status = 'unknown' OR (verification_status = 'verified' AND data_owner IS NOT NULL)
  )
);

CREATE INDEX facility_discovery_name_idx ON facility_discovery_candidates (lower(facility_name));
CREATE INDEX facility_discovery_status_idx ON facility_discovery_candidates (verification_status, source);
CREATE INDEX facility_discovery_source_record_idx ON facility_discovery_candidates (source, source_record_id)
  WHERE source_record_id IS NOT NULL;
