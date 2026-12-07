CREATE TABLE IF NOT EXISTS hub_oauth_pending (
 state_hash text PRIMARY KEY,
 owner_id uuid NOT NULL,
 connector_id text NOT NULL,
 verifier_box text NOT NULL,
 expires_at timestamptz NOT NULL
);
CREATE INDEX IF NOT EXISTS hub_oauth_pending_owner ON hub_oauth_pending(owner_id);
CREATE TABLE IF NOT EXISTS hub_oauth_connections (
 owner_id uuid NOT NULL,
 connector_id text NOT NULL,
 token_box text NOT NULL,
 expires_at timestamptz NOT NULL,
 updated_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(owner_id,connector_id)
);
ALTER TABLE hub_oauth_pending ENABLE ROW LEVEL SECURITY;
ALTER TABLE hub_oauth_connections ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON hub_oauth_pending,hub_oauth_connections FROM PUBLIC;
