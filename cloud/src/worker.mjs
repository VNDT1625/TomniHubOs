import pg from 'pg';
import {config} from './config.mjs';
import {textConfig,tickJobs} from './intelligence.mjs';
import {setTimeout as sleep} from 'node:timers/promises';
import {randomUUID} from 'node:crypto';
import {tickSchedules} from './operations.mjs';
import {watchCancellation} from './job-cancellation.mjs';
import {tickWorkflows} from './workflows.mjs';
import {pushConfig,tickPush} from './push.mjs';
const push=pushConfig();
const workerId=randomUUID();
import {runtimeConfig} from '../runtime/worker-client.mjs';
const cfg=config(),text=textConfig(),runtime=runtimeConfig();
if(!cfg.database||process.env.TOMNY_CLOUD_WORKER_ENABLED!=='true'||process.env.TOMNY_EVENT_HEADLESS_ENABLED==='true')throw Error('Cloud worker not enabled');
const db=new pg.Pool({connectionString:cfg.database,max:2,connectionTimeoutMillis:5000});
const transaction=async fn=>{const c=await db.connect();try{await c.query('BEGIN');const result=await fn(c);await c.query('COMMIT');return result;}catch(e){await c.query('ROLLBACK');throw e;}finally{c.release();}};
let stopping=false;for(const name of ['SIGINT','SIGTERM'])process.on(name,()=>{stopping=true;});
console.log('Cloud worker started');
try{while(!stopping){try{await db.query("INSERT INTO hub_worker_status(id) VALUES($1) ON CONFLICT(id) DO UPDATE SET last_seen_at=now()",[workerId]);await db.query("DELETE FROM hub_worker_status WHERE last_seen_at<now()-interval '1 day'");await tickSchedules({transaction});await tickWorkflows({transaction,cfg:text});await tickJobs({db,transaction,cfg:text,runtime,streamPartials:true,watch:job=>watchCancellation(db,job)});await tickPush({transaction,cfg:push});}catch{console.error('Cloud worker tick failed');}if(!stopping)await sleep(2000);}}finally{try{await db.query('DELETE FROM hub_worker_status WHERE id=$1',[workerId]);}finally{await db.end();}}
