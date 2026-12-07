CREATE TABLE IF NOT EXISTS hub_push_devices (
 device_id uuid PRIMARY KEY REFERENCES hub_devices(id),
 owner_id uuid NOT NULL,
 push_token text UNIQUE NOT NULL,
 enabled_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS hub_push_deliveries (
 notification_id uuid NOT NULL REFERENCES hub_notifications(id) ON DELETE CASCADE,
 device_id uuid NOT NULL REFERENCES hub_devices(id),
 state text NOT NULL CHECK(state IN ('claimed','submitted','uncertain','rejected')),
 created_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(notification_id,device_id)
);
ALTER TABLE hub_push_devices ENABLE ROW LEVEL SECURITY;
ALTER TABLE hub_push_deliveries ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON hub_push_devices,hub_push_deliveries FROM PUBLIC;
