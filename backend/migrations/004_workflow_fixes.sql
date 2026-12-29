-- Set once the patient is in the ambulance; routes go to the pickup until then.
ALTER TABLE incidents ADD COLUMN patient_on_board_at timestamptz;

-- The number a driver calls for "Contact Control".
ALTER TABLE tenants ADD COLUMN control_phone text;
