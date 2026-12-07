import {createHash} from 'node:crypto';
export const syncKinds=new Set(['chat','note','settings','harness','memory','knowledge','skill']);
export function snapshotVersion(items){
 const hash=createHash('sha256');
 for(const item of items)hash.update(JSON.stringify([item.kind,item.id,item.revision,item.content])+'\n');
 return hash.digest('hex');
}
export async function syncRoute({path,method,owner,db,req,res,send}){
 if(path!=='/v1/workspace/snapshot'||method!=='GET')return false;
 const u=new URL(req.url,'http://localhost'),kind=u.searchParams.get('kind'),known=u.searchParams.get('known');
 if(!syncKinds.has(kind)||known!==null&&!/^[a-f0-9]{64}$/.test(known))throw Object.assign(Error('Invalid snapshot filter'),{status:400});
 // One consistent ordered snapshot per kind; deleted records disappear from the replacement view.
 const q=await db.query('SELECT kind,record_id AS id,revision,content,updated_at FROM hub_workspace_records WHERE owner_id=$1 AND kind=$2 ORDER BY record_id LIMIT 501',[owner,kind]);
 if(q.rows.length>500)throw Object.assign(Error('Snapshot exceeds supported limits'),{status:503});
 const version=snapshotVersion(q.rows);
 send(res,200,{kind,version,unchanged:known===version,...(known===version?{}:{items:q.rows})});return true;
}
