import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { mkdir, open } from 'node:fs/promises';
import { join } from 'node:path';
import { redactSensitiveText } from '@process/agentRuntime/agentMesh/security';

const uuid = /^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/i;
type Session = { subjectId: string; accessToken: string };
type Job = { id: string; channel_id: string; session_id: string; owner_id: string; request_id: string; prompt: string; state: string };
type Receipt = { jobId: string; requestId: string; state: 'completed'|'uncertain'; result: string|null };
type Lease = { id: string; owner: string; sessionId: string; credential: string; stop: AbortController; receipt?: Receipt };
type Ports = {
  root: string; session(): Session; device(owner: string): Promise<{id:string}|null>;
  call(route: string, method: string, credential: string, input?: unknown): Promise<any>;
  execute(input: {ownerId:string;sessionId:string;requestId:string;prompt:string;workspace:string;signal:AbortSignal}):Promise<string>;
};
export function createLocalAgentChannel(p: Ports) {
  let lease: Lease | undefined;
  let generation = 0, busy = false;
  function stop() { generation++; lease?.stop.abort(); lease=undefined; }
  function current(l: Lease) { return l===lease && !l.stop.signal.aborted && p.session().subjectId===l.owner; }
  async function disable() {
    const old=lease;
    stop();
    if(old) await p.call('/v1/local-agent-channel/'+old.id+'/disable','POST',old.credential,{sessionId:old.sessionId});
  }
  async function enable() {
    if(lease && current(lease)) return;
    stop();
    const version=generation, s=p.session(), record=await p.device(s.subjectId);
    if(!record) throw Error('Cloud device not enrolled');
    const check=()=>{if(version!==generation || p.session().subjectId!==s.subjectId) throw Error('Local channel cancelled');};
    check();
    // Revoke any abandoned lease belonging to this installation after a restart.
    const old=await p.call('/v1/local-agent/channels','GET',s.accessToken);
    for(const row of old.items) if(row.device_id===record.id && uuid.test(row.id)) {
      check(); await p.call('/v1/local-agent/channels/'+row.id+'/disable','POST',s.accessToken,{});
    }
    check();
    const credential='tnj1_'+randomBytes(32).toString('base64url'), sessionId=randomUUID();
    const row=await p.call('/v1/local-agent/channels','POST',s.accessToken,{deviceId:record.id,sessionId,credentialHash:createHash('sha256').update(credential).digest('hex')});
    if(!uuid.test(row.id)||row.device_id!==record.id||row.session_id!==sessionId) throw Error('Invalid Local channel');
    check(); lease={id:row.id,owner:s.subjectId,sessionId,credential,stop:new AbortController()};
  }
  async function poll() {
    const l=lease;
    if(!l || busy || !current(l)) return;
    busy=true;
    const route='/v1/local-agent-channel/'+l.id;
    try {
      if(!l.receipt) {
        const {job}: {job:Job|null}=await p.call(route+'/claim','POST',l.credential,{sessionId:l.sessionId});
        if(!job || !current(l)) return;
        if(job.session_id!==l.sessionId||job.channel_id!==l.id||job.owner_id!==l.owner||job.state!=='running'||!uuid.test(job.request_id)||!uuid.test(job.id)||typeof job.prompt!=='string'||!job.prompt.trim()||job.prompt.length>4000) throw Error('Invalid Local Agent claim');
        const root=join(p.root,l.owner), journal=join(root,'requests'), workspace=join(root,'workspace');
        await mkdir(journal,{recursive:true,mode:0o700}); await mkdir(workspace,{recursive:true,mode:0o700});
        const receipt:Receipt={jobId:job.id,requestId:job.request_id,state:'uncertain',result:null};
        try {
          const marker=await open(join(journal,job.request_id.toLowerCase()),'wx',0o600);
          try {await marker.writeFile(JSON.stringify({channel:l.id,job:job.id,session:l.sessionId}));await marker.sync();}finally{await marker.close();}
          if(!current(l)) return;
          const result=await p.execute({ownerId:l.owner,sessionId:l.sessionId,requestId:job.request_id,prompt:job.prompt,workspace,signal:l.stop.signal});
          const text=redactSensitiveText(result).text.trim().slice(0,16000);
          if(text){receipt.state='completed';receipt.result=text;}
        } catch { /* Existing marker or interrupted execution: never replay. */ }
        l.receipt=receipt;
      }
      if(current(l)) {
        await p.call(route+'/finish','POST',l.credential,{sessionId:l.sessionId,...l.receipt});
        l.receipt=undefined;
      }
    } catch(e) {
      if((e as {status?:number}).status===401 && lease===l) stop();
      throw e;
    } finally {busy=false;}
  }
  return {enable,disable,poll,stop,enabled:()=>!!lease && current(lease)};
}
