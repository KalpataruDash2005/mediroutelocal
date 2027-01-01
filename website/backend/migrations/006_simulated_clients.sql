-- Traffic made by the simulator must be told apart from real vehicles.
ALTER TABLE nav_clients ADD COLUMN simulated boolean NOT NULL DEFAULT false;
