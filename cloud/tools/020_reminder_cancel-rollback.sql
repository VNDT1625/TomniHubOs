-- BẢN NHÁP — CHƯA KIỂM CHỨNG TRÊN POSTGRESQL THẬT, chờ Docker
-- Roll back only migration 020, after migrations 022 and 021 have been rolled back.
-- Destructive: removes schedule request metadata and all rows in
-- hub_job_cancel_requests. Do not use if post-migration data must be retained.
-- Preflight the pre-migration catalog: IF NOT EXISTS cannot prove these objects
-- were first introduced by 020; do not drop any object that existed before 020.
-- Dedicated schema owner only; never production.

BEGIN;
SET LOCAL lock_timeout = '3s';
SET LOCAL search_path TO tomny_cloud, pg_catalog;

-- Remove the index before the columns it references.
DROP INDEX IF EXISTS hub_schedule_request;

-- This table and its RLS/revoke state were created by migration 020.
-- No CASCADE: unexpected dependent objects must stop the rollback for review.
DROP TABLE IF EXISTS hub_job_cancel_requests;

ALTER TABLE IF EXISTS hub_schedules
  DROP COLUMN IF EXISTS deleted_at;
ALTER TABLE IF EXISTS hub_schedules
  DROP COLUMN IF EXISTS request_fingerprint;
ALTER TABLE IF EXISTS hub_schedules
  DROP COLUMN IF EXISTS request_id;

COMMIT;
