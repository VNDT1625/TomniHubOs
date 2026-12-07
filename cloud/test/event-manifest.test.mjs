import {test} from 'node:test';
import assert from 'node:assert/strict';
import {eventManifests} from '../runtime/cloud-run-event-config.mjs';
const e={TOMNY_RUNTIME_IMAGE:'asia-southeast1-docker.pkg.dev/test-project/runtime/headless@sha256:'+'a'.repeat(64),TOMNY_RUNTIME_IDENTITY:'runtime@test-project.iam.gserviceaccount.com',TOMNY_API_IDENTITY:'api@test-project.iam.gserviceaccount.com',TOMNY_EVENT_WORKER_IDENTITY:'worker@test-project.iam.gserviceaccount.com',TOMNY_TEXT_API_ORIGIN:'https://model.example.com',TOMNY_TEXT_MODEL:'test',TOMNY_RUNTIME_AUTH_SECRET:'auth',TOMNY_RUNTIME_AUTH_SECRET_VERSION:'1',TOMNY_RUNTIME_MODEL_SECRET:'model',TOMNY_RUNTIME_MODEL_SECRET_VERSION:'1',TOMNY_API_DB_SECRET:'api-db',TOMNY_API_DB_SECRET_VERSION:'1',TOMNY_WORKER_DB_SECRET:'worker-db',TOMNY_WORKER_DB_SECRET_VERSION:'1',TOMNY_TEXT_PILOT_ACCOUNTS:'11111111-1111-1111-1111-111111111111',TOMNY_HEADLESS_PILOT_ACCOUNT:'11111111-1111-1111-1111-111111111111',TOMNY_TEXT_DAILY_CALLS:'20',TOMNY_HEADLESS_SERVICE_ORIGIN:'https://runtime-abc.run.app',TOMNY_TASKS_PROJECT:'test-project',TOMNY_TASKS_REGION:'asia-southeast1',TOMNY_TASKS_QUEUE:'test',TOMNY_TASKS_INVOKER:'dispatch@test-project.iam.gserviceaccount.com',TOMNY_EVENT_WORKER_ORIGIN:'https://worker-abc.run.app',TOMNY_SUPABASE_URL:'https://project.supabase.co',TOMNY_SUPABASE_ANON_KEY:'sb_publishable_example'};
test('three services scale to zero on a single image, private IAM by default and disjoint secret sets',()=>{
 const refs=new Set();
 for(const role of ['runtime','worker','api']){
  const m=eventManifests(e,role),t=m.spec.template,c=t.spec.containers[0];
  assert.equal(m.metadata.annotations['run.googleapis.com/invoker-iam-disabled'],'false');
  assert.equal(t.metadata.annotations['autoscaling.knative.dev/minScale'],'0');
  assert.equal(t.metadata.annotations['autoscaling.knative.dev/maxScale'],'1');
  assert.equal(t.metadata.annotations['run.googleapis.com/cpu-throttling'],'true');
  assert.equal(c.image,e.TOMNY_RUNTIME_IMAGE);
  for(const v of c.env)if(v.valueFrom)refs.add(v.valueFrom.secretKeyRef.name);
  const names=c.env.map(v=>v.name);
  if(role==='runtime')assert.ok(!names.includes('TOMNY_HUB_DATABASE_URL'));
  else assert.ok(!names.includes('TOMNY_TEXT_API_KEY'));
  if(role==='api')assert.ok(!names.includes('TOMNY_HEADLESS_SERVICE_KEY'));
 }
 assert.equal(refs.size,4);
 assert.throws(()=>eventManifests({...e,TOMNY_API_DB_SECRET:e.TOMNY_WORKER_DB_SECRET},'api'));
});
