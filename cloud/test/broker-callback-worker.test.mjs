import {test} from 'node:test';
import assert from 'node:assert/strict';
import {forward} from '../connectors/broker-callback-worker.mjs';
const root='https://omni-mcp.xyz';
test('callback path and query unchanged; no auth/cookie on callback; status preserved',async()=>{
 const res=await forward(new Request(root+'/oauth/callback/hubspot?state=fixture%2Babc&code=fixture%2Fcode',{headers:{authorization:'Bearer fixture',cookie:'session=fixture',accept:'application/json'}}),async(url,init)=>{
  assert.equal(url,'https://mcp.omni-mcp.xyz/oauth/callback/hubspot?state=fixture%2Babc&code=fixture%2Fcode');
  assert.equal(init.method,'GET');assert.equal(init.redirect,'manual');assert.equal(init.cache,'no-store');
  assert.equal(init.headers.has('authorization'),false);assert.equal(init.headers.has('cookie'),false);
  return Response.json({error:'OAuth authorization failed; return to Tomny.'},{status:400});
 });
 assert.equal(res.status,400);assert.equal(res.headers.get('cache-control'),'no-store');
});
test('API method, query, bounded header allowlist and body pass unchanged',async()=>{
 const body='{"fixture":true}';
 const res=await forward(new Request(root+'/v1/oauth-mcp/asana/mcp?x=1',{method:'POST',headers:{authorization:'Bearer fixture','content-type':'application/json','mcp-protocol-version':'2025-03-26',cookie:'ignored','x-forwarded-host':'evil.test'},body}),async(url,init)=>{
  assert.equal(url,'https://mcp.omni-mcp.xyz/v1/oauth-mcp/asana/mcp?x=1');assert.equal(init.method,'POST');
  assert.equal(init.headers.get('authorization'),'Bearer fixture');assert.equal(init.headers.get('mcp-protocol-version'),'2025-03-26');
  assert.equal(init.headers.has('cookie'),false);assert.equal(init.headers.has('x-forwarded-host'),false);
  assert.equal(await new Response(init.body).text(),body);
  return Response.json({ok:true});
 });assert.equal(res.status,200);
});
test('redirect refused, unrelated route rejected and no API call',async()=>{
 const res=await forward(new Request(root+'/v1/oauth-mcp/asana/mcp'),async()=>new Response(null,{status:302,headers:{location:'https://evil.test'}}));
 assert.equal(res.status,502);assert.equal(res.headers.has('location'),false);
 assert.equal((await forward(new Request(root+'/ide/mcp'),()=>{throw Error('unexpected');})).status,404);
 assert.equal((await forward(new Request(root+'/v1/oauth-mcp/callback',{method:'POST'}),()=>{throw Error('unexpected');})).status,405);
});
