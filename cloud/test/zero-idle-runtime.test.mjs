import {test} from 'node:test';
import assert from 'node:assert/strict';
import {cloudRunManifest} from '../runtime/cloud-run-config.mjs';
import {runtimeConfig,executeHeadless,executeHeadlessReceipt,canonicalRunOrigin} from '../runtime/worker-client.mjs';
const env={TOMNY_RUNTIME_IMAGE:'asia-southeast1-docker.pkg.dev/test-project/runtime/headless@sha256:'+'a'.repeat(64),TOMNY_RUNTIME_IDENTITY:'runtime-pilot@test-project.iam.gserviceaccount.com',TOMNY_TEXT_API_ORIGIN:'https://model.example.com',TOMNY_TEXT_MODEL:'test',TOMNY_RUNTIME_AUTH_SECRET:'runtime-auth',TOMNY_RUNTIME_AUTH_SECRET_VERSION:'1',TOMNY_RUNTIME_MODEL_SECRET:'runtime-model',TOMNY_RUNTIME_MODEL_SECRET_VERSION:'1'};
test('canonical Cloud Run origin supports regional and legacy URLs; worker forwards bounded seconds',async()=>{
 assert.equal(canonicalRunOrigin('https://service-123.asia-southeast1.run.app'),'https://service-123.asia-southeast1.run.app');
 assert.equal(canonicalRunOrigin('https://service-abc.a.run.app'),'https://service-abc.a.run.app');
 assert.equal(canonicalRunOrigin('https://service.run.app.evil.example'),null);
 assert.equal(canonicalRunOrigin('https://service.run.app/path'),null);
 const runtime={origin:'https://service.run.app',authMode:'cloud-run',serviceKey:'x'.repeat(32)};
 let calls=0;
 const request=async(_,options)=>{calls++;assert.equal(JSON.parse(options.body).maxSeconds,20);return Response.json({coreHealthy:true,text:'ok',elapsedMs:1234});};
 const identity=async()=>'Bearer mock';
 assert.equal((await executeHeadlessReceipt(runtime,{model:'test'},'hello',request,identity,{maxSeconds:20})).elapsedMs,1234);
 await assert.rejects(executeHeadlessReceipt(runtime,{model:'test'},'hello',request,identity,{maxSeconds:126}));
 assert.equal(calls,1);
});
test('serverless manifest scales to zero, request billed, one concurrent request, version-pinned secrets',()=>{
 const m=cloudRunManifest(env),a=m.spec.template.metadata.annotations,s=m.spec.template.spec;
 assert.equal(a['autoscaling.knative.dev/minScale'],'0');assert.equal(a['autoscaling.knative.dev/maxScale'],'1');assert.equal(a['run.googleapis.com/cpu-throttling'],'true');assert.equal(a['run.googleapis.com/startup-cpu-boost'],'false');
 assert.equal(s.containerConcurrency,1);assert.equal(s.timeoutSeconds,180);assert.equal(m.metadata.annotations['run.googleapis.com/invoker-iam-disabled'],'false');
 assert.equal(s.containers[0].env.filter(x=>x.valueFrom).length,2);
 assert.throws(()=>cloudRunManifest({...env,TOMNY_RUNTIME_IMAGE:'example/latest:latest'}));
 assert.throws(()=>cloudRunManifest({...env,TOMNY_RUNTIME_AUTH_SECRET_VERSION:'latest'}));
});
test('Cloud Run transport has separate IAM and service credentials, no redirect or silent unauthenticated fallback',async()=>{
 const runtime=runtimeConfig({TOMNY_HEADLESS_PILOT_ENABLED:'true',TOMNY_HEADLESS_PILOT_ACCOUNT:'11111111-1111-1111-1111-111111111111',TOMNY_HEADLESS_SERVICE_ORIGIN:'https://tomny-test.run.app',TOMNY_HEADLESS_SERVICE_KEY:'x'.repeat(32),TOMNY_HEADLESS_AUTH_MODE:'cloud-run'});
 let calls=0;
 const result=await executeHeadless(runtime,{model:'test'},'hello',async(url,o)=>{calls++;assert.equal(url,runtime.origin+'/v1/run');assert.equal(o.redirect,'error');assert.equal(o.headers.authorization,'Bearer '+'x'.repeat(32));assert.equal(o.headers['x-serverless-authorization'],'Bearer test.identity.token');return Response.json({coreHealthy:true,text:'ok'});},async audience=>{assert.equal(audience,runtime.origin);return 'Bearer test.identity.token';});
 assert.equal(result,'ok');assert.equal(calls,1);
 await assert.rejects(executeHeadless(runtime,{model:'test'},'hello',async()=>{calls++;},async()=>null));assert.equal(calls,1);
 assert.throws(()=>runtimeConfig({TOMNY_HEADLESS_PILOT_ENABLED:'true',TOMNY_HEADLESS_PILOT_ACCOUNT:runtime.owner,TOMNY_HEADLESS_SERVICE_ORIGIN:'https://other.example.com',TOMNY_HEADLESS_SERVICE_KEY:'x'.repeat(32),TOMNY_HEADLESS_AUTH_MODE:'cloud-run'}));
});
