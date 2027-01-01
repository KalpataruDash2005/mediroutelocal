-- Optional driver description on road blockage reports.
ALTER TABLE road_reports ADD COLUMN IF NOT EXISTS description text;
