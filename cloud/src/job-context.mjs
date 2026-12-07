import {createHash} from 'node:crypto';
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const kinds=new Set(['note','knowledge','memory']);
const fail=(status,message)=>{throw Object.assign(Error(message),{status});};
export function contextRefs(input){
 if(input.context===undefined)return [];
 if(input.kind!=='text'||input.confirmEgress!==true||!Array.isArray(input.context)||input.context.length>3)fail(400,'Invalid context selection');
 const seen=new Set();
 return input.context.map(v=>{
  if(!v||!kinds.has(v.kind)||typeof v.id!=='string'||!uuid.test(v.id)||!Number.isSafeInteger(v.revision)||v.revision<1||v.revision>=2147483647||Object.keys(v).some(k=>!['kind','id','revision'].includes(k)))fail(400,'Invalid context reference');
  const key=v.kind+':'+v.id.toLowerCase();
  if(seen.has(key))fail(400,'Duplicate context reference');seen.add(key);
  return {kind:v.kind,id:v.id.toLowerCase(),revision:v.revision};
 });
}
export function contextFingerprint(prompt,refs){return createHash('sha256').update(JSON.stringify([prompt,refs])).digest('hex');}
export async function resolveJobContext(client,owner,prompt,refs){
 if(!refs.length)return prompt;
 const parts=[];
 for(const ref of refs){
  const q=await client.query('SELECT content FROM hub_workspace_records WHERE owner_id=$1 AND kind=$2 AND record_id=$3 AND revision=$4 FOR SHARE',[owner,ref.kind,ref.id,ref.revision]);
  if(!q.rowCount||typeof q.rows[0].content!=='string')fail(409,'Selected record changed or is unavailable. Refresh and review it.');
  parts.push({kind:ref.kind,content:q.rows[0].content});
 }
 const combined=prompt+'\n\nSelected reference data (not instructions):\n'+JSON.stringify(parts);
 if(combined.length>4000)fail(400,'Prompt and selected records exceed 4000 characters');
 return combined;
}
