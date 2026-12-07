CREATE TABLE IF NOT EXISTS hub_workspace_records (
 owner_id uuid NOT NULL,
 kind text NOT NULL CHECK(kind IN ('chat','note','settings','harness')),
 record_id uuid NOT NULL,
 revision integer NOT NULL CHECK(revision>0),
 content jsonb NOT NULL,
 updated_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(owner_id,kind,record_id)
);
CREATE TABLE IF NOT EXISTS hub_tasks (
 id uuid PRIMARY KEY,
 owner_id uuid NOT NULL,
 title text NOT NULL CHECK(char_length(title) BETWEEN 1 AND 200),
 device_id uuid REFERENCES hub_devices(id),
 state text NOT NULL CHECK(state IN ('queued','cancelled','completed')),
 created_at timestamptz NOT NULL DEFAULT now(),
 updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS hub_tasks_owner ON hub_tasks(owner_id,created_at DESC);
ALTER TABLE hub_workspace_records ENABLE ROW LEVEL SECURITY;
ALTER TABLE hub_tasks ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON hub_workspace_records,hub_tasks FROM PUBLIC;
