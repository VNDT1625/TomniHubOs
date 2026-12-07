import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID,generateKeyPairSync,verify} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {providerText,readRuntimeStream} from '../runtime/token-stream.mjs';
import {executeHeadlessReceipt} from '../runtime/worker-client.mjs';
import {partialWriter} from '../src/job-partial.mjs';
import {snapshotFrames} from '../src/job-stream.mjs';
import {publicJob} from '../src/intelligence.mjs';
import {pushConfig,pushRoute,sendPush,deliverJobPush} from '../src/push.mjs';
import {nativePushConfig,apnsJwt} from '../src/native-push.mjs';
import {installPartialStreamPolicy,installMobilePushPolicy} from '../tools/pilot-role-policy.mjs';
import {assertIsolatedMigration} from '../tools/isolated-migration-guard.mjs';
const owner=randomUUID(),id=randomUUID(),conversation=randomUUID();
const receipt={coreHealthy:true,text:'hello',usage:{inputTokens:1,outputTokens:2},elapsedMs:123};
const line=x=>JSON.stringify(x)+'\n';
test('provider parser streams only assistant content across fragmented UTF-8 chunks',()=>{
 const out=[],parser=providerText(t=>out.push(t));
 const bytes=Buffer.from('data: '+JSON.stringify({choices:[{index:0,delta:{content:'chào',reasoning_content:'private',tool_calls:[{arguments:'private'}]}}]})+'\r\n\ndata: '+JSON.stringify({choices:[{index:0,delta:{content:' bạn'}}]})+'\n\ndata: [DONE]\n\ndata: '+JSON.stringify({choices:[{index:0,delta:{content:'late'}}]})+'\n');
 for(let i=0;i<bytes.length;i+=3)parser.push(bytes.subarray(i,i+3));
 assert.deepEqual(out,['chào','chào bạn']);
});
test('Runtime NDJSON delivers cumulative text before final receipt; replay is ignored',async()=>{
 const seen=[];
 const request=async(url,opts)=>{
  assert.equal(JSON.parse(opts.body).stream,true);assert.equal(opts.redirect,'error');
  return new Response(line({type:'partial',text:'h'})+line({type:'partial',text:'h'})+line({type:'partial',text:'hello'})+line({type:'receipt',receipt}),{headers:{'content-type':'application/x-ndjson'}});
 };
 const result=await executeHeadlessReceipt({origin:'https://fixture.invalid',serviceKey:'fixture',authMode:'service-key'},{model:'fixture'},'fixture',request,undefined,{onPartial:async t=>seen.push(t)});
 assert.deepEqual(seen,['h','hello']);assert.deepEqual(result,{text:'hello',usage:receipt.usage,elapsedMs:123});
});
test('runtime stream rejects truncated, non-cumulative, or post-receipt events',async()=>{
 for(const body of [line({type:'partial',text:'h'}),line({type:'partial',text:'hi'})+line({type:'partial',text:'bad'})+line({type:'receipt',receipt}),line({type:'receipt',receipt})+line({type:'partial',text:'late'})]){
  await assert.rejects(readRuntimeStream(new Response(body).body,async()=>{}));
 }
});
test('partial write is cumulative, bounded, scoped and refuses cancelled jobs',async()=>{
 let cancelled=false,clock=0;const writes=[];
 const c={query:async(sql,p)=>{
  if(sql.includes('pg_advisory'))return {rows:[]};
  if(sql.startsWith('SELECT job_id'))return {rows:cancelled?[{job_id:id}]:[]};
  assert.match(sql,/owner_id=\$2 AND execution_fingerprint=\$3 AND state='running'/);
  assert.deepEqual(p.slice(0,3),[id,owner,'fixture']);writes.push(p[3]);return {rowCount:1};
 }};
 const write=partialWriter(fn=>fn(c),{id,owner_id:owner,execution_fingerprint:'fixture'},{now:()=>clock});
 await write('h');await write('he');clock=300;await write('hello');await write('hello');await write('invalid');
 cancelled=true;clock=600;await write('hello world');assert.deepEqual(writes,['h','hello']);
});
test('SSE uses same durable sequence, cumulative text while running and no cancelled partial',()=>{
 const row={job_id:id,conversation_id:conversation,sequence:2,state:'running',partial_result:'hello'};
 const out=snapshotFrames([row,{...row,sequence:3,state:'cancel_requested'}],conversation,1);
 assert.equal(out.cursor,3);
 assert.equal(JSON.parse(out.frames[0].text.split('\n')[2].slice(6)).partialResult,'hello');
 assert.equal(JSON.parse(out.frames[1].text.split('\n')[2].slice(6)).partialResult,undefined);
 assert.equal(publicJob({state:'running',partial_result:'hello'}).partialResult,'hello');
 assert.equal(publicJob({state:'running',cancel_requested:true,partial_result:'hello'}).partialResult,undefined);
});
test('Android accepts Expo and FCM only on owned active mobile device; APNs requires iOS',async()=>{
 const calls=[];let platform='android',result,found=true;
 const c={query:async(sql,p)=>{calls.push({sql,p});if(sql.startsWith('SELECT')){assert.match(sql,/owner_id=\$2 AND platform IN \('ios','android'\)/);assert.deepEqual(p,[id,owner]);return {rowCount:found?1:0,rows:[{platform}]};}return {rowCount:1};}};
 const cfg={access:'fixture',fcm:{project:'fixture-project'},apns:{}};
 const run=(provider,token,confirm=true)=>pushRoute({path:'/v1/push/devices/'+id,method:'POST',owner,cfg,body:async()=>({provider,token,confirm}),transaction:fn=>fn(c),send:(_r,status,v)=>result={status,v}});
 await run('expo','ExpoPushToken[abcdefghijkl]');assert.equal(result.status,200);assert.match(calls.at(-1).sql,/provider=excluded.provider/);
 await run('fcm','x'.repeat(32));assert.equal(calls.at(-1).p[3],'fcm');
 await assert.rejects(run('apns','a'.repeat(64)),{status:400});
 platform='ios';await assert.rejects(run('fcm','x'.repeat(32)),{status:400});
 await run('apns','a'.repeat(64));assert.equal(calls.at(-1).p[3],'apns');
 await assert.rejects(run('expo','ExpoPushToken[abcdefghijkl]',false),{status:400});
 found=false;await assert.rejects(run('expo','ExpoPushToken[abcdefghijkl]'),{status:404});
});
test('native config is opt-in; FCM uses ADC token, fixed endpoint and generic Android payload',async()=>{
  assert.equal(pushConfig({TOMNY_FCM_ENABLED:'true'}),null);
 const registration=pushConfig({TOMNY_PUSH_ENABLED:'true',TOMNY_APNS_ENABLED:'true',TOMNY_EXPO_PUSH_ENABLED:'true'},{registrationOnly:true});assert.equal(registration.apns,true);assert.equal(registration.access,true);
 assert.throws(()=>nativePushConfig({TOMNY_FCM_ENABLED:'true'}));
 const cfg=pushConfig({TOMNY_PUSH_ENABLED:'true',TOMNY_FCM_ENABLED:'true',TOMNY_FCM_PROJECT:'fixture-project'});
 const status=await sendPush(cfg,'x'.repeat(32),async(url,opts)=>{
  assert.equal(url,'https://fcm.googleapis.com/v1/projects/fixture-project/messages:send');assert.equal(opts.headers.authorization,'Bearer fixture-access');assert.equal(opts.redirect,'error');
  const p=JSON.parse(opts.body).message;assert.equal(p.android.notification.channel_id,'tomny-cloud');assert.equal(p.notification.title,'Tomny Cloud');assert.equal(p.data,undefined);return new Response('{}');
 },{provider:'fcm',identity:async()=>'fixture-access'});
 assert.equal(status,'submitted');
});
test('APNs uses ES256 JWT and HTTP/2 transport with generic alert',async()=>{
 const {privateKey,publicKey}=generateKeyPairSync('ec',{namedCurve:'prime256v1'});
 const cfg=pushConfig({TOMNY_PUSH_ENABLED:'true',TOMNY_APNS_ENABLED:'true',TOMNY_APNS_TEAM_ID:'FIXTURE123',TOMNY_APNS_KEY_ID:'FIXTURE456',TOMNY_APNS_TOPIC:'test.fixture.app',TOMNY_APNS_ENVIRONMENT:'sandbox',TOMNY_APNS_PRIVATE_KEY:privateKey.export({format:'pem',type:'pkcs8'})});
 const token=apnsJwt(cfg.apns),[a,b,c]=token.split('.');
 assert.ok(verify('sha256',Buffer.from(a+'.'+b),{key:publicKey,dsaEncoding:'ieee-p1363'},Buffer.from(c,'base64url')));
 const status=await sendPush(cfg,'a'.repeat(64),async()=>assert.fail(),{provider:'apns',apnsRequest:async(origin,headers,body)=>{
  assert.equal(origin,'https://api.sandbox.push.apple.com');assert.equal(headers['apns-topic'],'test.fixture.app');assert.equal(headers['apns-push-type'],'alert');assert.equal(body.aps.alert.body,'You have a new Cloud notification.');return 200;
 }});
 assert.equal(status,'submitted');
});
test('event push is job scoped and duplicate claims never call provider twice',async()=>{
 const claimed=new Set();let sent=0,settled=0;const notice=randomUUID(),device=randomUUID();
 const c={query:async(sql,p)=>{
  if(sql.startsWith('SELECT')){assert.match(sql,/n.job_id=\$1/);assert.deepEqual(p,[id,10]);return {rows:[{notification_id:notice,device_id:device,push_token:'ExpoPushToken[abcdefghijkl]',provider:'expo',platform:'android'}]};}
  if(sql.startsWith('INSERT')){const fresh=!claimed.has(p[1]);claimed.add(p[1]);return {rowCount:fresh?1:0};}
  settled++;assert.deepEqual(p,[notice,device,'submitted']);return {rowCount:1};
 }};
 const args={transaction:fn=>fn(c),cfg:{access:'fixture'},jobId:id,request:async(_u,opts)=>{sent++;assert.equal(JSON.parse(opts.body).channelId,'tomny-cloud');return Response.json({data:{status:'ok'}});}};
 assert.equal(await deliverJobPush(args),1);assert.equal(await deliverJobPush(args),0);assert.equal(sent,1);assert.equal(settled,1);
});
test('optional mobile push policy grants narrowly scoped device enrollment, push and delivery',async()=>{
 const calls=[];await installMobilePushPolicy({query:async sql=>calls.push(sql)},{schema:'fixture_schema',api:'fixture_api',worker:'fixture_worker'});
 assert.ok(calls.some(sql=>sql.includes('CREATE POLICY mobile_api_insert')&&sql.includes("platform IN ('ios','android')")&&sql.includes('WITH CHECK')));
 assert.ok(calls.some(sql=>sql.includes('CREATE POLICY mobile_delivery_claim')&&sql.includes("state='claimed'")&&sql.includes('n.owner_id=')));
 assert.ok(calls.some(sql=>sql.includes('CREATE POLICY mobile_delivery_settle')&&sql.includes("state IN ('submitted','uncertain','rejected')")));
 assert.ok(!calls.some(sql=>/^GRANT.*(?:hub_tasks|ALL PRIVILEGES|UPDATE\(credential_hash\))/.test(sql)));
 await assert.rejects(installMobilePushPolicy({query:async()=>assert.fail()},{schema:'fixture_schema',api:'fixture_api',worker:'fixture_api'}));
});
test('migration 022 is guarded and worker gets only partial update permission',async()=>{
 const sql=readFileSync(new URL('../migrations/022_stream_push.sql',import.meta.url),'utf8');assertIsolatedMigration('022_stream_push.sql',sql);
 assert.match(sql,/NEW.state<>'running' THEN NEW.partial_result:=NULL/);assert.match(sql,/platform IN \('desktop','ios','android','web'\)/);
 const calls=[];await installPartialStreamPolicy({query:async sql=>calls.push(sql)},{schema:'fixture_schema',api:'fixture_api',worker:'fixture_worker'});
 assert.ok(calls.includes('GRANT UPDATE(partial_result) ON fixture_schema.hub_cloud_jobs TO fixture_worker'));
 assert.ok(!calls.some(x=>x.includes('UPDATE(stream_seq)')));
 for(const [file,needle] of [['Dockerfile','token-stream.mjs'],['Dockerfile.pilot','runtime/token-stream.mjs'],['.dockerignore','!token-stream.mjs'],['Dockerfile.pilot.dockerignore','!runtime/token-stream.mjs']])assert.ok(readFileSync(new URL('../runtime/'+file,import.meta.url),'utf8').includes(needle));
});
