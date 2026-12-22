-- One-off: creates the church + notification tables (src/db/schema.ts). Additive, idempotent.
-- Run: npx tsx --env-file=.env.local scripts/church/createTables.ts
CREATE TABLE IF NOT EXISTS church_weeks (
  id serial PRIMARY KEY,
  sunday_date date NOT NULL,
  sermon_title text NOT NULL,
  preacher text,
  passage_label text NOT NULL,
  source_url text,
  passages jsonb NOT NULL,
  notified_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
-- 2026-12-21: one row per service, overwritten each week ("계속 저장 안해도 되. 그냥 덮어쓰면 되").
ALTER TABLE church_weeks ADD COLUMN IF NOT EXISTS church varchar(16) NOT NULL DEFAULT 'disciple';
ALTER TABLE church_weeks DROP CONSTRAINT IF EXISTS church_weeks_sunday_date_unique;
ALTER TABLE church_weeks DROP CONSTRAINT IF EXISTS church_weeks_sunday_date_key;
DELETE FROM church_weeks a USING church_weeks b
  WHERE a.church = b.church AND a.sunday_date < b.sunday_date;
CREATE UNIQUE INDEX IF NOT EXISTS church_weeks_church_unique ON church_weeks (church);

CREATE TABLE IF NOT EXISTS ordinary_media (
  kind varchar(16) PRIMARY KEY,
  video_id varchar(32) NOT NULL,
  title text NOT NULL,
  published_at timestamptz,
  found_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS app_notifications (
  id serial PRIMARY KEY,
  profile_id integer NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  kind varchar(32) NOT NULL,
  title text NOT NULL,
  body text NOT NULL,
  url text NOT NULL,
  read_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS app_notifications_profile_idx ON app_notifications (profile_id, created_at DESC);
CREATE TABLE IF NOT EXISTS apns_devices (
  id serial PRIMARY KEY,
  profile_id integer NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  token text NOT NULL UNIQUE,
  env varchar(16) NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
