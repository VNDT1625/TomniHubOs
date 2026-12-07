import {randomUUID,createHash} from 'node:crypto';
import {sendVerifiedDownload} from './byte-range.mjs';
const fail=(status,message)=>{throw Object.assign(Error(message),{status});};
const types=new Set(['text/plain','application/pdf','image/png','image/jpeg','application/octet-stream']);
export function fileInput(input){
  if(typeof input.name!=='string'||!input.name.trim()||input.name.length>160||/[\\/\x00-\x1f\x7f]/.test(input.name)||!types.has(input.mime)||typeof input.base64!=='string'||input.base64.length>1398104||!(/^[A-Za-z0-9+/]*={0,2}$/).test(input.base64))fail(400,'Invalid file');
  const bytes=Buffer.from(input.base64,'base64');
  if(!bytes.length||bytes.length>1048576||bytes.toString('base64')!==input.base64)fail(400,'Invalid file encoding or size');
  return {name:input.name.trim(),mime:input.mime,bytes,sha256:createHash('sha256').update(bytes).digest('hex')};
}
export async function filesRoute({path,method,owner,db,req,res,body,send,transaction}){
  if(path==='/v1/workspace/files'&&method==='GET'){
    const q=await db.query('SELECT id,name,mime,octet_length(bytes) AS size,sha256,created_at FROM hub_cloud_files WHERE owner_id=$1 ORDER BY created_at DESC LIMIT 100',[owner]);
    send(res,200,{items:q.rows,limitBytes:1048576,accountLimitBytes:10485760});return true;
  }
  if(path==='/v1/workspace/files'&&method==='POST'){
    const input=fileInput(await body(req,1500000));
    const q=await transaction(async c=>{
      await c.query('SELECT pg_advisory_xact_lock(hashtext($1))',[owner]);
      const limits=await c.query('SELECT count(*)::int AS n,COALESCE(sum(octet_length(bytes)),0)::int AS size FROM hub_cloud_files WHERE owner_id=$1',[owner]);
      if(limits.rows[0].n>=100||limits.rows[0].size+input.bytes.length>10485760)fail(409,'Storage limit reached');
      return c.query('INSERT INTO hub_cloud_files(id,owner_id,name,mime,bytes,sha256) VALUES($1,$2,$3,$4,$5,$6) RETURNING id,name,mime,octet_length(bytes) AS size,sha256',[randomUUID(),owner,input.name,input.mime,input.bytes,input.sha256]);
    });
    send(res,201,q.rows[0]);return true;
  }
  const m=path.match(/^\/v1\/workspace\/files\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i);
  if(m&&method==='GET'){
    const q=await db.query('SELECT bytes,sha256 FROM hub_cloud_files WHERE id=$1 AND owner_id=$2',[m[1],owner]);
    if(!q.rowCount)fail(404,'File not found');
    const row=q.rows[0];
    if(createHash('sha256').update(row.bytes).digest('hex')!==row.sha256)fail(503,'File integrity failure');
        sendVerifiedDownload(req,res,row.bytes,row.sha256,'tomny-file.bin');return true;
  }
  if(m&&method==='DELETE'){
    const q=await db.query('DELETE FROM hub_cloud_files WHERE id=$1 AND owner_id=$2 RETURNING id',[m[1],owner]);if(!q.rowCount)fail(404,'File not found');
    send(res,200,{ok:true});return true;
  }
  return false;
}
