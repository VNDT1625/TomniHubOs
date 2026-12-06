import {test} from 'node:test';
import assert from 'node:assert/strict';
import {oauthMcpConfig,oauthMcpRoute,oauthCallback,exchange,mcpSession} from '../src/oauth-mcp.mjs';
import {createDevBrokerStorage} from '../src/dev-broker-storage.mjs';
const base={clientId:'fixture-mcp',clientSecret:'fixture-only',authorize:'https://app.asana.com/-/oauth_authorize',token:'https://app.asana.com/-/oauth_token'};
const mcp={...base,id:'asana',resource:'https://mcp.asana.com/v2/mcp',scopes:['default'],tools:['get_me']};
const api={...base,id:'asana-api',clientId:'fixture-api',resource:'https://app.asana.com/api/1.0/',scopes:['users:read'],tools:['get_me']};
const cfg=oauthMcpConfig({TOMNY_OAUTH_MCP_ENABLED:'true',TOMNY_OAUTH_MCP_ENCRYPTION_KEY:Buffer.alloc(32,1).toString('base64'),TOMNY_CLOUD_ORIGIN:'https://test.example.com',TOMNY_OAUTH_MCP_PROVIDERS:JSON.stringify([mcp,api])});
const grant={access_token:'fixture-access',refresh_token:'fixture-refresh',expires_in:3600,token_type:'bearer',scope:'tasks:read tasks:write projects:read'};
const owner='fixture-owner';
async function start(store,ack=true){
 let out;
 await oauthMcpRoute({path:'/v1/oauth-mcp/asana/start',method:'POST',owner,cfg,...store,body:async()=>({confirm:true,acknowledgeAsanaMcpScope:ack}),send:(_r,_s,v)=>out=v});
 const u=new URL(out.url),callback=new URL(u.searchParams.get('redirect_uri'));
 callback.searchParams.set('state',u.searchParams.get('state'));
 callback.searchParams.set('code','fixture-code');
 return callback;
}
test('scope acknowledgement required before creating pending state',async()=>{
 const store=createDevBrokerStorage(':memory:');
 try{await assert.rejects(start(store,false),{status:400});}finally{store.close();}
});
test('Asana MCP accepts provider-defined grant metadata but REST scope expansion and MCP writes are denied',async()=>{
 const store=createDevBrokerStorage(':memory:');
 try{
 const url=await start(store),events=[];
 await oauthCallback({url,cfg,transaction:store.transaction,diagnostic:e=>events.push(e),request:async(_url,opt)=>{
 assert.equal(opt.body.get('redirect_uri'),url.origin+url.pathname);
 assert.equal(opt.body.get('code_verifier').length,43);
 return Response.json(grant);
 }});
 assert.equal(events.at(-1).stage,'CALLBACK_COMPLETE');
 assert.equal((await store.db.query('SELECT connector_id,expires_at FROM hub_oauth_connections WHERE owner_id=$1',[owner])).rowCount,1);
 await assert.rejects(oauthCallback({url,cfg,transaction:store.transaction,diagnostic:e=>events.push(e),request:()=>{throw Error('must not exchange twice');}}),{status:400});
 assert.equal(events.at(-1).stage,'STATE_EXPIRED_OR_CONSUMED');
 await assert.rejects(exchange(cfg.providers.get('asana-api'),{},async()=>Response.json(grant)),{oauthStage:'TOKEN_SCOPE_REJECTED'});
 await assert.rejects(oauthMcpRoute({path:'/v1/oauth-mcp/asana/call',method:'POST',owner,cfg,...store,body:async()=>({confirm:true,name:'create_tasks',arguments:{}}),request:()=>{throw Error('must not write');}}),{status:400});
 }finally{store.close();}
});
test('invalid grant is safely classified and state consumed without logging any sensitive response details',async()=>{
 const store=createDevBrokerStorage(':memory:');
 try{
 const url=await start(store),events=[];
 await assert.rejects(oauthCallback({url,cfg,transaction:store.transaction,diagnostic:e=>events.push(e),request:async()=>Response.json({error:'invalid_grant',error_description:'fixture-secret fixture-code fixture-access'},{status:400})}),{status:503});
 assert.deepEqual(events,[{stage:'TOKEN_HTTP_REJECTED',provider:'asana',status:400,providerError:'invalid_grant'}]);
 assert.equal((await store.db.query('SELECT connector_id,expires_at FROM hub_oauth_connections WHERE owner_id=$1',[owner])).rowCount,0);
 await assert.rejects(oauthCallback({url,cfg,transaction:store.transaction,diagnostic:e=>events.push(e)}),{status:400});
 assert.equal(events.at(-1).stage,'STATE_EXPIRED_OR_CONSUMED');
 }finally{store.close();}
});
test('transport, malformed JSON and invalid grant shape get distinct safe codes',async()=>{
 const p=cfg.providers.get('asana');
 for(const [request,stage] of [[async()=>{throw Error('fixture-secret');},'TOKEN_TRANSPORT_FAILED'],[async()=>new Response('oops',{headers:{'content-type':'application/json'}}),'TOKEN_RESPONSE_INVALID'],[async()=>Response.json({token_type:'bad'}),'TOKEN_GRANT_REJECTED']])await assert.rejects(exchange(p,{},request),{oauthStage:stage});
});
