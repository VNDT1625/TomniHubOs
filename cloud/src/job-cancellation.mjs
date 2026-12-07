// Cancellation is a durable intent, not proof the external provider stopped.
export async function lockCancellation(c,jobId){
 await c.query("SELECT pg_advisory_xact_lock(20820,hashtext(lower($1::text)))",[jobId]);
}
export async function cancellationRequested(c,jobId,owner){
 const q=await c.query('SELECT job_id FROM hub_job_cancel_requests WHERE job_id=$1 AND owner_id=$2',[jobId,owner]);
 return q.rows[0]?.job_id===jobId;
}
// Poll only during an active execution, never while idle. Await the initial
// read before calling the provider, and propagate abort to the transport.
export async function watchCancellation(db,job,{intervalMs=1000}={}){
 const controller=new AbortController();let timer,closed=false,requested=false;
 async function poll(){
  if(closed||controller.signal.aborted)return;
  try{
   const q=await db.query({text:'SELECT job_id FROM hub_job_cancel_requests WHERE job_id=$1 AND owner_id=$2',values:[job.id,job.owner_id],query_timeout:3000});
   if(closed)return;
   if(q.rowCount){requested=true;controller.abort();return;}
  }catch{if(!closed)controller.abort();return;}
  if(!closed){timer=setTimeout(()=>void poll(),intervalMs);timer.unref?.();}
 }
 await poll();
 return {signal:controller.signal,requested:()=>requested,stop(){closed=true;clearTimeout(timer);}};
}
