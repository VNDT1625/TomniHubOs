-- Authority database only, alongside 014_credit_authority.sql.
CREATE TABLE IF NOT EXISTS hub_compute_admissions (
 reservation_id text PRIMARY KEY REFERENCES hub_credit_holds(reservation_id),
 owner_id uuid NOT NULL,
 target_id text NOT NULL,
 rate_version text NOT NULL,
 maximum_minor bigint NOT NULL CHECK(maximum_minor>0),
 budget_day date NOT NULL DEFAULT ((now() AT TIME ZONE 'UTC')::date),
 deadline_at timestamptz NOT NULL,
 state text NOT NULL CHECK(state IN ('admitted','provider_stopped')),
 created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS hub_compute_admissions_day ON hub_compute_admissions(budget_day);
ALTER TABLE hub_compute_admissions ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON hub_compute_admissions FROM PUBLIC;
