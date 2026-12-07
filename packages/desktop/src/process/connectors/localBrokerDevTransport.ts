import {request as httpsRequest} from 'node:https';
import {readFileSync} from 'node:fs';
import {join} from 'node:path';
export const LOCAL_BROKER_ORIGIN='https://127.0.0.1:18443';
export function createPinnedLocalBrokerFetch(cert:Buffer):typeof fetch{
 return async(input,init={})=>{
  if(typeof input!=='string'&&!(input instanceof URL))throw Error('BROKER_DESTINATION_DENIED');
  const u=new URL(input);
  if(u.origin!==LOCAL_BROKER_ORIGIN||u.username||u.password||u.hash||u.search||!(/^\/v1\/oauth-mcp(?:\/(?:asana|asana-api|slack|hubspot-mcp|discord|trello|telegram|outlook|onedrive|dropbox|notion|zoom|figma|canva|shopify)(?:\/(?:start|mcp))?)?$/.test(u.pathname)))throw Error('BROKER_DESTINATION_DENIED');
  const body=init.body;if(body!==undefined&&body!==null&&typeof body!=='string')throw Error('BROKER_INVALID_REQUEST');
  const signal=AbortSignal.any([AbortSignal.timeout(30000),...(init.signal?[init.signal]:[])]);
  signal.throwIfAborted();
  return new Promise<Response>((resolve,reject)=>{
   const headers=Object.fromEntries(new Headers(init.headers).entries());
   const req=httpsRequest(u,{method:init.method??'GET',headers,ca:cert,rejectUnauthorized:true,signal},res=>{
    const chunks:Buffer[]=[];let n=0;
    if((res.statusCode??500)>=300&&(res.statusCode??500)<400){res.destroy();reject(Error('BROKER_REDIRECT_DENIED'));return;}
    res.on('data',(b:Buffer)=>{n+=b.length;if(n>262144){res.destroy(Error('BROKER_RESPONSE_LIMIT'));return;}chunks.push(b);});
    res.on('error',reject);
    res.on('end',()=>{
     const status=res.statusCode??502,received=new Headers();
     for(const [key,value] of Object.entries(res.headers))if(typeof value==='string')received.set(key,value);
     try{resolve(new Response([202,204,205,304].includes(status)&&!n?null:Buffer.concat(chunks),{status,headers:received}));}catch(e){reject(e);}
    });
   });
   req.on('error',reject);req.end(body??undefined);
  });
 };
}
export function resolveLocalBrokerDev(isPackaged:boolean,environment:NodeJS.ProcessEnv=process.env):{origin:string;request:typeof fetch}|undefined{
 if(isPackaged||environment.TOMNY_LOCAL_BROKER_DEV!=='true'||!environment.LOCALAPPDATA)return undefined;
 const cert=readFileSync(join(environment.LOCALAPPDATA,'TomnyPublisher','broker-dev-v1','tls-cert.pem'));
 if(cert.length>16384||!cert.toString().startsWith('-----BEGIN CERTIFICATE-----'))throw Error('BROKER_DEV_CERT_INVALID');
 return {origin:LOCAL_BROKER_ORIGIN,request:createPinnedLocalBrokerFetch(cert)};
}
