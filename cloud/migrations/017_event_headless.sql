ALTER TABLE hub_cloud_jobs ADD COLUMN IF NOT EXISTS dispatch_mode text NOT NULL DEFAULT 'polling' CHECK(dispatch_mode IN ('polling','event'));
ALTER TABLE hub_cloud_jobs ADD COLUMN IF NOT EXISTS execution_fingerprint text;
ALTER TABLE hub_cloud_jobs ADD COLUMN IF NOT EXISTS runtime_elapsed_ms integer CHECK(runtime_elapsed_ms>=0);
ALTER TABLE hub_cloud_jobs ADD COLUMN IF NOT EXISTS input_tokens integer CHECK(input_tokens>=0);
ALTER TABLE hub_cloud_jobs ADD COLUMN IF NOT EXISTS output_tokens integer CHECK(output_tokens>=0);
CREATE INDEX IF NOT EXISTS hub_cloud_jobs_event_owner ON hub_cloud_jobs(owner_id,created_at DESC) WHERE dispatch_mode='event';
