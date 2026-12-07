CREATE TABLE IF NOT EXISTS hub_connectors (
 owner_id uuid NOT NULL,
 provider text NOT NULL CHECK(provider IN ('github')),
 encrypted_credential text NOT NULL,
 account_login text NOT NULL,
 connected_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(owner_id,provider)
);
ALTER TABLE hub_connectors ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON hub_connectors FROM PUBLIC;
