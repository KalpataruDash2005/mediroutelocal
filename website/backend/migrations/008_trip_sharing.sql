-- Secure, expiring read-only tracking links for patients and attendants.
ALTER TABLE nav_trips
  ADD COLUMN IF NOT EXISTS share_token_hash text UNIQUE,
  ADD COLUMN IF NOT EXISTS share_expires_at timestamptz;
