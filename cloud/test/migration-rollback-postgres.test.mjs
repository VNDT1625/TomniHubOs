import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import pg from 'pg';
import {assertDisposableDatabaseUrl} from './disposable-database-url.mjs';

const url=process.env.TOMNY_CLOUD_TEST_DATABASE_URL;
test('PostgreSQL disposable rollback 020–022 restores pre-020 catalog',{skip:!url,timeout:30000},async()=>{
    assertDisposableDatabaseUrl(url);
  const target=new URL(url);
 assert.equal(target.hostname,'127.0.0.1','loopback test database only');
 assert.equal(target.pathname,'/tomny_test','dedicated test database only');
 assert.equal(target.username,'tomny_test','dedicated test account only');
 const c=new pg.Client({connectionString:url,connectionTimeoutMillis:5000});
 await c.connect();
 let created=false;
 const read=(dir,f)=>readFile(new URL('../'+dir+'/'+f,import.meta.url),'utf8');
 const apply=async(dir,f)=>{await c.query(await read(dir,f));console.log(dir+'/'+f+' PASS');};
 const snapshot=async()=>{
  const queries=[
   "SELECT relname,relkind,relrowsecurity,relforcerowsecurity,relacl::text FROM pg_class WHERE relnamespace='tomny_cloud'::regnamespace ORDER BY relname",
   "SELECT table_name,column_name,data_type,is_nullable,column_default FROM information_schema.columns WHERE table_schema='tomny_cloud' ORDER BY table_name,column_name",
   "SELECT conname,pg_get_constraintdef(oid) AS definition FROM pg_constraint WHERE connamespace='tomny_cloud'::regnamespace ORDER BY 1,2",
   "SELECT indexname,indexdef FROM pg_indexes WHERE schemaname='tomny_cloud' ORDER BY indexname",
   "SELECT proname,pg_get_functiondef(oid) AS definition,proacl::text FROM pg_proc WHERE pronamespace='tomny_cloud'::regnamespace ORDER BY 1,2",
   "SELECT tgname,pg_get_triggerdef(oid) AS definition FROM pg_trigger WHERE NOT tgisinternal AND tgrelid IN (SELECT oid FROM pg_class WHERE relnamespace='tomny_cloud'::regnamespace) ORDER BY 1,2",
   "SELECT * FROM pg_policies WHERE schemaname='tomny_cloud' ORDER BY tablename,policyname"
  ];
  const result=[];
  for(const q of queries)result.push((await c.query(q)).rows);
  return result;
 };
 try{
  await c.query('CREATE SCHEMA tomny_cloud');created=true;
  await c.query('SET search_path TO tomny_cloud,pg_catalog');
  for(const f of ['001_devices.sql','002_workspace_tasks.sql','003_cloud_jobs.sql','004_cloud_files.sql','005_operations.sql','006_device_inbox.sql','007_fishing.sql','008_object_storage.sql','009_connectors.sql','010_workflows.sql','011_push.sql','012_job_context.sql','013_oauth_mcp.sql','015_headless_jobs.sql','017_event_headless.sql','018_compute_entitlements.sql','019_runtime_recovery_local_channel.sql'])await apply('migrations',f);
  const before=await snapshot();
  for(const f of ['020_reminder_cancel.sql','021_job_stream.sql','022_stream_push.sql'])await apply('migrations',f);
  await c.query("INSERT INTO hub_devices(id,owner_id,name,platform,credential_hash) VALUES(gen_random_uuid(),gen_random_uuid(),'Rollback fixture','android',repeat('a',64))");
  await assert.rejects(c.query(await read('tools','022_stream_push-rollback.sql')),/Rollback 022 blocked/);
  await c.query('ROLLBACK');
  assert.equal((await c.query("SELECT count(*)::int AS n FROM hub_devices WHERE platform='android'")).rows[0].n,1);
  await c.query("DELETE FROM hub_devices WHERE platform='android'");
  console.log('Android guard PASS');
  for(const f of ['022_stream_push-rollback.sql','021_job_stream-rollback.sql','020_reminder_cancel-rollback.sql'])await apply('tools',f);
  assert.deepEqual(await snapshot(),before);
  console.log('Pre-020 catalog match PASS');
  for(const f of ['022_stream_push-rollback.sql','021_job_stream-rollback.sql','020_reminder_cancel-rollback.sql'])await apply('tools',f);
  assert.deepEqual(await snapshot(),before);
  console.log('Repeated rollback catalog match PASS');
 }finally{
  if(created){await c.query('ROLLBACK').catch(()=>{});await c.query('DROP SCHEMA tomny_cloud CASCADE');}
  await c.end();
 }
});
