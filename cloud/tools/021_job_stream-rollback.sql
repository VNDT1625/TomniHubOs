-- BẢN NHÁP — CHƯA KIỂM CHỨNG TRÊN POSTGRESQL THẬT, chờ Docker
-- Roll back only migration 021, after migration 022 has been rolled back.
-- Run before 020_reminder_cancel-rollback.sql.
-- Destructive: removes persisted stream sequence values and the sequence itself.
-- Preflight the pre-migration catalog: IF NOT EXISTS / CREATE OR REPLACE cannot
-- prove these columns/functions were first introduced by 021; do not drop any
-- object that existed before 021. Dedicated schema owner only; never production.

BEGIN;
SET LOCAL lock_timeout = '3s';
SET LOCAL search_path TO tomny_cloud, pg_catalog;

-- Remove triggers before dropping the shared sequence allocator function.
DO $drop_stream_triggers$
BEGIN
  IF to_regclass('hub_job_cancel_requests') IS NOT NULL THEN
    EXECUTE 'DROP TRIGGER IF EXISTS hub_cancel_stream_change ON hub_job_cancel_requests';
  END IF;
  IF to_regclass('hub_cloud_jobs') IS NOT NULL THEN
    EXECUTE 'DROP TRIGGER IF EXISTS hub_job_stream_change ON hub_cloud_jobs';
          END IF;
END
$drop_stream_triggers$;

DROP INDEX IF EXISTS hub_job_stream_lookup;
DROP FUNCTION IF EXISTS hub_assign_job_stream_seq();

-- Remove only the columns introduced by migration 021.
ALTER TABLE IF EXISTS hub_job_cancel_requests
  DROP COLUMN IF EXISTS stream_seq;
ALTER TABLE IF EXISTS hub_cloud_jobs
  DROP COLUMN IF EXISTS stream_seq;

-- The allocator function and its triggers are now gone.
DROP SEQUENCE IF EXISTS hub_job_stream_seq;

COMMIT;
