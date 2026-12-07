import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID,createHash} from 'node:crypto';
import {EventEmitter} from 'node:events';
import {readFileSync} from 'node:fs';
import {byteRange,sendVerifiedDownload} from '../src/byte-range.mjs';
import {filesRoute} from '../src/files.mjs';
import {objectsRoute} from '../src/object-storage.mjs';
import {createJobStreamRoute,streamCursor,snapshotFrames,readJobSnapshots} from '../src/job-stream.mjs';
import {localAgentAccountRoute} from '../src/local-agent-channel.mjs';
import {installJobStreamPolicy} from '../tools/pilot-role-policy.mjs';
import {assertIsolatedMigration} from '../tools/isolated-migration-guard.mjs';
const owner=randomUUID(),other=randomUUID(),conversationId=randomUUID(),jobId=randomUUID();
const bytes=Buffer.from('0123456789'),sha256=createHash('sha256').update(bytes).digest('hex');
const response=()=>Object.assign(new EventEmitter(),{chunks:[],writeHead(status,headers){this.status=status;this.headers=headers;this.headersSent=true;},write(chunk){this.chunks.push(chunk);return true;},end(chunk){if(chunk!==undefined)this.chunks.push(chunk);this.writableEnded=true;}});
test('single byte ranges: open, closed, suffix, clamped, invalid and overflow',()=>{
 assert.equal(byteRange(undefined,10),null);
 for(const [header,expected] of [['bytes=3-',{start:3,end:9}],['bytes=3-5',{start:3,end:5}],['bytes=-3',{start:7,end:9}],['bytes=0-99',{start:0,end:9}],['bytes=-99',{start:0,end:9}]])assert.deepEqual(byteRange(header,10),expected);
 for(const invalid of ['bytes=10-','bytes=5-2','bytes=-0','bytes=-','bytes=1-2,4-5','items=0-1','bytes=9007199254740992-','bytes=abc-', ['bytes=0-1']])assert.equal(byteRange(invalid,10),false);
});
test('download response provides exact 206/416 headers and strong If-Range fallback',()=>{
 const run=headers=>{const res=response();sendVerifiedDownload({headers},res,bytes,sha256,'fixture.bin');return res;};
 const partial=run({range:'bytes=4-', 'if-range':'"'+sha256+'"'});
 assert.equal(partial.status,206);assert.equal(partial.headers['content-range'],'bytes 4-9/10');assert.equal(partial.headers['content-length'],6);assert.equal(partial.headers['accept-ranges'],'bytes');assert.equal(partial.headers.etag,'"'+sha256+'"');assert.equal(partial.chunks[0].toString(),'456789');
 for(const tag of ['"different"','W/"'+sha256+'"']){const full=run({range:'bytes=4-','if-range':tag});assert.equal(full.status,200);assert.deepEqual(full.chunks[0],bytes);}
 const invalid=run({range:'bytes=10-'});assert.equal(invalid.status,416);assert.equal(invalid.headers['content-range'],'bytes */10');assert.equal(invalid.chunks.length,0);
 assert.equal(run({}).status,200);
});
test('workspace file verifies owner and full checksum before returning any range',async()=>{
 const make=(actor,hash)=>{const res=response();return {res,args:{path:'/v1/workspace/files/'+jobId,method:'GET',owner:actor,req:{headers:{range:'bytes=2-3'}},res,db:{query:async(sql,p)=>{assert.match(sql,/id=\$1 AND owner_id=\$2/);assert.deepEqual(p,[jobId,actor]);return {rowCount:actor===owner?1:0,rows:[{bytes,sha256:hash}]};}}}};};
 const ok=make(owner,sha256);await filesRoute(ok.args);assert.equal(ok.res.status,206);assert.equal(ok.res.chunks[0].toString(),'23');
 const foreign=make(other,sha256);await assert.rejects(filesRoute(foreign.args),{status:404});assert.equal(foreign.res.headersSent,undefined);
 const corrupt=make(owner,'0'.repeat(64));await assert.rejects(filesRoute(corrupt.args),{status:503});assert.equal(corrupt.res.headersSent,undefined);
});
test('Mobile object range authenticates owner and verifies all source bytes before slicing',async()=>{
 let gets=0;
 const run=async(actor,content)=>{const res=response();const db={query:async(sql,p)=>{assert.match(sql,/owner_id=\$2 AND state='ready' FOR SHARE/);assert.deepEqual(p,[jobId,actor]);return {rowCount:actor===owner?1:0,rows:[{id:jobId,size:bytes.length,sha256}]};}};
 const promise=objectsRoute({path:'/v1/workspace/objects/'+jobId,method:'GET',owner:actor,req:{headers:{range:'bytes=7-'}},res,transaction:fn=>fn(db),store:{get:async key=>{assert.equal(key,'tomny-workspace/v1/'+owner+'/'+jobId);gets++;return [content];}}});return {res,promise};};
 const ok=await run(owner,bytes);await ok.promise;assert.equal(ok.res.status,206);assert.equal(ok.res.chunks[0].toString(),'789');
 const foreign=await run(other,bytes);await assert.rejects(foreign.promise,{status:404});assert.equal(gets,1);assert.equal(foreign.res.headersSent,undefined);
 const bad=await run(owner,Buffer.from('012345678X'));await assert.rejects(bad.promise,{status:503});assert.equal(bad.res.headersSent,undefined);
});
const row=(sequence,state='running',result=null)=>({sequence:String(sequence),state,result,conversation_id:conversationId,job_id:jobId});
const path='/v1/headless/jobs/'+conversationId+'/events';
test('SSE cursor and snapshot frames match Web contract and reject invalid/duplicate rows',()=>{
 for(const bad of ['-1','1.2','1000000000000000','1,2','x', ['1']])assert.throws(()=>streamCursor(bad),{status:400});
 assert.equal(streamCursor(undefined),0);assert.equal(streamCursor('19'),19);
 const out=snapshotFrames([row(1),row(2),row(2),{...row(3),conversation_id:other},row(4,'fake'),row(5,'completed','hello\nid: 99')],conversationId,1);
 assert.equal(out.cursor,5);assert.deepEqual(out.frames.map(x=>x.sequence),[2,5]);
 assert.match(out.frames[1].text,/^id: 5\nevent: job\ndata: /);
 const data=JSON.parse(out.frames[1].text.split('\n')[2].slice(6));assert.deepEqual(data,{conversationId,jobId,state:'completed',partialResult:'hello\nid: 99'});
 assert.ok(!out.frames[0].text.includes('partialResult'));
});
test('snapshot reads are owner/conversation scoped and use committed ordered cursor',async()=>{
 await readJobSnapshots({query:async q=>{assert.deepEqual(q.values,[owner,conversationId,17]);assert.match(q.text,/j.owner_id=\$1 AND j.conversation_id=\$2/);assert.match(q.text,/c.owner_id=j.owner_id/);assert.match(q.text,/GREATEST\(j.stream_seq,c.stream_seq\)>\$3 ORDER BY sequence LIMIT 64/);return {rows:[]};}},owner,conversationId,17);
});
test('SSE sends changes only, resumes Last-Event-ID after reconnect, and cleans up',async()=>{
 let now=0,reads=0,auth=0;const seen=[];
 const route=createJobStreamRoute({now:()=>now,maxDurationMs:10,pollMs:4,wait:async ms=>{now+=ms;},read:async(_db,actor,conv,cursor)=>{assert.equal(actor,owner);assert.equal(conv,conversationId);seen.push(cursor);return reads++===0?[row(1),row(2)]:[row(2),row(3,'completed','final')];}});
 const run=async cursor=>{now=0;const res=response();await route({path,method:'GET',owner,req:{headers:cursor?{'last-event-id':cursor}:{}},res,reauthorize:async()=>{auth++;return owner;}});return res;};
 const first=await run();assert.equal(first.status,200);assert.match(first.headers['content-type'],/^text\/event-stream/);assert.equal(first.writableEnded,true);assert.deepEqual(first.chunks.filter(x=>x.startsWith('id:')).map(x=>Number(x.split('\n')[0].slice(4))),[1,2,3]);assert.deepEqual(seen,[0,2,3]);
 const next=await run('3');assert.equal(next.chunks.filter(x=>x.startsWith('id:')).length,0);assert.ok(auth>0);
});
test('SSE denies unauthenticated requests before DB, ends on revoked account and bounds parallel streams',async()=>{
 let n=0,release;
 const route=createJobStreamRoute({maxStreams:1,read:async()=>{n++;return [row(n)];},wait:()=>new Promise(resolve=>{release=resolve;})});
 const args={path,method:'GET',owner,req:{headers:{}},res:response(),reauthorize:async()=>other};
 await assert.rejects(route({...args,owner:''}),{status:401});assert.equal(n,0);
 await assert.rejects(route({...args,req:{headers:{'last-event-id':'no'}}}),{status:400});assert.equal(n,0);
 const pending=route(args);await new Promise(resolve=>setImmediate(resolve));assert.equal(n,1);
 await assert.rejects(route({...args,owner:other,res:response()}),{status:429});release();await pending;
 assert.equal(args.res.writableEnded,true);assert.equal(args.res.chunks.filter(x=>x.startsWith('id:')).length,1);
 const done=response();done.write=()=>false;await route({...args,owner:other,res:done});assert.equal(done.writableEnded,true);
});
test('SSE does not leave an unopened response hanging on deadline or disconnected client',async()=>{
 let t=0,reads=0;const route=createJobStreamRoute({now:()=>++t,maxDurationMs:1,read:async()=>{reads++;return [];}});
 const args={path,method:'GET',owner,req:{headers:{}},res:response()};
 await assert.rejects(route(args),{status:503});assert.equal(reads,0);
 const closed=response();closed.destroyed=true;assert.equal(await route({...args,res:closed}),true);assert.equal(reads,0);
});
test('permission history exposes only Web lifecycle fields, owner scoped, disabled is 503',async()=>{
 let result,reads=0;
 const args={path:'/v1/local-agent/permission-history',method:'GET',owner,enabled:true,db:{query:async(sql,p)=>{reads++;assert.deepEqual(p,[owner]);assert.match(sql,/c.owner_id=\$1/);assert.match(sql,/d.owner_id=c.owner_id/);assert.match(sql,/LIMIT 100/);assert.doesNotMatch(sql,/credential_hash|session_id|hub_local_agent_audit|SELECT \*/i);return {rows:[{id:jobId,device_id:conversationId,name:'Desktop',created_at:new Date(),expires_at:new Date(),revoked_at:null,device_revoked_at:null,credential_hash:'fixture',session_id:'fixture'}]};}},send:(_r,status,body)=>result={status,body}};
 await assert.rejects(localAgentAccountRoute({...args,enabled:false}),{status:503});assert.equal(reads,0);
 await localAgentAccountRoute(args);assert.equal(result.status,200);assert.deepEqual(Object.keys(result.body.items[0]).sort(),['id','device_id','name','created_at','expires_at','revoked_at','device_revoked_at'].sort());
});
test('migration serializes same-conversation revisions and grants sequence/function only',async()=>{
 const sql=readFileSync(new URL('../migrations/021_job_stream.sql',import.meta.url),'utf8');
   assertIsolatedMigration('021_job_stream.sql',sql);
 assertIsolatedMigration('021_job_stream.sql',sql.replace(/\r?\n/g,'\r\n'));
 assert.throws(()=>assertIsolatedMigration('020_other.sql',sql));
 for(const suffix of ['SET search_path=public;','SET LOCAL search_path=pg_catalog;','ALTER ROLE fixture LOGIN;','SELECT * FROM auth.users;','SECURITY DEFINER'])assert.throws(()=>assertIsolatedMigration('021_job_stream.sql',sql+'\n'+suffix));
 assert.match(sql,/pg_advisory_xact_lock\(20821,hashtext\(oid::text\|\|':'\|\|cid::text\)\)/);
 assert.match(sql,/BEFORE INSERT OR UPDATE OF state,result/);assert.match(sql,/BEFORE INSERT ON hub_job_cancel_requests/);
 assert.match(sql,/MAXVALUE 999999999999999 NO CYCLE/);assert.match(sql,/REVOKE ALL ON SEQUENCE hub_job_stream_seq FROM PUBLIC/);
 const calls=[];await installJobStreamPolicy({query:async sql=>calls.push(sql)},{schema:'fixture_schema',api:'fixture_api',worker:'fixture_worker'});
 assert.deepEqual(calls,['GRANT USAGE ON SEQUENCE fixture_schema.hub_job_stream_seq TO fixture_api,fixture_worker','GRANT EXECUTE ON FUNCTION fixture_schema.hub_assign_job_stream_seq() TO fixture_api,fixture_worker']);
 await assert.rejects(installJobStreamPolicy({query:async()=>assert.fail()},{schema:'bad;sql',api:'fixture_api',worker:'fixture_worker'}));
});
