-- Store app sync v2: account app list as an intent record with tombstones.
-- Source: docs/platform/store-app-sync-design.md sections 4.1, 5, 8 (task T1).
--
-- Extends public.user_package_library and adds public.user_package_onboarding.
-- Owner-only RLS. Clients cannot write updated_at or removed_at (column grants and
-- trigger). Legacy direct writes stay until the Q10 minimum-version gate. The
-- retention function is defined but NOT scheduled.
--
-- NOT applied to any Supabase project. Apply to a branch first, then run the RLS
-- matrix and advisors (design section 12) before any live rollout.

-- 1. Enum types. CREATE TYPE has no IF NOT EXISTS, so duplicates are ignored.
DO $$
BEGIN
  CREATE TYPE public.user_package_state AS ENUM ('installed', 'removed');
EXCEPTION
  WHEN duplicate_object THEN NULL;
END
$$;

DO $$
BEGIN
  CREATE TYPE public.package_trust_tier AS ENUM ('signed-store', 'signed-first-party');
EXCEPTION
  WHEN duplicate_object THEN NULL;
END
$$;

DO $$
BEGIN
  CREATE TYPE public.package_entitlement AS ENUM ('free', 'sponsored', 'paid');
EXCEPTION
  WHEN duplicate_object THEN NULL;
END
$$;

DO $$
BEGIN
  CREATE TYPE public.package_onboarding_decision AS ENUM ('installed', 'skipped');
EXCEPTION
  WHEN duplicate_object THEN NULL;
END
$$;

-- 2. New columns. Nullable first so legacy rows can be backfilled, then tightened.
ALTER TABLE public.user_package_library
  ADD COLUMN IF NOT EXISTS state public.user_package_state NOT NULL DEFAULT 'installed',
  ADD COLUMN IF NOT EXISTS installed_version text,
  ADD COLUMN IF NOT EXISTS trust public.package_trust_tier NOT NULL DEFAULT 'signed-store',
  ADD COLUMN IF NOT EXISTS entitlement public.package_entitlement NOT NULL DEFAULT 'free',
  ADD COLUMN IF NOT EXISTS intent_at timestamptz,
  ADD COLUMN IF NOT EXISTS device_id uuid,
  ADD COLUMN IF NOT EXISTS removed_at timestamptz,
  ADD COLUMN IF NOT EXISTS updated_at timestamptz;

-- Backfill is idempotent: it only fills NULLs, so re-running never moves a real intent time.
UPDATE public.user_package_library
SET intent_at = COALESCE(intent_at, created_at),
    updated_at = COALESCE(updated_at, created_at),
    device_id = COALESCE(device_id, '00000000-0000-0000-0000-000000000000'::uuid)
WHERE intent_at IS NULL OR updated_at IS NULL OR device_id IS NULL;

ALTER TABLE public.user_package_library
  ALTER COLUMN intent_at SET DEFAULT now(),
  ALTER COLUMN intent_at SET NOT NULL,
  ALTER COLUMN device_id SET DEFAULT '00000000-0000-0000-0000-000000000000'::uuid,
  ALTER COLUMN device_id SET NOT NULL,
  ALTER COLUMN updated_at SET DEFAULT now(),
  ALTER COLUMN updated_at SET NOT NULL;

-- 3. Constraints. A tombstone has removed_at; an installed row does not.
ALTER TABLE public.user_package_library
  DROP CONSTRAINT IF EXISTS user_package_library_tombstone_check;
ALTER TABLE public.user_package_library
  ADD CONSTRAINT user_package_library_tombstone_check
  CHECK ((state = 'removed') = (removed_at IS NOT NULL));

ALTER TABLE public.user_package_library
  DROP CONSTRAINT IF EXISTS user_package_library_installed_version_check;
ALTER TABLE public.user_package_library
  ADD CONSTRAINT user_package_library_installed_version_check
  CHECK (
    installed_version IS NULL
    OR (
      length(installed_version) <= 64
      AND installed_version ~ '^(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)(-[0-9A-Za-z.-]+)?(\+[0-9A-Za-z.-]+)?$'
    )
  );

CREATE INDEX IF NOT EXISTS user_package_library_tombstone_idx
  ON public.user_package_library (removed_at)
  WHERE state = 'removed';

-- 4. Trigger functions. Server clock only; clients cannot set these values.
CREATE OR REPLACE FUNCTION public.package_library_stamp_row()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  NEW.updated_at := now();
  IF NEW.state = 'removed' THEN
    NEW.removed_at := now();
    IF TG_OP = 'UPDATE' THEN
      -- Keep the original tombstone time across repeated writes.
      IF OLD.removed_at IS NOT NULL THEN
        NEW.removed_at := OLD.removed_at;
      END IF;
    END IF;
  ELSE
    NEW.removed_at := NULL;
  END IF;
  RETURN NEW;
END;
$$;

-- Row cap: at most 500 installed rows per user, enforced for every write path
-- (RPC and legacy direct writes). Tombstones do not count.
CREATE OR REPLACE FUNCTION public.package_library_enforce_cap()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
  v_others integer;
BEGIN
  IF NEW.state <> 'installed' THEN
    RETURN NEW;
  END IF;
  IF TG_OP = 'UPDATE' THEN
    IF OLD.state = 'installed' THEN
      RETURN NEW;
    END IF;
  END IF;
  -- Serialize cap checks per user so two concurrent installs cannot both pass.
  PERFORM pg_advisory_xact_lock(hashtextextended(NEW.user_id::text, 0));
  SELECT count(*) INTO v_others
  FROM public.user_package_library
  WHERE user_id = NEW.user_id
    AND state = 'installed'
    AND package_id <> NEW.package_id;
  IF v_others >= 500 THEN
    RAISE EXCEPTION 'LIBRARY_LIMIT';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS user_package_library_stamp ON public.user_package_library;
CREATE TRIGGER user_package_library_stamp
  BEFORE INSERT OR UPDATE ON public.user_package_library
  FOR EACH ROW EXECUTE FUNCTION public.package_library_stamp_row();

DROP TRIGGER IF EXISTS user_package_library_cap ON public.user_package_library;
CREATE TRIGGER user_package_library_cap
  BEFORE INSERT OR UPDATE ON public.user_package_library
  FOR EACH ROW EXECUTE FUNCTION public.package_library_enforce_cap();

-- 5. Column grants. Clients may not write updated_at or removed_at.
-- created_at keeps its server default. SELECT and DELETE stay table-wide:
-- SELECT for reads, DELETE for legacy clients until Q10.
REVOKE INSERT, UPDATE ON public.user_package_library FROM authenticated;
GRANT INSERT (user_id, package_id, name, state, installed_version, trust, entitlement, intent_at, device_id)
  ON public.user_package_library TO authenticated;
GRANT UPDATE (user_id, package_id, name, state, installed_version, trust, entitlement, intent_at, device_id)
  ON public.user_package_library TO authenticated;

-- 6. Intent RPC. SECURITY INVOKER: RLS and column grants still apply.
-- Last intent wins. A write applies only if intent_at is not older than the stored one.
-- Ties: the larger device_id wins. intent_at outside [now - 90 days, now + 5 minutes]
-- is replaced by now().
CREATE OR REPLACE FUNCTION public.package_library_apply_intent(
  p_package_id text,
  p_name text,
  p_state text,
  p_installed_version text,
  p_trust text,
  p_entitlement text,
  p_intent_at timestamptz,
  p_device_id uuid
)
RETURNS public.user_package_library
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
DECLARE
  v_uid uuid := (SELECT auth.uid());
  v_now timestamptz := now();
  v_intent timestamptz;
  v_stored public.user_package_library;
  v_row public.user_package_library;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'AUTH_REQUIRED' USING ERRCODE = 'insufficient_privilege';
  END IF;

  IF p_package_id IS NULL
     OR length(p_package_id) > 160
     OR p_package_id !~ '^[a-zA-Z0-9][a-zA-Z0-9._-]*$' THEN
    RAISE EXCEPTION 'INVALID_PACKAGE_ID';
  END IF;

  IF p_name IS NULL OR length(p_name) < 1 OR length(p_name) > 160 THEN
    RAISE EXCEPTION 'INVALID_NAME';
  END IF;

  IF p_state IS NULL OR p_state NOT IN ('installed', 'removed') THEN
    RAISE EXCEPTION 'INVALID_STATE';
  END IF;

  IF p_installed_version IS NOT NULL THEN
    IF length(p_installed_version) > 64
       OR p_installed_version !~ '^(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)(-[0-9A-Za-z.-]+)?(\+[0-9A-Za-z.-]+)?$' THEN
      RAISE EXCEPTION 'INVALID_VERSION';
    END IF;
  ELSIF p_state = 'installed' THEN
    RAISE EXCEPTION 'INVALID_VERSION';
  END IF;

  IF p_trust IS NULL OR p_trust NOT IN ('signed-store', 'signed-first-party') THEN
    RAISE EXCEPTION 'INVALID_TRUST';
  END IF;

  IF p_entitlement IS NULL OR p_entitlement NOT IN ('free', 'sponsored', 'paid') THEN
    RAISE EXCEPTION 'INVALID_ENTITLEMENT';
  END IF;

  IF p_device_id IS NULL OR p_device_id = '00000000-0000-0000-0000-000000000000'::uuid THEN
    RAISE EXCEPTION 'INVALID_DEVICE';
  END IF;

  v_intent := CASE
    WHEN p_intent_at IS NOT NULL
      AND p_intent_at >= v_now - interval '90 days'
      AND p_intent_at <= v_now + interval '5 minutes'
    THEN p_intent_at
    ELSE v_now
  END;

  SELECT * INTO v_stored
  FROM public.user_package_library
  WHERE user_id = v_uid AND package_id = p_package_id;

  IF FOUND AND (
    v_stored.intent_at > v_intent
    OR (v_stored.intent_at = v_intent AND v_stored.device_id >= p_device_id)
  ) THEN
    RETURN v_stored;
  END IF;

  INSERT INTO public.user_package_library AS t (
    user_id, package_id, name, state, installed_version, trust, entitlement, intent_at, device_id
  ) VALUES (
    v_uid,
    p_package_id,
    p_name,
    p_state::public.user_package_state,
    p_installed_version,
    p_trust::public.package_trust_tier,
    p_entitlement::public.package_entitlement,
    v_intent,
    p_device_id
  )
  ON CONFLICT (user_id, package_id) DO UPDATE SET
    name = EXCLUDED.name,
    state = EXCLUDED.state,
    installed_version = EXCLUDED.installed_version,
    trust = EXCLUDED.trust,
    entitlement = EXCLUDED.entitlement,
    intent_at = EXCLUDED.intent_at,
    device_id = EXCLUDED.device_id
  RETURNING * INTO v_row;

  RETURN v_row;
END;
$$;

REVOKE ALL ON FUNCTION public.package_library_apply_intent(text, text, text, text, text, text, timestamptz, uuid)
  FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.package_library_apply_intent(text, text, text, text, text, text, timestamptz, uuid)
  TO authenticated;

-- 7. Onboarding. Its only job is to tell a brand-new account from an existing one (G3).
-- decided_at is set by the server default and is not client-writable.
CREATE TABLE IF NOT EXISTS public.user_package_onboarding (
  user_id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  decision public.package_onboarding_decision NOT NULL,
  decided_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.user_package_onboarding ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.user_package_onboarding FROM anon, authenticated;
GRANT SELECT ON public.user_package_onboarding TO authenticated;
GRANT INSERT (user_id, decision) ON public.user_package_onboarding TO authenticated;
GRANT UPDATE (decision) ON public.user_package_onboarding TO authenticated;

DROP POLICY IF EXISTS "package_onboarding_owner_select" ON public.user_package_onboarding;
CREATE POLICY "package_onboarding_owner_select" ON public.user_package_onboarding
  FOR SELECT TO authenticated USING ((select auth.uid()) = user_id);

DROP POLICY IF EXISTS "package_onboarding_owner_insert" ON public.user_package_onboarding;
CREATE POLICY "package_onboarding_owner_insert" ON public.user_package_onboarding
  FOR INSERT TO authenticated WITH CHECK ((select auth.uid()) = user_id);

DROP POLICY IF EXISTS "package_onboarding_owner_update" ON public.user_package_onboarding;
CREATE POLICY "package_onboarding_owner_update" ON public.user_package_onboarding
  FOR UPDATE TO authenticated
  USING ((select auth.uid()) = user_id)
  WITH CHECK ((select auth.uid()) = user_id);

-- 8. Tombstone retention. Defined but NOT scheduled. Only service_role may run it.
-- Deletes removed rows older than p_older_than (design Q4: 180 days).
CREATE OR REPLACE FUNCTION public.package_library_purge_tombstones(
  p_older_than interval DEFAULT interval '180 days'
)
RETURNS integer
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
DECLARE
  v_deleted integer;
BEGIN
  -- Guard against an accidental tiny interval wiping recent tombstones.
  IF p_older_than IS NULL OR p_older_than < interval '30 days' THEN
    RAISE EXCEPTION 'INVALID_RETENTION';
  END IF;
  DELETE FROM public.user_package_library
  WHERE state = 'removed'
    AND removed_at < now() - p_older_than;
  GET DIAGNOSTICS v_deleted = ROW_COUNT;
  RETURN v_deleted;
END;
$$;

REVOKE ALL ON FUNCTION public.package_library_purge_tombstones(interval) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.package_library_purge_tombstones(interval) TO service_role;
