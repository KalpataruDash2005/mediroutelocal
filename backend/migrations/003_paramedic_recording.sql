-- Three-page UI amendment (D17-D19): paramedic role, responses recorded on a hospital's behalf,
-- open bays on status reports and two more demo capabilities.

INSERT INTO roles (key, description) VALUES ('paramedic', 'Paramedic');

INSERT INTO permissions (key, description) VALUES
  ('receiving:record', 'Record a response the hospital gave by phone, radio or in person');

INSERT INTO role_permissions (role_key, permission_key)
SELECT 'paramedic', unnest(ARRAY[
  'facility:read', 'facility:manage', 'facility:report', 'ambulance:read', 'ambulance:location',
  'incident:create', 'incident:read', 'incident:manage', 'recommendation:run', 'receiving:request',
  'receiving:read', 'receiving:record', 'destination:confirm', 'incident:progress'])
ON CONFLICT DO NOTHING;

INSERT INTO role_permissions (role_key, permission_key) VALUES
  ('tenant_admin', 'receiving:record'),
  ('tenant_admin', 'ambulance:read'),
  ('tenant_admin', 'incident:read')
ON CONFLICT DO NOTHING;

-- Existing rows were all answered by hospital operators, hence 'portal'.
ALTER TABLE receiving_responses
  ADD COLUMN responder_name text,
  ADD COLUMN channel text NOT NULL DEFAULT 'portal' CHECK (channel IN ('portal','phone','radio','in_person'));
ALTER TABLE receiving_responses
  ADD CONSTRAINT receiving_responses_responder CHECK (
    (channel = 'portal' AND responder_name IS NULL)
    OR (channel <> 'portal' AND length(btrim(coalesce(responder_name, ''))) > 0));

-- Information only: never implies acceptance.
ALTER TABLE facility_status_reports
  ADD COLUMN open_bays integer CHECK (open_bays BETWEEN 0 AND 999);

INSERT INTO capability_catalog (code, label) VALUES
  ('imaging_ct_mri', 'CT / MRI imaging'),
  ('operating_theater', 'Operating theater')
ON CONFLICT (code) DO NOTHING;
