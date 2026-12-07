// CI only: route the real service entrypoints to isolated HTTP fixtures.
// No production credentials or external provider calls.
import assert from 'node:assert/strict';
import net from 'node:net';
import pg from 'pg';
import {GoogleAuth} from 'google-auth-library';
assert.equal(process.platform,'linux');
assert.equal(process.env.TOMNY_CI_HTTP,'1');
const schema=process.env.TOMNY_CI_SCHEMA;
assert(/^ci_http_[a-f0-9]{32}$/.test(schema));
const d=new URL(process.env.TOMNY_CLOUD_TEST_DATABASE_URL);
assert.equal(d.hostname,'127.0.0.1');assert.equal(d.pathname,'/tomny_test');assert.equal(d.username,'tomny_test');
const Base=pg.Pool;
pg.Pool=class extends Base{
 constructor(options){super({...options,connectionString:d.href});this.on('error',()=>{});}
 connect(cb){
 const p=super.connect().then(async c=>{try{await c.query('SET search_path TO '+schema);assert.equal((await c.query('SELECT current_schema() AS n')).rows[0].n,schema);return c;}catch(e){c.release(true);throw e;}});
 if(typeof cb==='function'){p.then(c=>cb(null,c,c.release.bind(c)),e=>cb(e));return;}return p;
 }
};
const listen=net.Server.prototype.listen;
net.Server.prototype.listen=function(...args){if(args[1]==='0.0.0.0')args[1]='127.0.0.1';return listen.apply(this,args);};
GoogleAuth.prototype.getClient=async()=>({getAccessToken:async()=>({token:'ci-only'})});
GoogleAuth.prototype.getIdTokenClient=async()=>({getRequestHeaders:async()=>new Headers({authorization:'Bearer ci-only'})});
function local(v){const u=new URL(v);assert.equal(u.hostname,'127.0.0.1');assert.equal(u.protocol,'http:');return u.origin;}
const native=globalThis.fetch;
globalThis.fetch=(input,opts={})=>{
 const u=new URL(input instanceof Request?input.url:input);
 const mappings={'https://auth.invalid':process.env.TOMNY_CI_FIXTURE,'https://cloudtasks.googleapis.com':process.env.TOMNY_CI_FIXTURE,'https://model.invalid':process.env.TOMNY_CI_FIXTURE,'https://runtime-test.run.app':process.env.TOMNY_CI_RUNTIME};
 if(mappings[u.origin])return native(local(mappings[u.origin])+u.pathname+u.search,opts);
 if(u.hostname==='127.0.0.1'&&u.protocol==='http:')return native(input,opts);
 throw Error('CI external egress refused');
};
