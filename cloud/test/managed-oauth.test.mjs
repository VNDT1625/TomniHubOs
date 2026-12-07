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
test('Telegram start verifies bot token in place, seals grant and serves read tools',async()=>{
 const telegramToken='123456789:AAEfixturetoken_1234567890abcd';
 const tgCfg=oauthMcpConfig({TOMNY_OAUTH_MCP_ENABLED:'true',TOMNY_OAUTH_MCP_ENCRYPTION_KEY:key.toString('base64'),TOMNY_CLOUD_ORIGIN:'https://cloud.example.com',TOMNY_OAUTH_MCP_PROVIDERS:JSON.stringify([{id:'telegram',botToken:telegramToken,resource:'https://api.telegram.org/',scopes:[],tools:['get_me','get_chat']}])});
 const p=tgCfg.providers.get('telegram');assert.equal(p.mode,'telegram-bot');
 let box=null,expiresAt=null;
 const transaction=fn=>fn({query:async(sql,params)=>{
  if(sql.includes('INSERT INTO hub_oauth_connections')){box=params[2];expiresAt=params[3];return {rowCount:1,rows:[]};}
  if(sql.includes('UPDATE hub_oauth_connections')){box=params[2];expiresAt=params[3];return {rowCount:1,rows:[]};}
  if(sql.includes('SELECT token_box'))return box?{rowCount:1,rows:[{token_box:box}]}:{rowCount:0,rows:[]};
  return {rowCount:1,rows:[]};
 }});
 const sent=[];
 const send=(_res,status,value)=>{sent.push({status,value});};
 const request=async(url,opt)=>{
  assert.ok(url.startsWith('https://api.telegram.org/bot'+telegramToken+'/'));assert.equal(opt.redirect,'error');assert.equal(opt.headers.authorization,undefined);
  if(url.endsWith('/getMe'))return Response.json({ok:true,result:{id:42,is_bot:true,username:'fixture_bot',first_name:'Fixture',can_join_groups:true,can_read_all_group_messages:true}});
  return Response.json({ok:true,result:{id:-100123,type:'supergroup',title:'Fixture Group',description:'fixture'}});
 };
 const route=(path,method,body)=>oauthMcpRoute({path,method,owner,cfg:tgCfg,transaction,request,send,body:async()=>body});
 assert.equal(await route('/v1/oauth-mcp/telegram/start','POST',{confirm:true}),true);
 assert.deepEqual(sent.at(-1),{status:200,value:{ok:true,connected:true}});
 const scope='tomny-oauth-mcp:v1:'+owner+':telegram:'+createHash('sha256').update(JSON.stringify([p.clientId,p.authorize,p.token,p.resource,p.scopes,p.tools,'bot:'+createHash('sha256').update(telegramToken).digest('hex')])).digest('hex');
 assert.equal(unseal(tgCfg.key,scope,box).access,telegramToken);
 assert.ok(Date.parse(expiresAt)>Date.now()+364*86400000);
 await route('/v1/oauth-mcp/telegram/tools','GET');
 assert.deepEqual(sent.at(-1).value.tools.map(t=>t.name),['get_me','get_chat']);
 await route('/v1/oauth-mcp/telegram/call','POST',{name:'get_chat',arguments:{chat_id:'-100123'},confirm:true});
 assert.deepEqual(JSON.parse(sent.at(-1).value.content[0].text),{id:-100123,type:'supergroup',title:'Fixture Group',username:null,description:'fixture'});
 await assert.rejects(route('/v1/oauth-mcp/telegram/call','POST',{name:'send_message',arguments:{chat_id:'-100123'},confirm:true}),{status:400});
 box=seal(tgCfg.key,scope,{access:telegramToken,expiresAt:new Date(Date.now()-1000).toISOString()});
 await route('/v1/oauth-mcp/telegram/call','POST',{name:'get_me',arguments:{},confirm:true});
 assert.equal(JSON.parse(sent.at(-1).value.content[0].text).username,'fixture_bot');
 assert.ok(Date.parse(expiresAt)>Date.now()+364*86400000);
 const before=box;
 await assert.rejects(oauthMcpRoute({path:'/v1/oauth-mcp/telegram/start',method:'POST',owner,cfg:tgCfg,transaction,send,body:async()=>({confirm:true}),request:async()=>Response.json({ok:false,error_code:401,description:'Unauthorized'},{status:401})}),{status:503});
 assert.equal(box,before);
});
