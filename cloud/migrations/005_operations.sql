CREATE TABLE IF NOT EXISTS hub_worker_status (
 id uuid PRIMARY KEY,
 last_seen_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS hub_schedules (
 id uuid PRIMARY KEY,
 owner_id uuid NOT NULL,
 message text NOT NULL CHECK(char_length(message) BETWEEN 1 AND 4000),
 interval_minutes integer NOT NULL CHECK(interval_minutes BETWEEN 15 AND 43200),
 next_at timestamptz NOT NULL,
 enabled boolean NOT NULL DEFAULT true,
 created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS hub_schedules_due ON hub_schedules(enabled,next_at);
CREATE INDEX IF NOT EXISTS hub_schedules_owner ON hub_schedules(owner_id);
ALTER TABLE hub_schedules ENABLE ROW LEVEL SECURITY;
ALTER TABLE hub_worker_status ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON hub_schedules,hub_worker_status FROM PUBLIC;
ALTER TABLE hub_workspace_records DROP CONSTRAINT IF EXISTS hub_workspace_records_kind_check;
ALTER TABLE hub_workspace_records ADD CONSTRAINT hub_workspace_records_kind_check
 CHECK(kind IN ('chat','note','settings','harness','memory','knowledge','skill'));
