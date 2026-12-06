import { createHash, randomBytes } from 'node:crypto';
import type { ProviderOAuthClient, ProviderOAuthTransport, ProviderOAuthTokenSet, ProviderOAuthVault } from './providerOAuthClient';

// iFlow's application-approved authorization-code flow returns a separate
// inference key in the user-info response. No first-party CLI identity is used.
const REDIRECT = 'http://127.0.0.1:1462/auth/callback';
const MAX_BYTES = 128 * 1024;
const MAX_KEY_AGE = 7 * 86400000;
const str = (value: unknown, max = 16384): string =>
  typeof value === 'string' && value.length > 0 && value.length <= max && !/\p{Cc}/u.test(value) ? value.trim() : '';
const obj = (value:unknown):Record<string,unknown> =>
  value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string,unknown> : {};

export const createIFlowOAuthClient = (
  id:string, clientId:string, clientSecret:string, vault:ProviderOAuthVault, transport:ProviderOAuthTransport, actorId:()=>string
):ProviderOAuthClient => {
  if(!str(clientId,512)||!str(clientSecret,4096))throw new Error('PROVIDER_OAUTH_INVALID_DESCRIPTOR');
  let busy = false;
  const now = transport.now ?? Date.now;
  const request = transport.fetch ?? fetch;
  const assertActor = (actor:string) => {
    if(!actor || actorId()!==actor)throw new Error('PROVIDER_OAUTH_ACCOUNT_CHANGED');
  };
  const json = async(url:URL,init:RequestInit,signal:AbortSignal):Promise<Record<string,unknown>> => {
    if(url.origin!=='https://iflow.cn'||url.username||url.password||url.hash)throw new Error('PROVIDER_OAUTH_EGRESS_DENIED');
    transport.authorizeEgress?.(url.href);
    const response=await request(url,{...init,redirect:'error',signal:AbortSignal.any([signal,AbortSignal.timeout(15000)])});
    if(!response.ok)throw new Error('PROVIDER_OAUTH_REAUTH_REQUIRED');
    const raw=await response.text();
    if(Buffer.byteLength(raw,'utf8')>MAX_BYTES)throw new Error('PROVIDER_OAUTH_TOKEN_INVALID');
    try{return obj(JSON.parse(raw));}catch{throw new Error('PROVIDER_OAUTH_TOKEN_INVALID');}
  };
  const load = async(actor:string)=>{const result=await vault.load(id);assertActor(actor);return result;};
  return {
    async beginAuthorization(signal){
      signal?.throwIfAborted();
      if(busy)throw new Error('PROVIDER_OAUTH_CALLBACK_BUSY');
      busy=true;
      const controller=new AbortController();
      const active=signal?AbortSignal.any([signal,controller.signal]):controller.signal;
      try{
        const actor=actorId();assertActor(actor);
        const prior=await load(actor);
        const state=(transport.random??randomBytes)(32).toString('base64url');
        const auth=new URL('https://iflow.cn/oauth');
        auth.search=new URLSearchParams({loginMethod:'phone',type:'phone',redirect:REDIRECT,state,client_id:clientId}).toString();
        let listening!:()=>void;
        const ready=new Promise<void>(resolve=>{listening=resolve;});
        const pending=transport.waitForCallback({redirectUri:REDIRECT,state,signal:active,onListening:listening});
        void pending.catch(():undefined=>undefined);
        await Promise.race([ready,pending.then(():undefined=>undefined)]);
        active.throwIfAborted();assertActor(actor);
        await transport.openExternal(auth.href);
        const callback=await pending;
        if(callback.state!==state||!str(callback.code,4096))throw new Error('PROVIDER_OAUTH_CALLBACK_INVALID');
        active.throwIfAborted();assertActor(actor);
        const token=await json(new URL('https://iflow.cn/oauth/token'),{
          method:'POST',
          headers:{Accept:'application/json','Content-Type':'application/x-www-form-urlencoded',Authorization:'Basic '+Buffer.from(clientId+':'+clientSecret).toString('base64')},
          body:new URLSearchParams({grant_type:'authorization_code',code:callback.code,redirect_uri:REDIRECT,client_id:clientId,client_secret:clientSecret}),
        },active);
        const access=str(token.access_token);
        if(!access)throw new Error('PROVIDER_OAUTH_TOKEN_INVALID');
        active.throwIfAborted();assertActor(actor);
        // The provider's approved legacy contract takes the token as a query parameter.
        // It is never logged or returned to the renderer, and redirects are prohibited.
        const infoUrl=new URL('https://iflow.cn/api/oauth/getUserInfo');
        infoUrl.searchParams.set('accessToken',access);
        const result=await json(infoUrl,{method:'GET',headers:{Accept:'application/json','Cache-Control':'no-store'}},active);
        const user=obj(result.data);
        const key=str(user.apiKey);
        const identity=str(user.email,512).toLowerCase()||str(user.phone,128);
        if(result.success!==true||!key||!identity)throw new Error('PROVIDER_OAUTH_TOKEN_INVALID');
        const accountId=createHash('sha256').update(identity).digest('hex');
        if(prior?.accountId&&prior.accountId!==accountId)throw new Error('PROVIDER_OAUTH_ACCOUNT_CHANGED');
        // Only save the separate inference key. Reauthorization is required when
        // it expires; never promise a refresh grant that the provider hasn't documented.
        const expiry=typeof user.apiKeyExpireTime==='number'?user.apiKeyExpireTime:typeof user.apiKeyExpireTime==='string'?Date.parse(user.apiKeyExpireTime):NaN;
        const expiresAt=Number.isSafeInteger(expiry)?Math.min(expiry,now()+MAX_KEY_AGE):now()+MAX_KEY_AGE;
        if(expiresAt<=now())throw new Error('PROVIDER_OAUTH_REAUTH_REQUIRED');
        const next:ProviderOAuthTokenSet={providerId:id,accessToken:key,accountId,expiresAt,scope:'inference:key'};
        active.throwIfAborted();assertActor(actor);
        await vault.save(next);assertActor(actor);return next;
      }finally{controller.abort();busy=false;}
    },
    async getAccessToken(){const current=await load(actorId());if(!current||current.expiresAt<=now()+30000)throw new Error('PROVIDER_OAUTH_REAUTH_REQUIRED');return current.accessToken;},
    async status(){const current=await load(actorId());return !current?'missing':current.expiresAt<=now()+30000?'expired':'active';},
    async disconnect(){if(busy)throw new Error('PROVIDER_OAUTH_CALLBACK_BUSY');const actor=actorId();assertActor(actor);await vault.remove(id);assertActor(actor);return {remoteRevoked:false};}
  };
};
