-- Separate linked-billing credentials from commerce and ordinary provider API keys.
-- Profile mappings are provisioned by an authorized operator, never by a public caller.
CREATE TABLE IF NOT EXISTS claude_billing_profiles (
  owner_id uuid PRIMARY KEY REFERENCES accounts(account_id) ON DELETE RESTRICT,
  profile_id text NOT NULL UNIQUE CHECK (profile_id ~ '^uprof_[A-Za-z0-9]+$'),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (owner_id, profile_id)
);
CREATE TABLE IF NOT EXISTS claude_billing_attempts (
  state_hash text PRIMARY KEY CHECK (state_hash ~ '^[0-9a-f]{64}$'),
  owner_id uuid NOT NULL,
  profile_id text NOT NULL,
  expires_at timestamptz NOT NULL,
  sealed text NOT NULL CHECK (octet_length(sealed) <= 131072),
  FOREIGN KEY (owner_id, profile_id) REFERENCES claude_billing_profiles(owner_id, profile_id) ON DELETE RESTRICT
);
CREATE INDEX IF NOT EXISTS claude_billing_attempt_owner_expiry ON claude_billing_attempts(owner_id, expires_at);
CREATE INDEX IF NOT EXISTS claude_billing_attempt_expiry ON claude_billing_attempts(expires_at);
CREATE TABLE IF NOT EXISTS claude_billing_connections (
  owner_id uuid PRIMARY KEY,
  profile_id text NOT NULL,
  sealed text NOT NULL CHECK (octet_length(sealed) <= 131072),
  updated_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (owner_id, profile_id) REFERENCES claude_billing_profiles(owner_id, profile_id) ON DELETE RESTRICT
);
REVOKE ALL ON claude_billing_profiles, claude_billing_attempts, claude_billing_connections FROM PUBLIC, tomni_backup, tomni_runtime;
GRANT SELECT ON claude_billing_profiles TO tomni_runtime;
GRANT SELECT, INSERT, DELETE ON claude_billing_attempts TO tomni_runtime;
GRANT SELECT, INSERT, UPDATE, DELETE ON claude_billing_connections TO tomni_runtime;
GRANT SELECT, INSERT, UPDATE, DELETE ON claude_billing_profiles, claude_billing_attempts, claude_billing_connections TO tomni_migration;
