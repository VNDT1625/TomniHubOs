CREATE TABLE IF NOT EXISTS hub_workflows (
 id uuid PRIMARY KEY,
 owner_id uuid NOT NULL,
 request_id uuid NOT NULL,
 title text NOT NULL,
 definition jsonb NOT NULL,
 model text NOT NULL,
 state text NOT NULL CHECK(state IN ('active','completed','failed','cancelled')),
 created_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE(owner_id,request_id)
);
CREATE TABLE IF NOT EXISTS hub_workflow_steps (
 workflow_id uuid NOT NULL REFERENCES hub_workflows(id) ON DELETE CASCADE,
 step_key text NOT NULL,
 job_id uuid REFERENCES hub_cloud_jobs(id) ON DELETE SET NULL,
 state text NOT NULL CHECK(state IN ('waiting','queued','completed','failed','skipped')),
 result text,
 PRIMARY KEY(workflow_id,step_key)
);
CREATE INDEX IF NOT EXISTS hub_workflows_active ON hub_workflows(state,created_at);
ALTER TABLE hub_workflows ENABLE ROW LEVEL SECURITY;
ALTER TABLE hub_workflow_steps ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON hub_workflows,hub_workflow_steps FROM PUBLIC;
ALTER TABLE hub_workflows ADD COLUMN IF NOT EXISTS last_checked_at timestamptz;
