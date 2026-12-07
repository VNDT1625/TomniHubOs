// Runtime service is separately deployed, with no Cloud database credentials.
// HTTPS only; origin and service credential controlled by the operator.
import {readRuntimeStream} from './token-stream.mjs';
export function canonicalRunOrigin(raw){
 try{const u=new URL(raw);return u.protocol==='https:'&&!u.username&&!u.password&&!u.port&&u.pathname==='/'&&!u.search&&!u.hash&&/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+run\.app$/.test(u.hostname)?u.origin:null;}catch{return null;}
}
export function runtimeConfig(env=process.env,{dispatchOnly=false}={}){
 if(env.TOMNY_HEADLESS_PILOT_ENABLED!=='true')return null;
 const u=new URL(env.TOMNY_HEADLESS_SERVICE_ORIGIN);
  const authMode=env.TOMNY_HEADLESS_AUTH_MODE||'service-key';
 if(!['service-key','cloud-run'].includes(authMode))throw Error('Invalid runtime authentication mode');
 if(authMode==='cloud-run'&&!canonicalRunOrigin(u.origin))throw Error('Cloud Run requires canonical service origin');
 const serviceKey=env.TOMNY_HEADLESS_SERVICE_KEY,owner=(env.TOMNY_HEADLESS_PILOT_ACCOUNT||'').toLowerCase();
 if(!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(owner))throw Error('One explicit pilot account required');
 if(u.protocol!=='https:'||u.username||u.password||u.pathname!=='/'||u.search||u.hash||(!dispatchOnly&&(!serviceKey||serviceKey.length<32)))throw Error('Invalid headless service configuration');
 return {origin:u.origin,serviceKey:dispatchOnly?null:serviceKey,owner,authMode};
}
export function headlessEligible(runtime,cfg,owner){
 return Boolean(runtime&&runtime.owner===owner.toLowerCase()&&cfg?.owners?.has(owner.toLowerCase()));
}
// Application credential and Google IAM credential have different audiences.
async function googleIdentity(origin){
 const {GoogleAuth}=await import('google-auth-library');
 const client=await new GoogleAuth().getIdTokenClient(origin);
 const headers=await client.getRequestHeaders(origin);
 return headers.get('authorization');
}
export async function executeHeadlessReceipt(runtime,cfg,prompt,request=fetch,identity=googleIdentity,{maxSeconds,signal,onPartial}={}){
 signal?.throwIfAborted();
 if(!runtime||!cfg||!runtime.serviceKey)throw Error('Runtime disabled');
  if(maxSeconds!==undefined&&(!Number.isSafeInteger(maxSeconds)||maxSeconds<10||maxSeconds>125))throw Error('Invalid execution budget');
 const headers={authorization:'Bearer '+runtime.serviceKey,'content-type':'application/json'};
 if(runtime.authMode==='cloud-run'){
  if(canonicalRunOrigin(runtime.origin)!==runtime.origin)throw Error('Invalid Cloud Run audience');
  let timer;try{
   const auth=await Promise.race([identity(runtime.origin),new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('Runtime identity timeout')),10000);})]);
   if(typeof auth!=='string'||!/^Bearer [A-Za-z0-9._-]+$/.test(auth)||auth.length>8192)throw Error('Runtime identity unavailable');
   headers['x-serverless-authorization']=auth;
  }finally{clearTimeout(timer);}
 }
  signal?.throwIfAborted();
 const r=await request(runtime.origin+'/v1/run',{method:'POST',headers,body:JSON.stringify({prompt,model:cfg.model,...(maxSeconds===undefined?{}:{maxSeconds}),...(onPartial?{stream:true}:{})}),redirect:'error',signal:signal?AbortSignal.any([signal,AbortSignal.timeout(150000)]):AbortSignal.timeout(150000)});
 if(!r.ok||!r.body)throw Error('Headless runtime unavailable');
  let v;
 if(/^application\/x-ndjson(?:;|$)/i.test(r.headers.get('content-type')??'')){if(!onPartial)throw Error('Unexpected runtime stream');v=await readRuntimeStream(r.body,onPartial);}
 else{
 let size=0;const chunks=[],reader=r.body.getReader();
 try{while(true){const {done,value}=await reader.read();if(done)break;size+=value.byteLength;if(size>262144)throw Error('Runtime response limit');chunks.push(Buffer.from(value));}}catch(e){await reader.cancel().catch(()=>{});throw e;}finally{reader.releaseLock();}
  v=JSON.parse(Buffer.concat(chunks).toString());
 }
 if(v.coreHealthy!==true||typeof v.text!=='string'||!v.text.trim()||v.text.length>32000)throw Error('Invalid runtime receipt');
  const valid=n=>Number.isSafeInteger(n)&&n>=0&&n<=1000000;
 const usage=v.usage&&valid(v.usage.inputTokens)&&valid(v.usage.outputTokens)?{inputTokens:v.usage.inputTokens,outputTokens:v.usage.outputTokens}:null;
 return {text:v.text,usage,elapsedMs:Number.isSafeInteger(v.elapsedMs)&&v.elapsedMs>=0&&v.elapsedMs<=180000?v.elapsedMs:null};
}
export async function executeHeadless(...args){return (await executeHeadlessReceipt(...args)).text;}
