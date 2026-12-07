// Deploy as a separate PRIVATE Cloud Run service with IAM invoker checks ON.
// Only Cloud Tasks dispatch identity is granted invoker; headers are NOT auth.
import {createServer} from 'node:http';
import pg from 'pg';
import {config} from './config.mjs';
import {textConfig} from './intelligence.mjs';
import {eventConfig,processEventJob} from './event-headless.mjs';
import {runtimeConfig} from '../runtime/worker-client.mjs';
import {entitlementConfig} from './compute-entitlements.mjs';
import {watchCancellation} from './job-cancellation.mjs';
import {pushConfig,deliverJobPush} from './push.mjs';
const eventPush=process.env.TOMNY_EVENT_PUSH_ENABLED==='true'?pushConfig():null;
const entitlements=entitlementConfig();
// Always persist execution evidence before settlement in the deployed worker.
const durableReceipts=true;
const event=eventConfig(process.env,{workerOnly:true}),cfg=config(),text=textConfig(process.env,{headlessOnly:true}),runtime=runtimeConfig();
if(!event||!cfg.database||!text||!runtime||runtime.authMode!=='cloud-run'||process.env.TOMNY_EVENT_WORKER_PRIVATE!=='true')throw Error('Private event worker not configured');
const db=new pg.Pool({connectionString:cfg.database,max:2,connectionTimeoutMillis:5000,idleTimeoutMillis:5000,keepAlive:false});
// Refuse to accept tasks if the release schema or service grants are missing.
const receiptAccess=await db.query("SELECT has_table_privilege(current_user,'hub_runtime_receipts','SELECT') AND has_table_privilege(current_user,'hub_runtime_receipts','INSERT') AS ready");
if(!receiptAccess.rows[0]?.ready)throw Error('Runtime receipt storage unavailable');
const cancelAccess=await db.query("SELECT has_table_privilege(current_user,'hub_job_cancel_requests','SELECT') AS ready");
if(!cancelAccess.rows[0]?.ready)throw Error('Cancellation storage unavailable');
const transaction=async fn=>{const c=await db.connect();try{await c.query('BEGIN');const value=await fn(c);await c.query('COMMIT');return value;}catch(e){await c.query('ROLLBACK');throw e;}finally{c.release();}};
const server=createServer(async(req,res)=>{
 try{
  if(req.method==='GET'&&req.url==='/health'){res.writeHead(200);return res.end('ok');}
  if(req.method!=='POST'||req.url!=='/internal/headless'){res.writeHead(404);return res.end();}
  if(req.headers['x-cloudtasks-queuename']!==event.queue){res.writeHead(403);return res.end();}
  let size=0;const parts=[];for await(const chunk of req){size+=chunk.length;if(size>1024)throw Object.assign(Error('Body limit'),{status:413});parts.push(chunk);}
  const v=JSON.parse(Buffer.concat(parts).toString());
  if(!v||Object.keys(v).some(k=>!['jobId','action'].includes(k)))throw Object.assign(Error('Invalid event'),{status:400});
  await processEventJob({transaction,cfg:text,runtime,jobId:v.jobId,action:v.action,entitlements,durableReceipts,streamPartials:true,watch:job=>watchCancellation(db,job)});
     if(eventPush)await deliverJobPush({transaction,cfg:eventPush,jobId:v.jobId});
   res.writeHead(204);res.end();
 }catch(e){res.writeHead(e.status||503);res.end();}
});
server.requestTimeout=175000;server.headersTimeout=10000;server.listen(cfg.port,'0.0.0.0');
