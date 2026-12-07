CREATE TABLE IF NOT EXISTS hub_devices (
 id uuid PRIMARY KEY,
 owner_id uuid NOT NULL,
 name text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 100),
 platform text NOT NULL CHECK (platform IN ('desktop','ios','web')),
 credential_hash text NOT NULL UNIQUE,
 created_at timestamptz NOT NULL DEFAULT now(),
 last_seen_at timestamptz,
 revoked_at timestamptz
);
CREATE INDEX IF NOT EXISTS hub_devices_owner ON hub_devices(owner_id, created_at);
CREATE TABLE IF NOT EXISTS hub_device_audit (
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 owner_id uuid NOT NULL,
 device_id uuid NOT NULL REFERENCES hub_devices(id),
 event text NOT NULL CHECK(event IN ('enrolled','revoked')),
 created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE hub_devices ENABLE ROW LEVEL SECURITY;
ALTER TABLE hub_device_audit ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON hub_devices, hub_device_audit FROM PUBLIC;
