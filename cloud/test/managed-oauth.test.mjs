import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {oauthMcpConfig,seal,unseal,authorization,exchange,mcpSession,oauthMcpRoute,oauthCallback} from '../src/oauth-mcp.mjs';
import {managedConfig,computeRequest,acceptedQuote,managedRoute} from '../src/managed-services.mjs';
const owner='11111111-1111-1111-1111-111111111111',other='22222222-2222-2222-2222-222222222222',id='33333333-3333-3333-3333-333333333333';
const key=Buffer.alloc(32,1);
const p={id:'test',clientId:'test-client',clientSecret:'',authorize:'https://login.example.com/authorize',token:'https://login.example.com/token',resource:'https://mcp.example.com/mcp',scopes:['read'],tools:['read_repo'],redirect:'https://cloud.example.com/v1/oauth-mcp/callback'};
const cfg={origin:'https://authority.example.com',key:'test-only',credit:true,compute:true,domains:true};
const resources={requestId:id,runId:'run-1',targetId:'cpu-test',serviceLevel:'standard',isolation:'sandbox',networkClass:'restricted',maxCreditMinor:100,cpuMillis:1000,memoryMiB:1024,diskMiB:1024,expectedDurationMs:10000,deadlineAt:new Date(Date.now()+600000).toISOString()};
test('OAuth config defaults off; pins HTTPS endpoints and tool names',()=>{
 assert.equal(oauthMcpConfig({}),null);
 const env={TOMNY_OAUTH_MCP_ENABLED:'true',TOMNY_OAUTH_MCP_ENCRYPTION_KEY:key.toString('base64'),TOMNY_CLOUD_ORIGIN:'https://cloud.example.com',TOMNY_OAUTH_MCP_PROVIDERS:JSON.stringify([p])};
 assert.equal(oauthMcpConfig(env).providers.get('test').resource,p.resource);
 assert.throws(()=>oauthMcpConfig({...env,TOMNY_OAUTH_MCP_PROVIDERS:JSON.stringify([{...p,resource:'http://localhost'}])}));
});
test('PKCE S256 and encrypted grant account binding',()=>{
 const verifier='x'.repeat(43),u=new URL(authorization(p,'state',verifier));
 assert.equal(u.searchParams.get('code_challenge'),createHash('sha256').update(verifier).digest('base64url'));
 assert.equal(u.searchParams.get('code_challenge_method'),'S256');
 assert.equal(u.searchParams.get('resource'),p.resource);
 const box=seal(key,owner+':test',{access:'demo'});assert.deepEqual(unseal(key,owner+':test',box),{access:'demo'});
 assert.throws(()=>unseal(key,other+':test',box));
});
test('OAuth token exchange fixed destination, rejects expanded scopes',async()=>{
 const r=await exchange(p,{grant_type:'authorization_code',code:'demo',code_verifier:'verifier'},async(url,options)=>{
 assert.equal(url,p.token);assert.equal(options.redirect,'error');assert.equal(options.body.get('resource'),p.resource);
 return Response.json({access_token:'test-value',token_type:'Bearer',expires_in:3600,scope:'read'});
 });assert.equal(r.access,'test-value');
 await assert.rejects(exchange(p,{},async()=>Response.json({access_token:'test',token_type:'Bearer',expires_in:3600,scope:'write'})),{status:503});
});
test('MCP negotiates tools; only approved calls with consent',async()=>{
 const calls=[];
 const request=async(url,options)=>{
  assert.equal(url,p.resource);assert.equal(options.redirect,'error');
  if(options.method==='DELETE')return new Response(null,{status:204});
  const i=JSON.parse(options.body);calls.push(i.method);
  if(i.method==='notifications/initialized')return new Response(null,{status:202});
  const result=i.method==='initialize'?{protocolVersion:'2025-03-26',capabilities:{tools:{}}}:i.method==='tools/list'?{tools:[{name:'read_repo',inputSchema:{type:'object'}},{name:'delete_repo'}]}:{content:[{type:'text',text:'ok'}]};
  return Response.json({jsonrpc:'2.0',id:i.id,result});
 };
 assert.deepEqual((await mcpSession(p,'test','list',{},request)).tools.map(t=>t.name),['read_repo']);
 await assert.rejects(mcpSession(p,'test','call',{name:'delete_repo',arguments:{},confirm:true},request),{status:400});
 assert.equal(calls.includes('tools/call'),false);
 await mcpSession(p,'test','call',{name:'read_repo',arguments:{},confirm:true},request);assert.equal(calls.at(-1),'tools/call');
});
test('OAuth callback rejects consumed state and never calls provider',async()=>{
 let calls=0;
 await assert.rejects(oauthCallback({url:new URL('https://cloud.example.com/callback?state='+'x'.repeat(43)+'&code=demo'),cfg:{key,providers:new Map([['test',p]])},transaction:fn=>fn({query:async()=>({rowCount:0})}),request:async()=>{calls++;}}),{status:400});
 assert.equal(calls,0);
});
test('MCP call route rejects disallowed tool before decrypting grants',async()=>{
 await assert.rejects(oauthMcpRoute({path:'/v1/oauth-mcp/test/call',method:'POST',owner,cfg:{key,providers:new Map([['test',p]])},body:async()=>({name:'delete_repo',confirm:true}),transaction:()=>{throw Error('unexpected transaction');}}),{status:400});
});
test('managed disabled, bounded standard CPU request, quote confirmation',()=>{
 assert.equal(managedConfig({}),null);assert.deepEqual(computeRequest(resources),resources);
 for(const i of [{...resources,gpu:{class:'dedicated'}},{...resources,cpuMillis:5000},{...resources,maxCreditMinor:1.5}])assert.throws(()=>computeRequest(i),{status:400});
 assert.throws(()=>acceptedQuote({requestId:id,quoteId:'quote',maxCreditMinor:100}),{status:400});
});
test('compute quote rejects budget or account mismatch; no provider called when disabled',async()=>{
 const common={path:'/v1/managed/compute/quote',method:'POST',owner,body:async()=>resources,send:()=>{}};
 let calls=0;
 const request=async(url,options)=>{calls++;assert.equal(url,cfg.origin+'/v1/compute/quote');assert.equal(options.redirect,'error');assert.equal(options.headers['x-tomny-account'],owner);return Response.json({accountId:owner,quoteId:'q',maxCreditMinor:101,rateCardVersion:'r',policyVersion:'p',expiresAt:new Date(Date.now()+60000).toISOString()});};
 await assert.rejects(managedRoute({...common,cfg:null,request}),{status:503});assert.equal(calls,0);
 await assert.rejects(managedRoute({...common,cfg,request}),{status:409});assert.equal(calls,1);
 await assert.rejects(managedRoute({...common,cfg,request:async()=>Response.json({accountId:other})}),{status:503});
});
test('managed acceptance forwards only quote reference; rejects missing or excessive reservation',async()=>{
 const input={requestId:id,quoteId:'q',maxCreditMinor:100,rateCardVersion:'r',policyVersion:'p',confirm:true,ownerId:other};
 const common={path:'/v1/managed/compute/accept',method:'POST',owner,cfg,body:async()=>input,send:()=>{}};
 await assert.rejects(managedRoute({...common,request:async(url,options)=>{const i=JSON.parse(options.body);assert.equal(i.ownerId,undefined);assert.equal(i.quoteId,'q');return Response.json({accountId:owner,runId:'run-1',state:'reserved',reservationId:'r',reservedMinor:101});}}),{status:503});
});
test('fixed endpoint denies cross-account device before authority call',async()=>{
 let calls=0;
 await assert.rejects(managedRoute({path:'/v1/agent-connect/devices/'+id+'/endpoint',method:'POST',owner,cfg,db:{query:async(sql,params)=>{assert.deepEqual(params,[id,owner]);return {rowCount:0};}},request:async()=>{calls++;}}),{status:404});
 assert.equal(calls,0);
});
