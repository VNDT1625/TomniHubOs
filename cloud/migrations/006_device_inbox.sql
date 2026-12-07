ALTER TABLE hub_tasks ADD COLUMN IF NOT EXISTS delivered_at timestamptz;
ALTER TABLE hub_tasks ADD COLUMN IF NOT EXISTS result text;
ALTER TABLE hub_tasks ADD COLUMN IF NOT EXISTS request_id uuid;
CREATE UNIQUE INDEX IF NOT EXISTS hub_tasks_request ON hub_tasks(owner_id,request_id) WHERE request_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS hub_tasks_inbox ON hub_tasks(device_id,state,created_at);
ALTER TABLE hub_tasks DROP CONSTRAINT IF EXISTS hub_tasks_state_check;
ALTER TABLE hub_tasks ADD CONSTRAINT hub_tasks_state_check CHECK(state IN ('queued','accepted','cancelled','completed','declined'));
