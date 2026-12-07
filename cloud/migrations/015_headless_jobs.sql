-- The existing job queue is shared with text jobs. No new wallet or billing path.
ALTER TABLE hub_cloud_jobs DROP CONSTRAINT IF EXISTS hub_cloud_jobs_kind_check;
ALTER TABLE hub_cloud_jobs ADD CONSTRAINT hub_cloud_jobs_kind_check CHECK(kind IN ('reminder','text','headless'));
ALTER TABLE hub_cloud_jobs ADD COLUMN IF NOT EXISTS conversation_id uuid;
CREATE INDEX IF NOT EXISTS hub_headless_conversation ON hub_cloud_jobs(owner_id,conversation_id,created_at DESC) WHERE kind='headless';
