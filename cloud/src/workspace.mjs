import {randomUUID} from 'node:crypto';
const kinds=new Set(['chat','note','settings','harness','memory','knowledge','skill']);
const idPattern=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export function recordInput(input){
  if(!kinds.has(input.kind)||!idPattern.test(input.id)||!Number.isSafeInteger(input.revision)||input.revision<0||input.revision>=2147483647||typeof input.content!=='string'||input.content.length>10000||!input.content.trim())throw Object.assign(Error('Invalid workspace record'),{status:400});
  return {kind:input.kind,id:input.id,revision:input.revision,content:input.content};
}
export function taskInput(input){
  if(typeof input.title!=='string'||!input.title.trim()||input.title.length>200||input.deviceId!=null&&!idPattern.test(input.deviceId))throw Object.assign(Error('Invalid task'),{status:400});
  return {title:input.title.trim(),deviceId:input.deviceId||null};
}
export async function workspaceRoute({path,method,owner,db,req,res,body,send,transaction,fail}){
  if(path==='/v1/workspace/records'&&method==='GET'){
        const url=new URL(req.url||'/','http://localhost'),kind=url.searchParams.get('kind'),search=url.searchParams.get('q');
    if(kind&&!kinds.has(kind)||search&&search.length>200)fail(400,'Invalid record filter');
    const result=await db.query("SELECT kind,record_id AS id,revision,content,updated_at FROM hub_workspace_records WHERE owner_id=$1 AND ($2::text IS NULL OR kind=$2) AND ($3::text IS NULL OR strpos(lower(content #>> '{}'),lower($3))>0) ORDER BY updated_at DESC LIMIT 100",[owner,kind||null,search||null]);
    send(res,200,{items:result.rows});return true;
  }
  if(path==='/v1/workspace/records'&&method==='PUT'){
    const i=recordInput(await body(req,65536));
    const result=await transaction(async client=>{
      await client.query('SELECT pg_advisory_xact_lock(hashtext($1))',[owner]);
      if(i.revision===0){
        const count=await client.query('SELECT count(*)::int AS n FROM hub_workspace_records WHERE owner_id=$1',[owner]);
        if(count.rows[0].n>=500)fail(409,'Workspace record limit reached');
        return client.query('INSERT INTO hub_workspace_records(owner_id,kind,record_id,revision,content) VALUES($1,$2,$3,1,$4::jsonb) ON CONFLICT DO NOTHING RETURNING revision',[owner,i.kind,i.id,JSON.stringify(i.content)]);
      }
      return client.query('UPDATE hub_workspace_records SET revision=revision+1,content=$5::jsonb,updated_at=now() WHERE owner_id=$1 AND kind=$2 AND record_id=$3 AND revision=$4 RETURNING revision',[owner,i.kind,i.id,i.revision,JSON.stringify(i.content)]);
    });
    if(!result.rowCount)fail(409,'Record revision conflict');
    send(res,200,{id:i.id,revision:result.rows[0].revision});return true;
  }
  if(path==='/v1/workspace/records'&&method==='DELETE'){
    const i=await body(req);if(!kinds.has(i.kind)||!idPattern.test(i.id)||!Number.isSafeInteger(i.revision))fail(400,'Invalid record');
    const result=await db.query('DELETE FROM hub_workspace_records WHERE owner_id=$1 AND kind=$2 AND record_id=$3 AND revision=$4 RETURNING record_id',[owner,i.kind,i.id,i.revision]);
    if(!result.rowCount)fail(409,'Record revision conflict');
    send(res,200,{ok:true});return true;
  }
  if(path==='/v1/tasks'&&method==='GET'){
    const result=await db.query('SELECT id,title,device_id,state,created_at,updated_at FROM hub_tasks WHERE owner_id=$1 AND request_id IS NULL ORDER BY created_at DESC LIMIT 100',[owner]);
    send(res,200,{items:result.rows,executionEnabled:false});return true;
  }
  if(path==='/v1/tasks'&&method==='POST'){
    const i=taskInput(await body(req));
    const result=await transaction(async client=>{
      await client.query('SELECT pg_advisory_xact_lock(hashtext($1))',[owner]);
      const count=await client.query('SELECT count(*)::int AS n FROM hub_tasks WHERE owner_id=$1',[owner]);
      if(count.rows[0].n>=500)fail(409,'Task limit reached');
      if(i.deviceId){const d=await client.query('SELECT id FROM hub_devices WHERE id=$1 AND owner_id=$2 AND revoked_at IS NULL',[i.deviceId,owner]);if(!d.rowCount)fail(404,'Device not found');}
      return client.query("INSERT INTO hub_tasks(id,owner_id,title,device_id,state) VALUES($1,$2,$3,$4,'queued') RETURNING id,title,device_id,state",[randomUUID(),owner,i.title,i.deviceId]);
    });
    send(res,201,result.rows[0]);return true;
  }
  const match=path.match(/^\/v1\/tasks\/([0-9a-f-]+)\/(cancel|complete)$/i);
  if(match&&method==='POST'){
    if(!idPattern.test(match[1]))fail(404,'Task not found');
    const result=await db.query("UPDATE hub_tasks SET state=$3,updated_at=now() WHERE owner_id=$1 AND id=$2 AND request_id IS NULL AND state='queued' RETURNING id",[owner,match[1],match[2]==='cancel'?'cancelled':'completed']);
    if(!result.rowCount)fail(409,'Task unavailable');
    send(res,200,{ok:true});return true;
  }
  return false;
}
