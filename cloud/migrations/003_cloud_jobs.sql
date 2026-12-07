CREATE TABLE IF NOT EXISTS hub_cloud_jobs (
 id uuid PRIMARY KEY,
 owner_id uuid NOT NULL,
 request_id uuid NOT NULL,
 kind text NOT NULL CHECK(kind IN ('reminder','text')),
 prompt text NOT NULL CHECK(char_length(prompt) BETWEEN 1 AND 4000),
 model text,
 state text NOT NULL CHECK(state IN ('queued','running','completed','failed','cancelled','uncertain')),
 due_at timestamptz NOT NULL,
 started_at timestamptz,
 finished_at timestamptz,
 result text,
 created_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE(owner_id,request_id)
);
CREATE INDEX IF NOT EXISTS hub_cloud_jobs_queue ON hub_cloud_jobs(state,due_at);
CREATE INDEX IF NOT EXISTS hub_cloud_jobs_owner ON hub_cloud_jobs(owner_id,created_at DESC);
CREATE TABLE IF NOT EXISTS hub_cloud_usage (
 day date PRIMARY KEY,
 calls integer NOT NULL CHECK(calls>=0)
);
CREATE TABLE IF NOT EXISTS hub_notifications (
 id uuid PRIMARY KEY,
 owner_id uuid NOT NULL,
 job_id uuid REFERENCES hub_cloud_jobs(id) ON DELETE CASCADE,
 message text NOT NULL,
 created_at timestamptz NOT NULL DEFAULT now(),
 read_at timestamptz,
 UNIQUE(job_id)
);
CREATE INDEX IF NOT EXISTS hub_notifications_owner ON hub_notifications(owner_id,created_at DESC);
ALTER TABLE hub_cloud_jobs ENABLE ROW LEVEL SECURITY;
ALTER TABLE hub_cloud_usage ENABLE ROW LEVEL SECURITY;
ALTER TABLE hub_notifications ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON hub_cloud_jobs,hub_cloud_usage,hub_notifications FROM PUBLIC;
