import {createHash} from 'node:crypto';
const routes=new Map([
  ['GET /catalog','/v1/catalog'],
  ['GET /entitlements','/v1/entitlements'],
  ['GET /reviews','/v1/reviews'],
  ['POST /publishers/enroll','/v1/publishers/enroll'],
    ['POST /submissions','/v1/submissions'],
  ['POST /publisher-artifacts/stage','/v1/publisher-artifacts/stage'],
    ['POST /catalog/publications','/v1/catalog/publications'],
  ['POST /checkout','/v1/checkout']
]);
export function storeRoute(method,path){
    if(method==='POST'&&/^\/artifacts\/sha256-[a-f0-9]{64}\/download-ticket$/.test(path))return '/v1'+path;
    if(method==='POST'&&/^\/reviews\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\/(approve|reject)$/i.test(path))return '/v1'+path;
  return routes.get(method+' '+path)||null;
}
export async function storeRequest({origin,method,path,token,input,request=fetch,timeoutMs=12000}){
  const target=storeRoute(method,path);
  if(!target)throw Object.assign(Error('Not found'),{status:404});
  if(!origin)throw Object.assign(Error('Store service not configured'),{status:503});
  const headers={authorization:'Bearer '+token,accept:'application/json'};
  const options={method,headers,signal:AbortSignal.timeout(timeoutMs),redirect:'error'};
  if(method==='POST'){headers['content-type']='application/json';options.body=JSON.stringify(input);}
  const response=await request(origin+target,options);
  if(!response.headers.get('content-type')?.includes('application/json'))throw Error('Invalid store response');
    const value=JSON.parse((await boundedBytes(response,4*1024*1024)).toString('utf8'));
    return {status:response.status,value};
}
export function publicationInput(input){
  if(!input||input.confirm!==true||typeof input.packageId!=='string'||!input.packageId.trim()||input.packageId.length>160||typeof input.version!=='string'||!input.version.trim()||input.version.length>80||!/^sha256-[a-f0-9]{64}$/.test(input.artifactDigest||''))throw Object.assign(Error('Invalid publication'),{status:400});
  let offer=null;
  if(input.offer!=null){
    const p=input.offer.price;
    if(!Number.isSafeInteger(p?.amountMinor)||p.amountMinor<=0||!(/^[A-Z]{3}$/).test(p.currency||'')||typeof input.offer.productId!=='string'||!input.offer.productId.trim()||input.offer.productId.length>200)throw Object.assign(Error('Invalid paid offer'),{status:400});
    offer={price:{amountMinor:p.amountMinor,currency:p.currency},productId:input.offer.productId.trim()};
  }
  return {packageId:input.packageId.trim(),version:input.version.trim(),artifactDigest:input.artifactDigest,offer};
}
export async function storePublish({origin,token,input,request=fetch}){
  return storeRequest({origin,token,method:'POST',path:'/catalog/publications',input:publicationInput(input),request,timeoutMs:30000});
}
export function trustedCheckoutUrl(value,origins){
  if(typeof value!=='string'||value.length>4096)return null;
  try{const u=new URL(value);return u.protocol==='https:'&&!u.username&&!u.password&&!u.hash&&origins.includes(u.origin)?u.href:null;}catch{return null;}
}
export async function storeCheckout({origin,token,input,checkoutOrigins,request=fetch}){
  if(!origin||!checkoutOrigins.length)throw Object.assign(Error('Checkout disabled'),{status:503});
  if(typeof input.packageId!=='string'||input.packageId.length>160||typeof input.version!=='string'||input.version.length>80||typeof input.idempotencyKey!=='string'||!/^[0-9a-f-]{36}$/i.test(input.idempotencyKey)||input.confirm!==true)throw Object.assign(Error('Invalid checkout request'),{status:400});
  const catalog=await storeRequest({origin,token,method:'GET',path:'/catalog',request});
  if(catalog.status!==200)throw Object.assign(Error('Catalog unavailable'),{status:503});
  const item=Array.isArray(catalog.value.items)&&catalog.value.items.find(i=>i.package_id===input.packageId&&i.version===input.version);
  const price=item?.offer_json?.price;
  if(!Number.isSafeInteger(price?.amountMinor)||price.amountMinor<=0||typeof price.currency!=='string'||!(/^[A-Z]{3}$/).test(price.currency))throw Object.assign(Error('Paid offer unavailable'),{status:409});
  if(input.amountMinor!==price.amountMinor||input.currency!==price.currency)throw Object.assign(Error('Offer changed; refresh before confirming'),{status:409});
  const result=await storeRequest({origin,token,method:'POST',path:'/checkout',input:{packageId:item.package_id,version:item.version,amountMinor:price.amountMinor,currency:price.currency,idempotencyKey:input.idempotencyKey},request});
  if(result.status>=400)return {status:result.status,value:{error:'Store checkout rejected'}};
  const url=trustedCheckoutUrl(result.value.checkout?.url??result.value.provider_checkout_url,checkoutOrigins);
  return {status:result.status,value:{url,pending:!url,configured:result.value.checkoutConfigured!==false}};
}
async function boundedBytes(response,limit){
  const length=Number(response.headers.get('content-length'));
  if(length>limit)throw Error('Upstream response too large');
  if(!response.body)throw Error('Missing upstream body');
  const reader=response.body.getReader();const chunks=[];let size=0;
  try{while(true){const {done,value}=await reader.read();if(done)break;size+=value.byteLength;if(size>limit)throw Error('Upstream response too large');chunks.push(Buffer.from(value));}}
  catch(e){await reader.cancel().catch(()=>{});throw e;}
  finally{reader.releaseLock();}
  return Buffer.concat(chunks,size);
}
export async function storeDownload({origin,token,digest,request=fetch}){
  if(!/^sha256-[a-f0-9]{64}$/.test(digest))throw Object.assign(Error('Invalid digest'),{status:400});
  const ticket=await storeRequest({origin,method:'POST',path:'/artifacts/'+digest+'/download-ticket',token,input:{},request});
  if(ticket.status!==200)throw Object.assign(Error('Download not authorized'),{status:ticket.status>=400&&ticket.status<500?ticket.status:503});
  const t=ticket.value;
  if(t.digest!==digest||typeof t.ticketId!=='string'||typeof t.proof!=='string'||typeof t.expiresAt!=='string'||!(Date.parse(t.expiresAt)>Date.now()))throw Error('Invalid download ticket');
  const query=new URLSearchParams({ticketId:t.ticketId,expiresAt:t.expiresAt,proof:t.proof});
  const response=await request(origin+'/v1/artifacts/'+digest+'/download?'+query,{headers:{authorization:'Bearer '+token},redirect:'error',signal:AbortSignal.timeout(60000)});
  if(!response.ok)throw Object.assign(Error('Download denied'),{status:response.status>=400&&response.status<500?response.status:503});
  if(!response.headers.get('content-type')?.includes('application/octet-stream'))throw Error('Invalid artifact response');
  const bytes=await boundedBytes(response,50*1024*1024);
  if('sha256-'+createHash('sha256').update(bytes).digest('hex')!==digest)throw Error('Artifact digest mismatch');
  return bytes;
}
