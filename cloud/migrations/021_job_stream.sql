-- Durable snapshot sequence; no background producer or additional service.
CREATE SEQUENCE IF NOT EXISTS hub_job_stream_seq AS bigint MAXVALUE 999999999999999 NO CYCLE;
ALTER TABLE hub_cloud_jobs ADD COLUMN IF NOT EXISTS stream_seq bigint;
ALTER TABLE hub_job_cancel_requests ADD COLUMN IF NOT EXISTS stream_seq bigint;

CREATE OR REPLACE FUNCTION hub_assign_job_stream_seq() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE cid uuid; oid uuid; seq_name regclass;
BEGIN
 IF TG_TABLE_NAME='hub_cloud_jobs' THEN
  IF NEW.kind <> 'headless' OR NEW.conversation_id IS NULL THEN RETURN NEW; END IF;
  IF TG_OP='UPDATE' THEN
   IF OLD.stream_seq IS NOT NULL AND OLD.state IS NOT DISTINCT FROM NEW.state
     AND OLD.result IS NOT DISTINCT FROM NEW.result THEN RETURN NEW; END IF;
  END IF;
  cid:=NEW.conversation_id; oid:=NEW.owner_id;
 ELSE
  EXECUTE format('SELECT conversation_id,owner_id FROM %I.hub_cloud_jobs WHERE id=$1 AND owner_id=$2 AND kind=''headless''',TG_TABLE_SCHEMA)
   INTO cid,oid USING NEW.job_id,NEW.owner_id;
  IF cid IS NULL THEN RETURN NEW; END IF;
 END IF;
 -- Hold until commit: same-conversation snapshots cannot commit out of order.
 PERFORM pg_advisory_xact_lock(20821,hashtext(oid::text||':'||cid::text));
 seq_name:=format('%I.hub_job_stream_seq',TG_TABLE_SCHEMA)::regclass;
 NEW.stream_seq:=nextval(seq_name);
 RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS hub_job_stream_change ON hub_cloud_jobs;
CREATE TRIGGER hub_job_stream_change BEFORE INSERT OR UPDATE OF state,result ON hub_cloud_jobs
 FOR EACH ROW EXECUTE FUNCTION hub_assign_job_stream_seq();
DROP TRIGGER IF EXISTS hub_cancel_stream_change ON hub_job_cancel_requests;
CREATE TRIGGER hub_cancel_stream_change BEFORE INSERT ON hub_job_cancel_requests
 FOR EACH ROW EXECUTE FUNCTION hub_assign_job_stream_seq();
UPDATE hub_cloud_jobs SET state=state WHERE kind='headless' AND conversation_id IS NOT NULL AND stream_seq IS NULL;
-- Existing cancellation intent is represented by the job's backfilled snapshot.
CREATE INDEX IF NOT EXISTS hub_job_stream_lookup ON hub_cloud_jobs(owner_id,conversation_id,stream_seq) WHERE kind='headless';
REVOKE ALL ON SEQUENCE hub_job_stream_seq FROM PUBLIC;
REVOKE ALL ON FUNCTION hub_assign_job_stream_seq() FROM PUBLIC;
