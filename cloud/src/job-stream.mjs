// Authenticated cumulative snapshots of actual visible model text.
// Only while a client connects; bounded duration, no idle service or DB listener.
import {setTimeout as sleep} from 'node:timers/promises';
const uuid=/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
const states=new Set(['queued','running','cancel_requested','completed','failed','cancelled','uncertain']);
const fail=(status,message)=>{throw Object.assign(Error(message),{status});};
export function streamCursor(value){
 if(value===undefined)return 0;
 if(typeof value!=='string'||!/^\d{1,15}$/.test(value))fail(400,'Invalid Last-Event-ID');
 return Number(value);
}
export async function readJobSnapshots(db,owner,conversationId,cursor){
 const q=await db.query({text:"SELECT j.id AS job_id,j.conversation_id,GREATEST(j.stream_seq,c.stream_seq) AS sequence,CASE WHEN j.state='running' AND c.job_id IS NOT NULL THEN 'cancel_requested' ELSE j.state END AS state,j.result,j.partial_result FROM hub_cloud_jobs j LEFT JOIN hub_job_cancel_requests c ON c.job_id=j.id AND c.owner_id=j.owner_id WHERE j.owner_id=$1 AND j.conversation_id=$2 AND j.kind='headless' AND GREATEST(j.stream_seq,c.stream_seq)>$3 ORDER BY sequence LIMIT 64",values:[owner,conversationId,cursor],query_timeout:3000});
 return q.rows;
}
export function snapshotFrames(rows,conversationId,cursor){
 const frames=[];
 for(const row of rows){
  const sequence=Number(row.sequence);
  if(!Number.isSafeInteger(sequence)||sequence<=cursor||sequence>999999999999999||row.conversation_id!==conversationId||!uuid.test(row.job_id??'')||!states.has(row.state))continue;
  const data={conversationId,jobId:row.job_id,state:row.state};
    if(row.state==='completed'&&typeof row.result==='string')data.partialResult=row.result.slice(0,131072);
  else if(row.state==='running'&&typeof row.partial_result==='string')data.partialResult=row.partial_result.slice(0,32000);
  const encoded=JSON.stringify(data);
  // Client parser caps frames; polling remains authoritative for oversized results.
  if(encoded.length>500000)delete data.partialResult;
  frames.push({sequence,text:'id: '+sequence+'\nevent: job\ndata: '+JSON.stringify(data)+'\n\n'});cursor=sequence;
 }
 return {frames,cursor};
}
export function createJobStreamRoute({maxStreams=2,maxDurationMs=25000,pollMs=1500,heartbeatMs=7500,now=Date.now,wait=(ms,signal)=>sleep(ms,undefined,{signal}),read=readJobSnapshots}={}){
 const active=new Set();
 return async function jobStreamRoute({path,method,owner,db,req,res,reauthorize}){
  const m=path.match(/^\/v1\/headless\/jobs\/([a-f0-9-]+)\/events$/i);
  if(!m||method!=='GET')return false;
  if(!uuid.test(m[1]))fail(404,'Conversation not found');
  if(!uuid.test(owner??''))fail(401,'Unauthorized');
  const conversationId=m[1].toLowerCase(),key=owner.toLowerCase();
  let cursor=streamCursor(req.headers?.['last-event-id']);
    if(res.destroyed||res.writableEnded)return true;
  if(active.has(key)||active.size>=maxStreams)fail(429,'Live update capacity reached');
  active.add(key);
  const controller=new AbortController(),signal=controller.signal;
  const close=()=>controller.abort();
  res.once('close',close);
  const timeout=setTimeout(close,maxDurationMs);timeout.unref?.();
  const deadline=now()+maxDurationMs;
    let opened=false,lastWrite=now(),lastAuth=now();
  try{
   while(!signal.aborted&&now()<deadline){
        const rows=await read(db,owner,conversationId,cursor);
    if(signal.aborted)break;
    // Initial authentication is performed by the HTTP router. Recheck before
    // emitting new data and periodically while idle, not on every empty poll.
    if(opened&&reauthorize&&(rows.length||now()-lastAuth>=10000)){
     if(await reauthorize()!==owner)fail(401,'Unauthorized');
     lastAuth=now();
    }
    if(signal.aborted)break;
    if(!opened){res.writeHead(200,{'content-type':'text/event-stream; charset=utf-8','cache-control':'no-store, no-transform','x-content-type-options':'nosniff','x-accel-buffering':'no'});opened=true;if(!res.write(': connected\n\n'))break;lastWrite=now();}
    const batch=snapshotFrames(rows,conversationId,cursor);
    for(const frame of batch.frames){
     if(signal.aborted||!res.write(frame.text)){close();break;}
     cursor=frame.sequence;lastWrite=now();
    }
    if(signal.aborted)break;
    if(now()-lastWrite>=heartbeatMs){if(!res.write(': heartbeat\n\n'))break;lastWrite=now();}
    await wait(pollMs,signal);
   }
  }catch(e){if(!opened&&!signal.aborted)throw e;}
  finally{clearTimeout(timeout);res.removeListener('close',close);active.delete(key);if(opened&&!res.destroyed&&!res.writableEnded)res.end();}
    if(!opened&&!res.destroyed&&!res.writableEnded)fail(503,'Live updates unavailable');
  return true;
 };
}
export const jobStreamRoute=createJobStreamRoute();
