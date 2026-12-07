ALTER TABLE hub_cloud_jobs ADD COLUMN IF NOT EXISTS partial_result text CHECK(char_length(partial_result)<=32000);
-- Reuse the durable sequence allocator for partial snapshots. The existing
-- state/result trigger handles terminal snapshots and cancellation ordering.
CREATE OR REPLACE FUNCTION hub_assign_partial_stream_seq() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
 IF NEW.kind <> 'headless' OR NEW.conversation_id IS NULL THEN RETURN NEW; END IF;
  IF NEW.state<>'running' THEN NEW.partial_result:=NULL; END IF;
 IF NEW.partial_result IS NOT DISTINCT FROM OLD.partial_result THEN RETURN NEW; END IF;
 PERFORM pg_advisory_xact_lock(20821,hashtext(NEW.owner_id::text||':'||NEW.conversation_id::text));
 NEW.stream_seq:=nextval(format('%I.hub_job_stream_seq',TG_TABLE_SCHEMA)::regclass);
 RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS hub_job_partial_stream_change ON hub_cloud_jobs;
CREATE TRIGGER hub_job_partial_stream_change BEFORE UPDATE OF state,partial_result ON hub_cloud_jobs
 FOR EACH ROW EXECUTE FUNCTION hub_assign_partial_stream_seq();
REVOKE ALL ON FUNCTION hub_assign_partial_stream_seq() FROM PUBLIC;
ALTER TABLE hub_devices DROP CONSTRAINT IF EXISTS hub_devices_platform_check;
ALTER TABLE hub_devices ADD CONSTRAINT hub_devices_platform_check CHECK(platform IN ('desktop','ios','android','web'));
ALTER TABLE hub_push_devices ADD COLUMN IF NOT EXISTS provider text NOT NULL DEFAULT 'expo' CHECK(provider IN ('expo','fcm','apns'));
