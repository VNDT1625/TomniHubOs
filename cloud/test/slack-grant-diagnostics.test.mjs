import {test} from 'node:test';
import assert from 'node:assert/strict';
import {oauthMcpConfig,oauthMcpRoute,oauthCallback,exchange} from '../src/oauth-mcp.mjs';
import {slackGrant} from '../src/oauth-provider-strategies.mjs';
import {createDevBrokerStorage} from '../src/dev-broker-storage.mjs';
const slack={id:'slack',clientId:'fixture-slack',clientSecret:'fixture-only',authorize:'https://slack.com/oauth/v2/authorize',token:'https://slack.com/api/oauth.v2.access',resource:'https://slack.com/api/',scopes:['channels:read','channels:history'],tools:['auth_test','list_channels','read_channel_history']};
const cfg=oauthMcpConfig({TOMNY_OAUTH_MCP_ENABLED:'true',TOMNY_OAUTH_MCP_ENCRYPTION_KEY:Buffer.alloc(32,1).toString('base64'),TOMNY_CLOUD_ORIGIN:'https://test.example.com',TOMNY_OAUTH_MCP_PROVIDERS:JSON.stringify([slack])});
const p=cfg.providers.get('slack');
const good={ok:true,access_token:'xoxp-fixture-token',token_type:'user',scope:'channels:read,channels:history'};
test('slackGrant names the failed shape check without provider text',()=>{
 assert.equal(slackGrant(p,good).access,'xoxp-fixture-token');
 for(const [grant,reason] of [
  [{...good,ok:false,error:'invalid_code'},'not_ok'],
     [{...good,token_type:'bot'},'bot_token_only'],
   [{ok:true,token_type:'bot',access_token:'fixture-bot',scope:'channels:read,chat:write',authed_user:{id:'U1',scope:'channels:read'}},'bot_token_only'],
     [{...good,access_token:''},'token_type'],
  [{...good,scope:'channels:read'},'scope_mismatch'],
  [{...good,scope:'channels:read,channels:history,chat:write'},'scope_mismatch'],
  [{...good,expires_in:3600},'rotation']
 ])assert.throws(()=>slackGrant(p,grant),e=>e.status===503&&e.grantReason===reason);
});
test('exchange rejection carries a token-free grant shape',async()=>{
 const err=await exchange(p,{},async()=>Response.json({...good,scope:'channels:read'})).catch(e=>e);
 assert.equal(err.oauthStage,'TOKEN_GRANT_REJECTED');
 assert.deepEqual(err.grantShape,{ok:true,tokenType:'user',scopes:['channels:read'],hasAccessToken:true,hasAuthedUserToken:false,hasRefreshToken:false,hasExpiresIn:false,reason:'scope_mismatch'});
 assert.equal(JSON.stringify(err.grantShape).includes('xoxp-fixture-token'),false);
});
test('callback diagnostic surfaces bounded Slack error codes and grant shape',async()=>{
 const store=createDevBrokerStorage(':memory:');
 try{
  let out;
  await oauthMcpRoute({path:'/v1/oauth-mcp/slack/start',method:'POST',owner:'fixture-owner',cfg,...store,body:async()=>({confirm:true}),send:(_r,_s,v)=>out=v});
  const u=new URL(out.url),callback=new URL(u.searchParams.get('redirect_uri'));
  callback.searchParams.set('state',u.searchParams.get('state'));
  callback.searchParams.set('code','fixture-code');
  const events=[];
  await assert.rejects(oauthCallback({url:callback,cfg,transaction:store.transaction,diagnostic:e=>events.push(e),request:async()=>Response.json({ok:false,error:'invalid_grant_type'})}),{status:503});
  assert.equal(events.length,1);
  assert.equal(events[0].stage,'TOKEN_GRANT_REJECTED');
  assert.equal(events[0].provider,'slack');
  assert.equal(events[0].providerError,'invalid_grant_type');
  assert.equal(events[0].grantShape.ok,false);
  assert.equal(events[0].grantShape.reason,'not_ok');
  assert.equal(JSON.stringify(events).includes('fixture-code'),false);
 }finally{store.close();}
});
