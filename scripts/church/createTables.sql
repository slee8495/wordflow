-- One-off: creates the church + notification tables (src/db/schema.ts). Additive only.
-- Run: npx tsx --env-file=.env.local scripts/church/createTables.ts
CREATE TABLE IF NOT EXISTS church_weeks (
  id serial PRIMARY KEY,
  sunday_date date NOT NULL UNIQUE,
  sermon_title text NOT NULL,
  preacher text,
  passage_label text NOT NULL,
  source_url text,
  passages jsonb NOT NULL,
  notified_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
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
