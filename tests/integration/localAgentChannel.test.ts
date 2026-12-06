import { it, expect, vi } from 'vitest';
import { randomUUID, randomBytes, createHash } from 'node:crypto';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { createRequire } from 'node:module';
import { createLocalAgentChannel } from '@process/services/security/accountSession/localAgentChannel';
import { dispatchPending, newConversation, pendingRequest } from '../../cloud/web/chat-workspace.js';
import {installRuntime019Policy} from '../../cloud/tools/pilot-role-policy.mjs';
import { localAgentAccountRoute, localAgentDeviceRoute } from '../../cloud/src/local-agent-channel.mjs';

it.skipIf(!process.env.TOMNY_LOCAL_CHANNEL_TEST_DB)('Web → SQL queue → Desktop Core port → Web, including lost response and revoked session', async () => {
  const url=new URL(process.env.TOMNY_LOCAL_CHANNEL_TEST_DB!);
  expect(url.hostname).toBe('127.0.0.1');
  expect(url.pathname).toBe('/tomny_channel_test');
  const {Client}=createRequire(resolve('cloud/package.json'))('pg');
  const db=new Client({connectionString:url.href});
  const root=await mkdtemp(join(tmpdir(),'tomny-channel-'));
  const owner=randomUUID(),device=randomUUID(), enrollment=randomBytes(32).toString('base64url');
  const session=()=>({subjectId:owner,accessToken:'fixture-account'});
  await db.connect();
  try {
    const migrations=await readFile('cloud/src/migrate.mjs','utf8');
    for(const [,file] of migrations.matchAll(/'([0-9]{3}_[a-z_]+\.sql)'/g))await db.query(await readFile(join('cloud/migrations',file),'utf8'));
    await db.query("INSERT INTO hub_devices(id,owner_id,name,platform,credential_hash) VALUES($1,$2,'Test','desktop',$3)",[device,owner,createHash('sha256').update(enrollment).digest('hex')]);
        await db.query('CREATE ROLE channel_api NOLOGIN');
    await db.query('CREATE ROLE channel_worker NOLOGIN');
    await db.query('CREATE TABLE hub_pilot_config(singleton boolean primary key,owner_id uuid not null)');
    await db.query('INSERT INTO hub_pilot_config VALUES(true,$1)',[owner]);
    await db.query('GRANT SELECT ON hub_pilot_config,hub_devices TO channel_api');
    await db.query('CREATE POLICY device_read ON hub_devices FOR SELECT TO channel_api USING(owner_id=(SELECT owner_id FROM hub_pilot_config WHERE singleton))');
    await installRuntime019Policy(db,{schema:'public',api:'channel_api',worker:'channel_worker'});
    await db.query('SET ROLE channel_api');
    const transaction=async(fn:Function)=>{await db.query('BEGIN');try{const r=await fn(db);await db.query('COMMIT');return r;}catch(e){await db.query('ROLLBACK');throw e;}};
    let wrongSession=false, loseAck=true, tamperClaim=false, reoffer=false;
    let lastClaim:any;
    const call=async(path:string,method:string,credential:string,input?:any)=>{
      let result:any;
      const handler=path.startsWith('/v1/local-agent-channel/')?localAgentDeviceRoute:localAgentAccountRoute;
      if(handler===localAgentAccountRoute)expect(credential).toBe(session().accessToken);
      await handler({path,method,credential,owner,db,transaction,enabled:true,body:async()=>wrongSession&&path.endsWith('/claim')?{sessionId:randomUUID()}:input,send:(_:unknown,status:number,value:unknown)=>{expect(status).toBeLessThan(300);result=value;}});
      if(path.endsWith('/claim')){
        if(result.job)lastClaim=structuredClone(result.job);
        if(tamperClaim && result.job)result.job.session_id=randomUUID();
        if(reoffer)result.job=structuredClone(lastClaim);
      }
      if(loseAck&&path.endsWith('/finish')){loseAck=false;throw Error('lost acknowledgement');}
      return result;
    };
    const account=(path:string,method:string,input?:any)=>call(path,method,session().accessToken,input);
    const chat=newConversation(randomUUID());
    const history=async()=>(await account('/v1/local-agent/jobs/'+chat.id,'GET')).items;
    const execute=vi.fn(async ({requestId,signal})=>{
      expect(signal.aborted).toBe(false);expect(requestId).toBe(chat.data.pending.requestId);
      expect((await history())[0].state).toBe('running');
      return 'Desktop Core fixture result';
    });
    const desktop=createLocalAgentChannel({root,session,device:async()=>({id:device,credential:enrollment}),call,execute});
    await desktop.enable();
    const channels=(await account('/v1/local-agent/channels','GET')).items;
    expect(channels).toHaveLength(1);
    chat.data.pending=pendingRequest('local-agent','Run local fixture',randomUUID(),channels[0].id);
    const first=await dispatchPending(account,chat);
    expect((await dispatchPending(account,chat)).id).toBe(first.id);
    wrongSession=true;
    await expect(desktop.poll()).rejects.toMatchObject({status:403});
    expect(execute).not.toHaveBeenCalled();
    wrongSession=false;
    await expect(desktop.poll()).rejects.toThrow('lost acknowledgement');
    await desktop.poll();
    expect(execute).toHaveBeenCalledTimes(1);
    expect(await history()).toMatchObject([{id:first.id,state:'completed',result:'Desktop Core fixture result'}]);
    await expect(call('/v1/local-agent-channel/'+channels[0].id+'/claim','POST',enrollment,{})).rejects.toMatchObject({status:401});
    reoffer=true;
    await expect(desktop.poll()).rejects.toMatchObject({status:409});
    expect(execute).toHaveBeenCalledTimes(1);
    reoffer=false;
    await desktop.disable();
    expect(desktop.enabled()).toBe(false);
    await desktop.poll();
    expect((await account('/v1/local-agent/channels','GET')).items).toHaveLength(0);
    await desktop.enable();
    const fresh=(await account('/v1/local-agent/channels','GET')).items[0];
    chat.data.pending=pendingRequest('local-agent','Wrong inbound session',randomUUID(),fresh.id);
    await dispatchPending(account,chat);tamperClaim=true;
    await expect(desktop.poll()).rejects.toThrow('Invalid Local Agent claim');
    expect(execute).toHaveBeenCalledTimes(1);
    await desktop.disable();
        await db.query('RESET ROLE');
    const audits=await db.query("SELECT event,count(*)::int n FROM hub_local_agent_audit GROUP BY event");
    expect(audits.rows).toContainEqual({event:'completed',n:1});
  } finally {await db.end();await rm(root,{recursive:true,force:true});}
},30000);
