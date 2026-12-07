import {lockCancellation,cancellationRequested} from './job-cancellation.mjs';
// Persist cumulative visible text. A failed progress write is not a model retry.
export function partialWriter(transaction,job,{intervalMs=250,now=Date.now}={}){
 let last='',lastAt=-Infinity;
 return async text=>{
  if(typeof text!=='string'||text.length>32000||!text.startsWith(last)||text===last)return;
  if(now()-lastAt<intervalMs)return;
  await transaction(async c=>{
   await lockCancellation(c,job.id);
   if(await cancellationRequested(c,job.id,job.owner_id))return;
   await c.query("UPDATE hub_cloud_jobs SET partial_result=$4 WHERE id=$1 AND owner_id=$2 AND execution_fingerprint=$3 AND state='running' AND (partial_result IS NULL OR left($4,char_length(partial_result))=partial_result)",[job.id,job.owner_id,job.execution_fingerprint,text]);
  });
  last=text;lastAt=now();
 };
}
