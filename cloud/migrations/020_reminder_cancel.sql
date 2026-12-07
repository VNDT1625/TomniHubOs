-- Additive migration; apply as dedicated schema owner before new API/worker.
ALTER TABLE hub_schedules ADD COLUMN IF NOT EXISTS request_id uuid;
ALTER TABLE hub_schedules ADD COLUMN IF NOT EXISTS request_fingerprint text;
ALTER TABLE hub_schedules ADD COLUMN IF NOT EXISTS deleted_at timestamptz;
CREATE UNIQUE INDEX IF NOT EXISTS hub_schedule_request ON hub_schedules(owner_id,request_id) WHERE request_id IS NOT NULL;
CREATE TABLE IF NOT EXISTS hub_job_cancel_requests (
 job_id uuid PRIMARY KEY REFERENCES hub_cloud_jobs(id) ON DELETE CASCADE,
 owner_id uuid NOT NULL,
 requested_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE hub_job_cancel_requests ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON hub_job_cancel_requests FROM PUBLIC;
