-- Authority-owned ledger; never grant direct access to client roles.
CREATE TABLE IF NOT EXISTS hub_credit_accounts (
 owner_id uuid PRIMARY KEY,
 available_minor bigint NOT NULL DEFAULT 0 CHECK(available_minor BETWEEN 0 AND 9007199254740991),
 reserved_minor bigint NOT NULL DEFAULT 0 CHECK(reserved_minor BETWEEN 0 AND 9007199254740991)
);
CREATE TABLE IF NOT EXISTS hub_credit_events (
 event_id text PRIMARY KEY,
 owner_id uuid NOT NULL REFERENCES hub_credit_accounts(owner_id),
 kind text NOT NULL CHECK(kind IN ('grant','reserve','settle')),
 amount_minor bigint NOT NULL CHECK(amount_minor BETWEEN 0 AND 9007199254740991),
 reference_id text NOT NULL,
 created_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS hub_credit_grant_reference ON hub_credit_events(reference_id) WHERE kind='grant';
CREATE TABLE IF NOT EXISTS hub_credit_holds (
 reservation_id text PRIMARY KEY,
 owner_id uuid NOT NULL REFERENCES hub_credit_accounts(owner_id),
 quote_id text UNIQUE NOT NULL,
 maximum_minor bigint NOT NULL CHECK(maximum_minor BETWEEN 1 AND 9007199254740991),
 state text NOT NULL CHECK(state IN ('reserved','settled')),
 charged_minor bigint CHECK(charged_minor BETWEEN 0 AND maximum_minor)
);
ALTER TABLE hub_credit_accounts ENABLE ROW LEVEL SECURITY;
ALTER TABLE hub_credit_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE hub_credit_holds ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON hub_credit_accounts,hub_credit_events,hub_credit_holds FROM PUBLIC;
