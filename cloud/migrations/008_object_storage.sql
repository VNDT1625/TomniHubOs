CREATE TABLE IF NOT EXISTS hub_objects (
 id uuid PRIMARY KEY,
 owner_id uuid NOT NULL,
 request_id uuid NOT NULL,
 name text NOT NULL CHECK(char_length(name) BETWEEN 1 AND 160),
 size integer NOT NULL CHECK(size BETWEEN 1 AND 16777216),
 sha256 text NOT NULL CHECK(sha256 ~ '^[a-f0-9]{64}$'),
 state text NOT NULL CHECK(state IN ('pending','ready')),
 created_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE(owner_id,request_id)
);
CREATE INDEX IF NOT EXISTS hub_objects_owner ON hub_objects(owner_id,created_at DESC);
ALTER TABLE hub_objects ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON hub_objects FROM PUBLIC;
