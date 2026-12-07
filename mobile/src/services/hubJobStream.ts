import type {CloudJob} from './hubCloud';
const UUID=/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
const STATES=new Set(['queued','running','cancel_requested','completed','failed','cancelled','uncertain']);
const TERMINAL=new Set(['completed','failed','cancelled','uncertain']);
export type JobEvent={sequence:number;conversationId:string;jobId:string;state:string;partialResult?:string};
export function createJobEventParser(conversationId:string,cursor=0){
  let buffer='',last=cursor;
  return {
    cursor:()=>last,
    push(chunk:string):JobEvent[]{
      buffer+=chunk;
      const events:JobEvent[]=[];
      for(;;){
        const end=/\r?\n\r?\n/.exec(buffer);
        if(!end){if(buffer.length>520000)throw Error('SSE frame too large');break;}
        const frame=buffer.slice(0,end.index);buffer=buffer.slice(end.index+end[0].length);
        if(frame.length>520000)throw Error('SSE frame too large');
        let id='',event='';const data:string[]=[];
        for(const line of frame.split(/\r?\n/)){
          if(line.startsWith('id:'))id=line.slice(3).trim();
          else if(line.startsWith('event:'))event=line.slice(6).trim();
          else if(line.startsWith('data:'))data.push(line.slice(5).replace(/^ /,''));
        }
        if(event!=='job'||!/^\d{1,15}$/.test(id))continue;
        const sequence=Number(id);if(sequence<=last)continue;
        let value;try{value=JSON.parse(data.join('\n'));}catch{continue;}
        if(!value||value.conversationId!==conversationId||typeof value.jobId!=='string'||!UUID.test(value.jobId)||!STATES.has(value.state))continue;
        if(value.partialResult!==undefined&&(value.state!=='completed'||typeof value.partialResult!=='string'||value.partialResult.length>131072))continue;
        last=sequence;
        events.push({sequence,conversationId,jobId:value.jobId,state:value.state,...(typeof value.partialResult==='string'?{partialResult:value.partialResult}:{})});
      }
      return events;
    }
  };
}
export function applyJobEvent(jobs:CloudJob[],event:JobEvent):CloudJob[]{
  return jobs.map(j=>{
    if(j.id!==event.jobId||j.kind!=='headless'||(TERMINAL.has(j.state)&&j.state!==event.state)||(j.state==='running'&&event.state==='queued')||(j.state==='cancel_requested'&&['queued','running'].includes(event.state)))return j;
    return {...j,state:event.state,result:event.partialResult===undefined?j.result:(j.state==='completed'&&j.result&&j.result.length>=event.partialResult.length?j.result:event.partialResult)};
  });
}
export type LiveMode='connecting'|'live'|'polling';
type StreamResponse={status:number;headers:{get:(name:string)=>string|null};body: {getReader:()=>{read:()=>Promise<{done:boolean;value?:Uint8Array}>;cancel:()=>Promise<unknown>;releaseLock:()=>void}}|null};
type LiveOptions={
  conversationId?:string;
  connect:(conversationId:string,cursor:number,signal:AbortSignal)=>Promise<StreamResponse>;
  poll:()=>Promise<void>;
  onEvent:(event:JobEvent)=>void;
  onMode:(mode:LiveMode)=>void;
  onAuth?:()=>void;
  retryMs?:number;
  pollMs?:number;
  probeMs?:number;
};
export function startJobLiveUpdates(o:LiveOptions){
  let stopped=false,cursor=0,failures=0,nextProbe=0,polling=false;
  let timer:ReturnType<typeof setTimeout>|undefined,watchdog:ReturnType<typeof setTimeout>|undefined,pollTimer:ReturnType<typeof setTimeout>|undefined;
  let controller:AbortController|undefined;
  function later(ms:number){if(!stopped)timer=setTimeout(()=>void connect(),ms);}
  async function poll(){
    if(stopped||polling)return;
    polling=true;try{await o.poll();}catch{}finally{polling=false;}
  }
  function schedulePoll(ms:number){
    if(stopped)return;
    if(pollTimer)clearTimeout(pollTimer);
    pollTimer=setTimeout(async()=>{await poll();schedulePoll(o.pollMs??12000);},ms);
  }
  async function connect(){
    if(stopped)return;
    if(!o.conversationId||!UUID.test(o.conversationId)){o.onMode('polling');return;}
    if(Date.now()<nextProbe){later(nextProbe-Date.now());return;}
    controller=new AbortController();const signal=controller.signal;
    let reader:ReturnType<NonNullable<StreamResponse['body']>['getReader']>|undefined;
    let opened=false,timedOut=false;
    o.onMode('connecting');
    const arm=()=>{if(watchdog)clearTimeout(watchdog);watchdog=setTimeout(()=>{timedOut=true;controller?.abort();},18000);};arm();
    try{
      const response=await o.connect(o.conversationId,cursor,signal);
      if(stopped||signal.aborted)return;
      if(response.status===401||response.status===403){o.onAuth?.();throw Error('Stream auth required');}
      if(response.status!==200||!response.headers.get('content-type')?.includes('text/event-stream')||!response.body)throw Error('SSE unavailable');
      reader=response.body.getReader();opened=true;failures=0;o.onMode('live');arm();
      const parser=createJobEventParser(o.conversationId,cursor),decoder=new TextDecoder();
      while(!stopped&&!signal.aborted){
        const part=await reader.read();if(stopped||signal.aborted||part.done)break;
        if(!part.value)continue;arm();
        for(const e of parser.push(decoder.decode(part.value,{stream:true}))){
          if(stopped||signal.aborted)break;
          cursor=e.sequence;o.onEvent(e);
          // Snapshot is cumulative; retrieve complete authoritative results and unknown jobs.
          if(TERMINAL.has(e.state))void poll();
        }
      }
        }catch{if(!stopped&&!timedOut)failures++;}
    finally{
      if(watchdog)clearTimeout(watchdog);
      controller?.abort();
      if(reader){try{await reader.cancel();}catch{}try{reader.releaseLock();}catch{}}
            if(!stopped){
        if(timedOut)failures++;
        if(!opened||failures>0){o.onMode('polling');void poll();}
        // Server intentionally closes healthy streams after 25s. Reconnect with last cursor.
        const delay=opened&&failures===0?(o.retryMs??1000):Math.min(30000,(o.retryMs??1000)*2**Math.min(failures,5));
        if(failures>=2)nextProbe=Date.now()+(o.probeMs??60000);
        later(Math.max(delay,nextProbe-Date.now()));
      }
    }
  }
  schedulePoll(0);void connect();
  return {stop(){stopped=true;controller?.abort();if(timer)clearTimeout(timer);if(watchdog)clearTimeout(watchdog);if(pollTimer)clearTimeout(pollTimer);}};
}
export async function connectHubJobStream(access:string,conversationId:string,cursor:number,signal:AbortSignal):Promise<StreamResponse>{
  if(!UUID.test(conversationId)||!Number.isSafeInteger(cursor)||cursor<0||cursor>999999999999999)throw Error('Invalid stream cursor');
  const origin=new URL(process.env.EXPO_PUBLIC_TOMNY_HUB_URL||'');
  if(origin.protocol!=='https:'||origin.username||origin.password||origin.pathname!=='/'||origin.search||origin.hash)throw Error('HTTPS origin required');
  const {fetch}=await import('expo/fetch');
  return fetch(origin.origin+'/v1/headless/jobs/'+conversationId+'/events',{headers:{Authorization:'Bearer '+access,Accept:'text/event-stream','Last-Event-ID':String(cursor)},signal,redirect:'error'});
}
