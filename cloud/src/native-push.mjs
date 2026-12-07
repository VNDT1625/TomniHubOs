import {createPrivateKey,sign} from 'node:crypto';
import {connect} from 'node:http2';
export const genericNotice=Object.freeze({title:'Tomny Cloud',body:'You have a new Cloud notification.'});
export function nativePushConfig(env,{registrationOnly=false}={}){
 const result={};
 if(env.TOMNY_FCM_ENABLED==='true'){
  const project=env.TOMNY_FCM_PROJECT;
  if(!/^[a-z][a-z0-9-]{4,28}[a-z0-9]$/.test(project||''))throw Error('FCM project required');
  // Uses Google Application Default Credentials, never a key in source.
  result.fcm={project};
 }
  if(env.TOMNY_APNS_ENABLED==='true'&&registrationOnly)result.apns=true;
 else if(env.TOMNY_APNS_ENABLED==='true'){
  const team=env.TOMNY_APNS_TEAM_ID,keyId=env.TOMNY_APNS_KEY_ID,topic=env.TOMNY_APNS_TOPIC,mode=env.TOMNY_APNS_ENVIRONMENT;
  if(!/^[A-Z0-9]{10}$/.test(team||'')||!/^[A-Z0-9]{10}$/.test(keyId||'')||!/^[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+$/.test(topic||'')||!['sandbox','production'].includes(mode))throw Error('APNs configuration required');
  let key;try{key=createPrivateKey(env.TOMNY_APNS_PRIVATE_KEY?.replace(/\\n/g,'\n'));if(key.asymmetricKeyType!=='ec'||key.asymmetricKeyDetails?.namedCurve!=='prime256v1')throw Error();}catch{throw Error('APNs signing key invalid');}
  result.apns={team,keyId,topic,mode,key};
 }
 return result;
}
export function nativeToken(provider,token){
 if(typeof token!=='string')return false;
 return provider==='fcm'?/^[A-Za-z0-9_:-]{20,4096}$/.test(token):provider==='apns'?/^(?:[0-9a-f]{2}){16,256}$/i.test(token):false;
}
async function fcmIdentity(){
 const {GoogleAuth}=await import('google-auth-library');
 const client=await new GoogleAuth({scopes:['https://www.googleapis.com/auth/firebase.messaging']}).getClient();
 return (await client.getAccessToken()).token;
}
export async function sendFcm(cfg,token,request=fetch,identity=fcmIdentity){
 let timer;
 try{
  const access=await Promise.race([identity(),new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('Identity timeout')),4000);})]);
  if(typeof access!=='string'||!access||access.length>8192)return 'uncertain';
  const r=await request('https://fcm.googleapis.com/v1/projects/'+cfg.project+'/messages:send',{method:'POST',headers:{authorization:'Bearer '+access,'content-type':'application/json'},body:JSON.stringify({message:{token,notification:genericNotice,android:{notification:{channel_id:'tomny-cloud'}}}}),redirect:'error',signal:AbortSignal.timeout(5000)});
  await r.body?.cancel();return r.ok?'submitted':[400,404].includes(r.status)?'rejected':'uncertain';
 }finally{clearTimeout(timer);}
}
export function apnsJwt(cfg,now=Date.now()){
 const header=Buffer.from(JSON.stringify({alg:'ES256',kid:cfg.keyId})).toString('base64url');
 const payload=Buffer.from(JSON.stringify({iss:cfg.team,iat:Math.floor(now/1000)})).toString('base64url');
 const message=header+'.'+payload;
 return message+'.'+sign('sha256',Buffer.from(message),{key:cfg.key,dsaEncoding:'ieee-p1363'}).toString('base64url');
}
export async function apnsRequest(origin,headers,payload){
 return new Promise((resolve,reject)=>{
  const session=connect(origin);let finished=false,status=0;
  const timer=setTimeout(()=>finish(Error('APNs timeout')),5000);
  function finish(error){if(finished)return;finished=true;clearTimeout(timer);session.destroy();error?reject(error):resolve(status);}
  session.once('error',finish);
  try{
   const stream=session.request(headers);
   stream.once('response',h=>{status=Number(h[':status']);});
   stream.once('error',finish);stream.on('data',()=>{});stream.once('end',()=>finish());stream.once('close',()=>finish(status?undefined:Error('APNs closed')));stream.end(JSON.stringify(payload));
  }catch(e){finish(e);}
 });
}
export async function sendApns(cfg,token,request=apnsRequest){
 const origin=cfg.mode==='production'?'https://api.push.apple.com':'https://api.sandbox.push.apple.com';
 const status=await request(origin,{':method':'POST',':path':'/3/device/'+token,authorization:'bearer '+apnsJwt(cfg),'apns-topic':cfg.topic,'apns-push-type':'alert','apns-priority':'10','apns-expiration':'0'},{aps:{alert:genericNotice,sound:'default'}});
 return status===200?'submitted':[400,410].includes(status)?'rejected':'uncertain';
}
