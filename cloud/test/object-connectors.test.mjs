import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {objectConfig,createObjectStore,objectKey,objectInput,verifiedBytes,objectsRoute} from '../src/object-storage.mjs';
import {connectorConfig,encryptCredential,decryptCredential,validToken,githubRead,connectorsRoute} from '../src/connectors.mjs';
const owner='11111111-1111-1111-1111-111111111111',other='22222222-2222-2222-2222-222222222222',id='33333333-3333-3333-3333-333333333333';
const bytes=Buffer.from('example file'),sha256=createHash('sha256').update(bytes).digest('hex');
const item={requestId:id,name:'test.txt',size:bytes.length,sha256};
test('object storage opt-in and fixed private bucket',async()=>{
 assert.equal(objectConfig({}),null);assert.equal(await createObjectStore(null),null);
 assert.throws(()=>objectConfig({TOMNY_OBJECT_STORAGE_ENABLED:'true',TOMNY_OBJECT_STORAGE_ENDPOINT:'http://example.com'}));
 assert.equal(objectKey(owner,id),'tomny-workspace/v1/'+owner+'/'+id);
 assert.throws(()=>objectKey('../bad',id));
});
test('validate object size, filename and SHA-256',async()=>{
 assert.deepEqual(objectInput(item),item);
 for(const value of [{...item,name:'../test'},{...item,size:16777217},{...item,sha256:'x'}])assert.throws(()=>objectInput(value),{status:400});
 assert.deepEqual(await verifiedBytes([bytes],bytes.length,sha256),bytes);
 await assert.rejects(verifiedBytes([bytes],bytes.length,'0'.repeat(64)),{status:400});
 await assert.rejects(verifiedBytes([bytes],bytes.length-1,sha256),{status:413});
});
test('object download denies foreign ownership before touching bucket',async()=>{
 const c={query:async(sql,params)=>{assert.deepEqual(params,[id,owner]);return {rowCount:0};}};
 const store={get:()=>{throw Error('must not access bucket');}};
 await assert.rejects(objectsRoute({path:'/v1/workspace/objects/'+id,method:'GET',owner,store,transaction:fn=>fn(c)}),{status:404});
 await assert.rejects(objectsRoute({path:'/v1/workspace/objects',method:'GET',owner,store:null}),{status:503});
});
test('reserved object uploaded only after verification',async()=>{
 const e={id,owner_id:owner,name:item.name,size:item.size,sha256,state:'pending'};let writes=0;let result;
 const db={query:async()=>({rowCount:1,rows:[e]})};
 const c={query:async(sql,params)=>{assert.deepEqual(params,[id,owner]);return {rowCount:1,rows:[sql.startsWith('UPDATE')?{...e,state:'ready'}:e]};}};
 const req=Object.assign([bytes],{headers:{'content-type':'application/octet-stream','content-length':String(bytes.length)}});
 const common={path:'/v1/workspace/objects/'+id,method:'PUT',owner,db,req,store:{put:async(key,b)=>{writes++;assert.equal(key,objectKey(owner,id));assert.deepEqual(b,bytes);}},transaction:fn=>fn(c),send:(r,s,v)=>{result=v;}};
 await objectsRoute(common);assert.equal(writes,1);assert.equal(result.state,'ready');
 await assert.rejects(objectsRoute({...common,req:Object.assign([Buffer.alloc(bytes.length)],{headers:req.headers})}),{status:400});assert.equal(writes,1);
});
test('encrypted connector credential bound to owner and authenticated ciphertext',()=>{
 assert.equal(connectorConfig({}),null);
 const key=Buffer.alloc(32,5),token='github_pat_'+'a'.repeat(30);
 assert.ok(validToken(token));assert.equal(validToken('ghp_'+'a'.repeat(30)),false);
 const ciphertext=encryptCredential(key,owner,token);assert.ok(!ciphertext.includes(token));
 assert.equal(decryptCredential(key,owner,ciphertext),token);
 assert.throws(()=>decryptCredential(key,other,ciphertext));
 assert.throws(()=>decryptCredential(Buffer.alloc(32,6),owner,ciphertext));
});
test('GitHub connector uses fixed read-only routes, limits response fields',async()=>{
 const token='github_pat_'+'a'.repeat(30);
 let calls=0;
 const request=async(url,options)=>{calls++;assert.equal(options.method,'GET');assert.equal(options.redirect,'error');assert.ok(url.startsWith('https://api.github.com/user'));return Response.json([{full_name:'owner/repo',private:true,language:'TypeScript',html_url:'https://evil.example.com'}]);};
 const result=await githubRead(token,'repos',request);
 assert.deepEqual(result,[{name:'owner/repo',private:true,language:'TypeScript',updatedAt:null,url:'https://github.com/owner/repo'}]);
 await assert.rejects(githubRead(token,'https://evil.example.com',request),{status:400});assert.equal(calls,1);
});
test('connector rejects use without owner connection and explicit consent',async()=>{
 const key=Buffer.alloc(32,5),token='github_pat_'+'a'.repeat(30);
 const c={query:async(sql,params)=>{assert.deepEqual(params,[owner]);return {rowCount:0};}};
 const common={owner,config:{key},transaction:fn=>fn(c),request:async()=>{throw Error('must not call provider');}};
 await assert.rejects(connectorsRoute({...common,path:'/v1/connectors/github/repos',method:'GET'}),{status:404});
 await assert.rejects(connectorsRoute({...common,path:'/v1/connectors/github',method:'POST',body:async()=>({token,confirm:false})}),{status:400});
});
