-- Roles and permissions follow the matrix in docs/API_CONTRACTS.md. "own facility/ambulance only"
-- restrictions are record scoping and are enforced by the service layer.
INSERT INTO roles (key, description) VALUES
  ('tenant_admin', 'Tenant administrator'),
  ('operations_manager', 'Operations manager'),
  ('dispatcher', 'Dispatcher'),
  ('ambulance_operator', 'Ambulance crew operator'),
  ('hospital_operator', 'Receiving facility operator');

INSERT INTO permissions (key, description) VALUES
  ('tenant:manage', 'Manage organization profile'),
  ('user:manage', 'Invite and manage users'),
  ('audit:read', 'Read audit events'),
  ('facility:read', 'Read facility directory'),
  ('facility:manage', 'Create and edit facilities'),
  ('facility:report', 'Report capabilities, status and profile'),
  ('ambulance:read', 'Read ambulances'),
  ('ambulance:manage', 'Create and edit ambulances'),
  ('ambulance:location', 'Record ambulance location'),
  ('incident:create', 'Create incidents'),
  ('incident:manage', 'Manage incidents'),
  ('recommendation:run', 'Request destination recommendations'),
  ('receiving:request', 'Ask facilities to receive'),
  ('incident:read', 'Read incidents'),
  ('receiving:read', 'Read receiving requests'),
  ('receiving:respond', 'Accept, decline or withdraw as the receiver'),
  ('destination:confirm', 'Confirm or change the destination'),
  ('incident:progress', 'Record arrival and handover');

INSERT INTO role_permissions (role_key, permission_key)
SELECT role_key, permission_key
FROM (VALUES
  ('tenant:manage',       ARRAY['tenant_admin']),
  ('user:manage',         ARRAY['tenant_admin']),
  ('audit:read',          ARRAY['tenant_admin','operations_manager']),
  ('facility:read',       ARRAY['tenant_admin','operations_manager','dispatcher','ambulance_operator','hospital_operator']),
  ('facility:manage',     ARRAY['tenant_admin','operations_manager']),
  ('facility:report',     ARRAY['tenant_admin','operations_manager','hospital_operator']),
  ('ambulance:read',      ARRAY['tenant_admin','operations_manager','dispatcher','ambulance_operator']),
  ('ambulance:manage',    ARRAY['tenant_admin','operations_manager']),
  ('ambulance:location',  ARRAY['operations_manager','dispatcher','ambulance_operator']),
  ('incident:create',     ARRAY['operations_manager','dispatcher']),
  ('incident:manage',     ARRAY['operations_manager','dispatcher']),
  ('recommendation:run',  ARRAY['operations_manager','dispatcher']),
  ('receiving:request',   ARRAY['operations_manager','dispatcher']),
  ('incident:read',       ARRAY['tenant_admin','operations_manager','dispatcher','ambulance_operator']),
  ('receiving:read',      ARRAY['tenant_admin','operations_manager','dispatcher','hospital_operator']),
  ('receiving:respond',   ARRAY['hospital_operator']),
  ('destination:confirm', ARRAY['operations_manager','dispatcher']),
  ('incident:progress',   ARRAY['operations_manager','dispatcher','ambulance_operator'])
) AS matrix(permission_key, role_keys)
CROSS JOIN LATERAL unnest(role_keys) AS role_key;

-- Demo catalog only (D15): the authoritative capability list is still an open product question.
INSERT INTO capability_catalog (code, label) VALUES
  ('emergency_department', 'Emergency department'),
  ('icu', 'Intensive care unit'),
  ('trauma_center', 'Trauma center'),
  ('cardiac_cath_lab', 'Cardiac catheterization lab'),
  ('stroke_unit', 'Stroke unit'),
  ('ventilator', 'Ventilator support'),
  ('burn_unit', 'Burn unit'),
  ('pediatric_emergency', 'Pediatric emergency');
