/** Main-only, fixed-origin authenticated client for optional Fishing Pet online mode. */
import type {AccountSessionService} from '../services/security/accountSession/accountSessionService';
export type FishingOperation = 'events'|'profile'|'start'|'claim'|'stop'|'collection'|'rank';
type Input = Record<string,unknown>;
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const id=(v:unknown):string=>{if(typeof v!=='string'||!uuid.test(v))throw Error('Invalid fishing id');return v;};
function input(v:unknown,keys:string[]):Input {
  if(!v||typeof v!=='object'||Array.isArray(v)||Object.keys(v).some(k=>!keys.includes(k)))throw Error('Invalid fishing input');
  return v as Input;
}
export function fishingRequest(operation:unknown,value:unknown):{route:string;method:string;body?:Input}{
  switch(operation){
    case 'events':input(value,[]);return {route:'/events',method:'GET'};
    case 'collection':input(value,[]);return {route:'/collection',method:'GET'};
    case 'profile':{
      const p=input(value,['nickname','visible']);
      if(typeof p.nickname!=='string'||! /^[\p{L}\p{N}_ -]{3,24}$/u.test(p.nickname.trim())||typeof p.visible!=='boolean')throw Error('Invalid fishing profile');
      return {route:'/profile',method:'PUT',body:{nickname:p.nickname.trim(),visible:p.visible}};
    }
    case 'start':return {route:'/session',method:'POST',body:{eventId:id(input(value,['eventId']).eventId)}};
    case 'stop':return {route:'/session',method:'DELETE',body:{sessionId:id(input(value,['sessionId']).sessionId)}};
    case 'claim':{const p=input(value,['sessionId','requestId']);return {route:'/claim',method:'POST',body:{sessionId:id(p.sessionId),requestId:id(p.requestId)}};}
    case 'rank':{
      const p=input(value,['type','page','seasonId','species']);
      if(p.type!=='season'&&p.type!=='collection'&&p.type!=='record')throw Error('Invalid fishing rank');
      if(typeof p.page!=='number'||!Number.isInteger(p.page)||p.page<0||p.page>4)throw Error('Invalid fishing page');
      const params=new URLSearchParams({type:p.type,page:String(p.page)});
      if(p.type==='season'||p.type==='collection'&&p.seasonId!==undefined)params.set('seasonId',id(p.seasonId));
      if(p.type==='record'){
        if(typeof p.species!=='string'||!['event-fish','moon-dragon','sea-phoenix','ancient-dragon'].includes(p.species))throw Error('Invalid fishing species');
        params.set('species',p.species);
      }
      return {route:'/rank?'+params.toString(),method:'GET'};
    }
    default:throw Error('Unknown fishing operation');
  }
}
export type FishingCloudResult = {ok:true;data:unknown}|{ok:false;code:string};
export function createFishingCloudClient(options:{accountSession:AccountSessionService;origin:string|null;allowDestination:(url:string)=>boolean;request?:typeof fetch}){
  let active:AbortController|undefined;
  let lastRequest=0;
  const request=options.request??fetch;
  const session=()=>options.accountSession.requireOnlineSession();
  const cancel=()=>{active?.abort();};
  async function invoke(operation:unknown,value:unknown):Promise<FishingCloudResult>{
    if(active)return {ok:false,code:'BUSY'};
    let plan:ReturnType<typeof fishingRequest>;
    try{plan=fishingRequest(operation,value);}catch{return {ok:false,code:'INVALID_INPUT'};}
    const now=Date.now();
    if(operation!=='stop'&&now-lastRequest<750)return {ok:false,code:'RATE_LIMIT'};
    lastRequest=now;
    const origin=options.origin;
    if(!origin)return {ok:false,code:'NOT_CONFIGURED'};
    let current:ReturnType<typeof session>;
    try{current=session();if(!uuid.test(current.subjectId))throw Error();}catch{return {ok:false,code:'SIGN_IN_REQUIRED'};}
    const url=origin+'/v1/fishing'+plan.route;
    if(!options.allowDestination(url))return {ok:false,code:'DESTINATION_DENIED'};
    const controller=new AbortController();active=controller;
    try{
      const res=await request(url,{method:plan.method,headers:{authorization:'Bearer '+current.accessToken,...(plan.body?{'content-type':'application/json'}:{})},body:plan.body?JSON.stringify(plan.body):undefined,redirect:'error',signal:AbortSignal.any([controller.signal,AbortSignal.timeout(10000)])});
      if(!res.ok)return {ok:false,code:'HTTP_'+res.status};
      const reader=res.body?.getReader();if(!reader)return {ok:false,code:'INVALID_RESPONSE'};
      let size=0;const chunks:Buffer[]=[];
      try{while(true){const {done,value:part}=await reader.read();if(done)break;size+=part.byteLength;if(size>131072)throw Error('Response too large');chunks.push(Buffer.from(part));}}catch(e){await reader.cancel().catch(()=>{});throw e;}finally{reader.releaseLock();}
      const data:unknown=JSON.parse(Buffer.concat(chunks).toString('utf8'));
      if(controller.signal.aborted||session().accountId!==current.accountId||session().subjectId!==current.subjectId)return {ok:false,code:'ACCOUNT_CHANGED'};
      return {ok:true,data};
    }catch{return {ok:false,code:'UNAVAILABLE'};}finally{if(active===controller)active=undefined;}
  }
  return {invoke,cancel};
}
export type FishingCloudClient=ReturnType<typeof createFishingCloudClient>;
let client:FishingCloudClient|undefined;
export function configureFishingCloudClient(options:Parameters<typeof createFishingCloudClient>[0]):void{
  client?.cancel();client=createFishingCloudClient(options);
  options.accountSession.subscribe?.(()=>client?.cancel());
}
export function getFishingCloudClient():FishingCloudClient|undefined{return client;}
