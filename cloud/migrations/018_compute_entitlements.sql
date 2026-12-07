-- Operator-managed versioned plans. No prices or trial minutes are seeded here.
CREATE TABLE IF NOT EXISTS hub_compute_plans (
 id text PRIMARY KEY CHECK(length(id) BETWEEN 1 AND 80),
 monthly_compute_seconds integer NOT NULL CHECK(monthly_compute_seconds BETWEEN 0 AND 2678400),
 trial_compute_seconds integer NOT NULL CHECK(trial_compute_seconds BETWEEN 0 AND 86400),
 trial_days integer NOT NULL CHECK(trial_days BETWEEN 1 AND 365),
 max_task_seconds integer NOT NULL CHECK(max_task_seconds BETWEEN 10 AND 125),
 max_concurrent_tasks integer NOT NULL CHECK(max_concurrent_tasks BETWEEN 1 AND 10)
);
CREATE TABLE IF NOT EXISTS hub_compute_grants (
 id uuid PRIMARY KEY, owner_id uuid NOT NULL,
 plan_id text NOT NULL REFERENCES hub_compute_plans(id),
 kind text NOT NULL CHECK(kind IN ('trial','subscription')),
 starts_at timestamptz NOT NULL, ends_at timestamptz NOT NULL CHECK(ends_at>starts_at),
 seconds integer NOT NULL CHECK(seconds>0),
 max_task_seconds integer NOT NULL CHECK(max_task_seconds BETWEEN 10 AND 125),
 max_concurrent_tasks integer NOT NULL CHECK(max_concurrent_tasks BETWEEN 1 AND 10)
);
CREATE UNIQUE INDEX IF NOT EXISTS hub_compute_one_trial ON hub_compute_grants(owner_id) WHERE kind='trial';
CREATE UNIQUE INDEX IF NOT EXISTS hub_compute_subscription_period ON hub_compute_grants(owner_id,starts_at) WHERE kind='subscription';
CREATE INDEX IF NOT EXISTS hub_compute_grants_owner ON hub_compute_grants(owner_id,ends_at);
-- Retain usage when a user deletes chat/job history. Never cascade billing history.
CREATE TABLE IF NOT EXISTS hub_compute_holds (
 job_id uuid PRIMARY KEY, grant_id uuid NOT NULL REFERENCES hub_compute_grants(id),
 owner_id uuid NOT NULL, reserved_seconds integer NOT NULL CHECK(reserved_seconds BETWEEN 10 AND 125),
 charged_seconds integer CHECK(charged_seconds BETWEEN 0 AND reserved_seconds),
 state text NOT NULL CHECK(state IN ('held','settled','uncertain')),
 created_at timestamptz NOT NULL DEFAULT now(), finished_at timestamptz,
 CHECK((state='held' AND charged_seconds IS NULL) OR (state<>'held' AND charged_seconds IS NOT NULL))
);
CREATE INDEX IF NOT EXISTS hub_compute_holds_grant ON hub_compute_holds(grant_id,state);
ALTER TABLE hub_compute_plans ENABLE ROW LEVEL SECURITY;
ALTER TABLE hub_compute_grants ENABLE ROW LEVEL SECURITY;
ALTER TABLE hub_compute_holds ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON hub_compute_plans,hub_compute_grants,hub_compute_holds FROM PUBLIC;
