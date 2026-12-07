import test from 'node:test';
import assert from 'node:assert/strict';
import {verifyCloudOrigin} from '../tools/build-web-entrypoints.mjs';
const origin='https://cloud.example.test';
function fixture(overrides={}){
 const calls=[];
 return {calls,request:async(url,opts)=>{
  const u=new URL(url);assert.equal(u.origin,origin);assert.equal(opts.redirect,'manual');assert.equal(opts.credentials,'omit');assert.equal(opts.method,'GET');assert(!opts.headers);
  calls.push(u.pathname);
  if(overrides[u.pathname])return overrides[u.pathname]();
  if(['/app','/chat','/login'].includes(u.pathname))return new Response('<form id="login-form"></form><script src="/hub.js"></script>',{headers:{'content-type':'text/html','content-security-policy':"default-src 'none'; script-src 'self'"}});
  if(u.pathname.endsWith('.js'))return new Response('',{headers:{'content-type':'text/javascript'}});
  if(u.pathname.endsWith('.css'))return new Response('',{headers:{'content-type':'text/css'}});
  if(u.pathname==='/v1/client-config')return Response.json({supabase:'https://identity.example.test',anonKey:'fixture-public'});
  if(u.pathname==='/v1/workspace/records')return Response.json({error:'Unauthorized'},{status:401});
  assert.fail('Unexpected path');
 }};
}
test('verified origin has real login shell, JS/CSS, public config and protected API',async()=>{
 const f=fixture();assert.deepEqual(await verifyCloudOrigin(origin,f.request),{origin,ready:true});assert.equal(f.calls.length,9);
});
test('502 and redirects stop before generating redirect artifact',async()=>{
 for(const status of [404,502,302]){
  const f=fixture({'/app':()=>new Response('',{status})});
  await assert.rejects(verifyCloudOrigin(origin,f.request),new RegExp('HTTP '+status));assert.deepEqual(f.calls,['/app']);
 }
});
test('unrelated login or static Pages HTML cannot pass as Cloud shell',async()=>{
 const f=fixture({'/chat':()=>new Response('<form id="login-form"></form>',{headers:{'content-type':'text/html'}})});
 await assert.rejects(verifyCloudOrigin(origin,f.request),/not the authenticated Tomny Web shell/);
});
test('missing script, malformed auth config and unprotected API each fail closed',async()=>{
 for(const [path,response,pattern] of [
  ['/hub.js',()=>new Response('HTML',{headers:{'content-type':'text/html'}}),/invalid asset/],
  ['/v1/client-config',()=>Response.json({supabase:'http://identity.example.test',anonKey:'fixture'}),/config unavailable/],
  ['/v1/workspace/records',()=>Response.json({items:[]}),/HTTP 200/]
 ]){
  const f=fixture({[path]:response});await assert.rejects(verifyCloudOrigin(origin,f.request),pattern);
 }
});
test('same-site and insecure origins fail before network; network errors hide raw details',async()=>{
 for(const bad of ['http://cloud.example.test','https://omni-mcp.xyz'])await assert.rejects(verifyCloudOrigin(bad,()=>assert.fail('network')));
 await assert.rejects(verifyCloudOrigin(origin,async()=>{throw Error('private detail')}),/^Error: Cloud origin \/app network unavailable$/);
});
