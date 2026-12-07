-- BẢN NHÁP — CHƯA KIỂM CHỨNG TRÊN POSTGRESQL THẬT, chờ Docker
-- Roll back only migration 022, after taking a verified backup.
-- Run before 021_job_stream-rollback.sql and 020_reminder_cancel-rollback.sql.
-- Destructive: drops partial_result and provider values. Restores the pre-022
-- device platform constraint (desktop, ios, web). Android rows block rollback.
-- Preflight the pre-migration catalog: IF NOT EXISTS / CREATE OR REPLACE cannot
-- prove these columns/functions were first introduced by 022; do not drop any
-- object that existed before 022. Dedicated schema owner only; never production.

BEGIN;
SET LOCAL lock_timeout = '3s';
SET LOCAL search_path TO tomny_cloud, pg_catalog;

-- Fail before changing anything if data cannot satisfy the old constraint.
DO $rollback_preflight$
BEGIN
  IF to_regclass('hub_devices') IS NOT NULL THEN
    IF EXISTS (
      SELECT 1
      FROM hub_devices
      WHERE platform NOT IN ('desktop', 'ios', 'web')
    ) THEN
      RAISE EXCEPTION
        'Rollback 022 blocked: hub_devices contains platform values outside the pre-022 constraint (desktop, ios, web)';
    END IF;
          END IF;
  END IF;
END
$rollback_preflight$;

-- Remove the partial-stream trigger before its function and referenced column.
DO $drop_partial_trigger$
BEGIN
  IF to_regclass('hub_cloud_jobs') IS NOT NULL THEN
    EXECUTE 'DROP TRIGGER IF EXISTS hub_job_partial_stream_change ON hub_cloud_jobs';
        END IF;
END
$drop_partial_trigger$;
DROP FUNCTION IF EXISTS hub_assign_partial_stream_seq();

-- Restore the exact platform set established by cloud/migrations/001_devices.sql.
ALTER TABLE IF EXISTS hub_devices
  DROP CONSTRAINT IF EXISTS hub_devices_platform_check;

DO $restore_platform_constraint$
BEGIN
  IF to_regclass('hub_devices') IS NOT NULL
     AND NOT EXISTS (
       SELECT 1
       FROM pg_constraint
       WHERE conrelid = to_regclass('hub_devices')
         AND conname = 'hub_devices_platform_check'
     ) THEN
    ALTER TABLE hub_devices
      ADD CONSTRAINT hub_devices_platform_check
      CHECK (platform IN ('desktop', 'ios', 'web'));
        END IF;
END
$restore_platform_constraint$;

-- These columns were introduced by migration 022.
ALTER TABLE IF EXISTS hub_push_devices
  DROP COLUMN IF EXISTS provider;
ALTER TABLE IF EXISTS hub_cloud_jobs
  DROP COLUMN IF EXISTS partial_result;

COMMIT;
