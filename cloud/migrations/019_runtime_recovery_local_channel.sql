-- Phase 2/4: opt-in local task transport and durable runtime receipts.
-- Install into dedicated schema via reviewed migration owner only. No PUBLIC access.
CREATE TABLE IF NOT EXISTS hub_local_agent_channels (
 id uuid PRIMARY KEY, owner_id uuid NOT NULL, device_id uuid NOT NULL REFERENCES hub_devices(id),
 session_id uuid NOT NULL, credential_hash text NOT NULL UNIQUE CHECK(length(credential_hash)=64),
 expires_at timestamptz NOT NULL, revoked_at timestamptz, created_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS hub_local_agent_channel_active ON hub_local_agent_channels(device_id) WHERE revoked_at IS NULL;
CREATE TABLE IF NOT EXISTS hub_local_agent_jobs (
 id uuid PRIMARY KEY, owner_id uuid NOT NULL, channel_id uuid NOT NULL REFERENCES hub_local_agent_channels(id),
 request_id uuid NOT NULL, conversation_id uuid NOT NULL, prompt text NOT NULL CHECK(char_length(prompt) BETWEEN 1 AND 4000),
 state text NOT NULL CHECK(state IN ('queued','running','completed','denied','uncertain','cancelled')),
 result text CHECK(char_length(result)<=16000), created_at timestamptz NOT NULL DEFAULT now(), started_at timestamptz, finished_at timestamptz,
 UNIQUE(owner_id,request_id)
);
CREATE UNIQUE INDEX IF NOT EXISTS hub_local_agent_one_active ON hub_local_agent_jobs(channel_id) WHERE state IN ('queued','running');
CREATE TABLE IF NOT EXISTS hub_local_agent_audit (
 id uuid PRIMARY KEY, owner_id uuid NOT NULL, channel_id uuid NOT NULL REFERENCES hub_local_agent_channels(id),
 job_id uuid REFERENCES hub_local_agent_jobs(id), event text NOT NULL CHECK(event IN ('enabled','disabled','queued','claimed','completed','denied','uncertain','cancelled')),
 created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS hub_runtime_receipts (
 job_id uuid PRIMARY KEY REFERENCES hub_cloud_jobs(id) ON DELETE CASCADE, owner_id uuid NOT NULL,
 execution_fingerprint text NOT NULL, state text NOT NULL CHECK(state IN ('completed','uncertain')),
 result text CHECK(char_length(result)<=131072), elapsed_ms int NOT NULL CHECK(elapsed_ms>=0),
 charged_elapsed_ms int CHECK(charged_elapsed_ms>=0 AND charged_elapsed_ms<=180000),
 input_tokens int CHECK(input_tokens>=0), output_tokens int CHECK(output_tokens>=0),
 created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE hub_local_agent_channels ENABLE ROW LEVEL SECURITY;
ALTER TABLE hub_local_agent_jobs ENABLE ROW LEVEL SECURITY;
ALTER TABLE hub_local_agent_audit ENABLE ROW LEVEL SECURITY;
ALTER TABLE hub_runtime_receipts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON hub_local_agent_channels,hub_local_agent_jobs,hub_local_agent_audit,hub_runtime_receipts FROM PUBLIC;
