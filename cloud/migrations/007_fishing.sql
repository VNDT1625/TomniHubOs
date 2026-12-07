-- Optional online fishing: private tables, accessed only by the authenticated Cloud backend.
CREATE TABLE IF NOT EXISTS fishing_seasons (
 id uuid PRIMARY KEY, starts_at timestamptz NOT NULL, ends_at timestamptz NOT NULL,
 CHECK (ends_at = starts_at + interval '30 days')
);
CREATE TABLE IF NOT EXISTS fishing_profiles (
 owner_id uuid PRIMARY KEY, nickname text NOT NULL CHECK(char_length(nickname) BETWEEN 3 AND 24),
 visible boolean NOT NULL DEFAULT true, updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS fishing_days (
 species text NOT NULL CHECK(species IN ('moon-dragon','sea-phoenix','ancient-dragon')),
 event_day date NOT NULL, total integer NOT NULL CHECK(total BETWEEN 1 AND 100000),
 issued integer NOT NULL DEFAULT 0 CHECK(issued>=0 AND issued<=total),
 PRIMARY KEY(species,event_day)
);
CREATE TABLE IF NOT EXISTS fishing_events (
 id uuid PRIMARY KEY, season_id uuid NOT NULL REFERENCES fishing_seasons(id),
 species text NOT NULL, event_day date NOT NULL, starts_at timestamptz NOT NULL, ends_at timestamptz NOT NULL,
 quota integer NOT NULL CHECK(quota BETWEEN 1 AND 100000),
 issued integer NOT NULL DEFAULT 0 CHECK(issued>=0 AND issued<=quota),
 FOREIGN KEY(species,event_day) REFERENCES fishing_days(species,event_day),
 UNIQUE(species,starts_at), CHECK(ends_at>starts_at AND ends_at<=starts_at+interval '2 hours')
);
CREATE INDEX IF NOT EXISTS fishing_event_time ON fishing_events(starts_at,ends_at);
CREATE TABLE IF NOT EXISTS fishing_sessions (
 owner_id uuid PRIMARY KEY REFERENCES fishing_profiles(owner_id),
 id uuid NOT NULL UNIQUE, event_id uuid NOT NULL REFERENCES fishing_events(id),
 next_at timestamptz NOT NULL, expires_at timestamptz NOT NULL
);
CREATE TABLE IF NOT EXISTS fishing_daily (
 owner_id uuid NOT NULL REFERENCES fishing_profiles(owner_id), day date NOT NULL,
 attempts integer NOT NULL CHECK(attempts BETWEEN 0 AND 30),
 PRIMARY KEY(owner_id,day)
);
CREATE TABLE IF NOT EXISTS fishing_catches (
 owner_id uuid NOT NULL REFERENCES fishing_profiles(owner_id),
 request_id uuid NOT NULL, session_id uuid NOT NULL, event_id uuid NOT NULL REFERENCES fishing_events(id),
 season_id uuid NOT NULL REFERENCES fishing_seasons(id), day date NOT NULL,
 species text NOT NULL, weight_g integer NOT NULL CHECK(weight_g>0), points integer NOT NULL CHECK(points BETWEEN 1 AND 201),
 serial integer, captured_at timestamptz NOT NULL,
 PRIMARY KEY(owner_id,request_id)
);
CREATE INDEX IF NOT EXISTS fishing_catches_records ON fishing_catches(species,weight_g DESC);
CREATE TABLE IF NOT EXISTS fishing_limited (
 owner_id uuid NOT NULL REFERENCES fishing_profiles(owner_id), season_id uuid NOT NULL REFERENCES fishing_seasons(id),
 species text NOT NULL, event_day date NOT NULL, serial integer NOT NULL CHECK(serial>0),
 total integer NOT NULL CHECK(total>=serial), captured_at timestamptz NOT NULL,
 PRIMARY KEY(owner_id,season_id,species), UNIQUE(species,event_day,serial),
 FOREIGN KEY(species,event_day) REFERENCES fishing_days(species,event_day)
);
CREATE TABLE IF NOT EXISTS fishing_scores (
 owner_id uuid NOT NULL REFERENCES fishing_profiles(owner_id), season_id uuid NOT NULL REFERENCES fishing_seasons(id),
 points integer NOT NULL DEFAULT 0 CHECK(points BETWEEN 0 AND 1240),
 updated_at timestamptz NOT NULL, PRIMARY KEY(owner_id,season_id)
);
CREATE INDEX IF NOT EXISTS fishing_scores_rank ON fishing_scores(season_id,points DESC,updated_at);
-- No direct PostgREST writes or reads by normal users. Backend table owner bypasses
-- RLS (as in the existing Cloud backend); never use anon/authenticated as backend role.
ALTER TABLE fishing_seasons ENABLE ROW LEVEL SECURITY;
ALTER TABLE fishing_profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE fishing_days ENABLE ROW LEVEL SECURITY;
ALTER TABLE fishing_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE fishing_sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE fishing_daily ENABLE ROW LEVEL SECURITY;
ALTER TABLE fishing_catches ENABLE ROW LEVEL SECURITY;
ALTER TABLE fishing_limited ENABLE ROW LEVEL SECURITY;
ALTER TABLE fishing_scores ENABLE ROW LEVEL SECURITY;
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname='anon') THEN
    REVOKE ALL ON fishing_seasons,fishing_profiles,fishing_days,fishing_events,fishing_sessions,fishing_daily,fishing_catches,fishing_limited,fishing_scores FROM anon;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname='authenticated') THEN
    REVOKE ALL ON fishing_seasons,fishing_profiles,fishing_days,fishing_events,fishing_sessions,fishing_daily,fishing_catches,fishing_limited,fishing_scores FROM authenticated;
  END IF;
END $$;
