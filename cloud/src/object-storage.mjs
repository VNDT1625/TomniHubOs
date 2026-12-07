import {randomUUID,createHash} from 'node:crypto';
import {sendVerifiedDownload} from './byte-range.mjs';
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const fail=(status,message)=>{throw Object.assign(Error(message),{status});};
export const MAX_OBJECT_BYTES=16*1024*1024;
export const ACCOUNT_OBJECT_BYTES=256*1024*1024;
export function objectConfig(env=process.env){
 if(env.TOMNY_OBJECT_STORAGE_ENABLED!=='true')return null;
 const endpoint=new URL(env.TOMNY_OBJECT_STORAGE_ENDPOINT);
 const bucket=env.TOMNY_OBJECT_STORAGE_BUCKET,region=env.TOMNY_OBJECT_STORAGE_REGION||'auto';
 if(endpoint.protocol!=='https:'||endpoint.username||endpoint.password||endpoint.pathname!=='/'||endpoint.search||endpoint.hash||endpoint.port||!(/^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$/).test(bucket||'')||!(/^[a-z0-9-]{1,40}$/).test(region)||!env.TOMNY_OBJECT_STORAGE_ACCESS_KEY||!env.TOMNY_OBJECT_STORAGE_SECRET_KEY)throw Error('Invalid dedicated object storage configuration');
 return {endpoint:endpoint.origin,bucket,region,accessKeyId:env.TOMNY_OBJECT_STORAGE_ACCESS_KEY,secretAccessKey:env.TOMNY_OBJECT_STORAGE_SECRET_KEY};
}
export function objectKey(owner,id){
 if(!uuid.test(owner)||!uuid.test(id))throw Error('Invalid object identity');
 return 'tomny-workspace/v1/'+owner+'/'+id;
}
export async function createObjectStore(cfg){
 if(!cfg)return null;
 const {S3Client,PutObjectCommand,GetObjectCommand,DeleteObjectCommand}=await import('@aws-sdk/client-s3');
 const client=new S3Client({endpoint:cfg.endpoint,region:cfg.region,forcePathStyle:true,credentials:{accessKeyId:cfg.accessKeyId,secretAccessKey:cfg.secretAccessKey},maxAttempts:1,requestChecksumCalculation:'WHEN_REQUIRED',responseChecksumValidation:'WHEN_REQUIRED'});
 const run=(Command,input)=>client.send(new Command({Bucket:cfg.bucket,...input}),{abortSignal:AbortSignal.timeout(30000)});
 return {
  async put(key,bytes){await run(PutObjectCommand,{Key:key,Body:bytes,ContentType:'application/octet-stream',ContentLength:bytes.length});},
  async get(key){const result=await run(GetObjectCommand,{Key:key});return result.Body;},
  async delete(key){await run(DeleteObjectCommand,{Key:key});},
 };
}
export function objectInput(input){
 if(!uuid.test(input.requestId||'')||typeof input.name!=='string'||!input.name.trim()||input.name.length>160||/[\\/\x00-\x1f\x7f]/.test(input.name)||!Number.isSafeInteger(input.size)||input.size<1||input.size>MAX_OBJECT_BYTES||!(/^[a-f0-9]{64}$/).test(input.sha256||''))fail(400,'Invalid object metadata');
 return {requestId:input.requestId,name:input.name.trim(),size:input.size,sha256:input.sha256};
}
export async function verifiedBytes(stream,size,sha256){
 if(!Number.isSafeInteger(size)||size<1||size>MAX_OBJECT_BYTES)fail(400,'Invalid size');
 const parts=[];let length=0;
 for await(const chunk of stream){const b=Buffer.from(chunk);length+=b.length;if(length>size)fail(413,'Object exceeds declared size');parts.push(b);}
 if(length!==size)fail(400,'Object size mismatch');
 const bytes=Buffer.concat(parts,length);
 if(createHash('sha256').update(bytes).digest('hex')!==sha256)fail(400,'Object checksum mismatch');
 return bytes;
}
function publicObject(row){return {id:row.id,name:row.name,size:row.size,sha256:row.sha256,state:row.state,createdAt:row.created_at};}
let activeTransfers=0;
async function transfer(fn){if(activeTransfers>=2)fail(429,'Storage transfer capacity reached');activeTransfers++;try{return await fn();}finally{activeTransfers--;}}
export async function objectsRoute({path,method,owner,db,req,res,body,send,transaction,store}){
 if(path!=='/v1/workspace/objects'&&!path.startsWith('/v1/workspace/objects/'))return false;
 if(!store)fail(503,'Object storage not configured');
 if(path==='/v1/workspace/objects'&&method==='GET'){
  const q=await db.query('SELECT * FROM hub_objects WHERE owner_id=$1 ORDER BY created_at DESC LIMIT 100',[owner]);
  send(res,200,{items:q.rows.map(publicObject),limitBytes:MAX_OBJECT_BYTES,accountLimitBytes:ACCOUNT_OBJECT_BYTES});return true;
 }
 if(path==='/v1/workspace/objects'&&method==='POST'){
  const i=objectInput(await body(req));
  const row=await transaction(async c=>{
   await c.query('SELECT pg_advisory_xact_lock(hashtext($1))',[owner]);
   const old=await c.query('SELECT * FROM hub_objects WHERE owner_id=$1 AND request_id=$2',[owner,i.requestId]);
   if(old.rowCount){const e=old.rows[0];if(e.name!==i.name||e.size!==i.size||e.sha256!==i.sha256)fail(409,'Request ID conflict');return e;}
   const q=await c.query('SELECT count(*)::int AS n,COALESCE(sum(size),0)::int AS bytes FROM hub_objects WHERE owner_id=$1',[owner]);
   if(q.rows[0].n>=100||q.rows[0].bytes+i.size>ACCOUNT_OBJECT_BYTES)fail(409,'Object storage quota reached');
   return (await c.query("INSERT INTO hub_objects(id,owner_id,request_id,name,size,sha256,state) VALUES($1,$2,$3,$4,$5,$6,'pending') RETURNING *",[randomUUID(),owner,i.requestId,i.name,i.size,i.sha256])).rows[0];
  });
  send(res,201,publicObject(row));return true;
 }
 const m=path.match(/^\/v1\/workspace\/objects\/([0-9a-f-]+)$/i);
 if(!m||!uuid.test(m[1]))fail(404,'Object not found');
 if(!['GET','PUT','DELETE'].includes(method))fail(404,'Not found');
 if(method==='PUT'){
  if(req.headers['content-type']!=='application/octet-stream')fail(415,'Expected binary object');
  await transfer(async()=>{
   const initial=await db.query('SELECT * FROM hub_objects WHERE id=$1 AND owner_id=$2',[m[1],owner]);
   if(!initial.rowCount)fail(404,'Object not found');
   const first=initial.rows[0];
   if(Number(req.headers['content-length'])!==first.size)fail(400,'Content-Length must match reserved size');
   const bytes=await verifiedBytes(req,first.size,first.sha256);
   const row=await transaction(async c=>{
    const q=await c.query('SELECT * FROM hub_objects WHERE id=$1 AND owner_id=$2 FOR UPDATE',[m[1],owner]);
    if(!q.rowCount)fail(404,'Object not found');
    const e=q.rows[0];
    if(e.state==='ready')return e;
    await store.put(objectKey(owner,e.id),bytes);
    return (await c.query("UPDATE hub_objects SET state='ready' WHERE id=$1 AND owner_id=$2 RETURNING *",[e.id,owner])).rows[0];
   });
   send(res,200,publicObject(row));
  });return true;
 }
 if(method==='GET'){
  await transfer(async()=>{
      const {bytes,sha256}=await transaction(async c=>{
    const q=await c.query("SELECT * FROM hub_objects WHERE id=$1 AND owner_id=$2 AND state='ready' FOR SHARE",[m[1],owner]);
    if(!q.rowCount)fail(404,'Object not found');
    const e=q.rows[0];
    try{return {bytes:await verifiedBytes(await store.get(objectKey(owner,e.id)),e.size,e.sha256),sha256:e.sha256};}catch{fail(503,'Object verification failed');}
   });
      sendVerifiedDownload(req,res,bytes,sha256,'tomny-object.bin');
  });return true;
 }
 await transfer(async()=>{
  await transaction(async c=>{
   const q=await c.query('SELECT * FROM hub_objects WHERE id=$1 AND owner_id=$2 FOR UPDATE',[m[1],owner]);if(!q.rowCount)fail(404,'Object not found');
   // Pending reservations can contain a completed PUT after an interrupted DB commit.
   await store.delete(objectKey(owner,m[1]));
   await c.query('DELETE FROM hub_objects WHERE id=$1 AND owner_id=$2',[m[1],owner]);
  });send(res,200,{ok:true});
 });return true;
}
