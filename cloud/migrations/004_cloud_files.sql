CREATE TABLE IF NOT EXISTS hub_cloud_files (
 id uuid PRIMARY KEY,
 owner_id uuid NOT NULL,
 name text NOT NULL CHECK(char_length(name) BETWEEN 1 AND 160),
 mime text NOT NULL,
 bytes bytea NOT NULL CHECK(octet_length(bytes) BETWEEN 1 AND 1048576),
 sha256 text NOT NULL CHECK(char_length(sha256)=64),
 created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS hub_cloud_files_owner ON hub_cloud_files(owner_id,created_at DESC);
ALTER TABLE hub_cloud_files ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON hub_cloud_files FROM PUBLIC;
