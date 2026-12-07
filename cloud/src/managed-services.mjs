// The independently deployed billing/provisioning authority owns all balances, quotes,
 // reservations, provider credentials, TrustBroker decisions and reconciliation.
 // This facade never provisions directly or creates credit from client input.
const fail=(status,message)=>{throw Object.assign(Error(message),{status});};
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ident=/^[A-Za-z0-9][A-Za-z0-9._:-]{0,199}$/;
const money=v=>Number.isSafeInteger(v)&&v>=0;
export function managedConfig(env=process.env){
 if(env.TOMNY_MANAGED_AUTHORITY_ENABLED!=='true')return null;
 const u=new URL(env.TOMNY_MANAGED_AUTHORITY_ORIGIN);
 if(u.protocol!=='https:'||u.username||u.password||u.pathname!=='/'||u.search||u.hash||u.port||!env.TOMNY_MANAGED_AUTHORITY_SERVICE_KEY||env.TOMNY_MANAGED_AUTHORITY_SERVICE_KEY.length<32)throw Error('Invalid managed authority configuration');
 return {origin:u.origin,key:env.TOMNY_MANAGED_AUTHORITY_SERVICE_KEY,compute:env.TOMNY_MANAGED_COMPUTE_ENABLED==='true',domains:env.TOMNY_MANAGED_DOMAINS_ENABLED==='true',credit:env.TOMNY_MANAGED_CREDIT_ENABLED==='true'};
}
export function computeRequest(i){
 if(!i||!uuid.test(i.requestId||'')||i.serviceLevel!=='standard'||i.isolation!=='sandbox'||i.networkClass!=='restricted'||!money(i.maxCreditMinor)||i.maxCreditMinor<1||i.gpu!=null)fail(400,'Only bounded standard CPU sandbox requests are admitted');
 for(const [k,min,max] of [['cpuMillis',100,4000],['memoryMiB',128,8192],['diskMiB',128,16384],['expectedDurationMs',1000,900000]])if(!Number.isSafeInteger(i[k])||i[k]<min||i[k]>max)fail(400,'Invalid resource bounds');
 if(typeof i.runId!=='string'||!ident.test(i.runId)||typeof i.targetId!=='string'||!ident.test(i.targetId)||!Number.isFinite(Date.parse(i.deadlineAt))||Date.parse(i.deadlineAt)<=Date.now()||Date.parse(i.deadlineAt)>Date.now()+3600000)fail(400,'Invalid Run, target or deadline');
 return {requestId:i.requestId,runId:i.runId,targetId:i.targetId,serviceLevel:i.serviceLevel,isolation:i.isolation,networkClass:i.networkClass,maxCreditMinor:i.maxCreditMinor,cpuMillis:i.cpuMillis,memoryMiB:i.memoryMiB,diskMiB:i.diskMiB,expectedDurationMs:i.expectedDurationMs,deadlineAt:i.deadlineAt};
}
export function acceptedQuote(i){
 if(!i||i.confirm!==true||!uuid.test(i.requestId||'')||!ident.test(i.quoteId||'')||!money(i.maxCreditMinor)||i.maxCreditMinor<1||!ident.test(i.rateCardVersion||'')||!ident.test(i.policyVersion||''))fail(400,'Confirm the exact authoritative quote');
 return {requestId:i.requestId,quoteId:i.quoteId,maxCreditMinor:i.maxCreditMinor,rateCardVersion:i.rateCardVersion,policyVersion:i.policyVersion};
}
export async function authorityRequest(cfg,owner,route,method,input,request=fetch){
 if(!cfg)fail(503,'Managed authority not configured');
 const r=await request(cfg.origin+'/v1'+route,{method,headers:{authorization:'Bearer '+cfg.key,'x-tomny-account':owner,accept:'application/json',...(input?{'content-type':'application/json'}:{})},...(input?{body:JSON.stringify(input)}:{}),redirect:'error',signal:AbortSignal.timeout(15000)});
 if(!r.ok){if([400,401,403,404,409,429].includes(r.status))fail(r.status,'Managed authority rejected the request');fail(503,'Managed authority unavailable');}
 if(!r.body||!r.headers.get('content-type')?.includes('application/json'))fail(503,'Invalid authority response');
 const chunks=[];let n=0;const reader=r.body.getReader();try{while(true){const {done,value}=await reader.read();if(done)break;n+=value.byteLength;if(n>262144)fail(503,'Authority response too large');chunks.push(Buffer.from(value));}}catch(e){await reader.cancel().catch(()=>{});throw e;}finally{reader.releaseLock();}
 const v=JSON.parse(Buffer.concat(chunks).toString());
 if(v?.accountId!==owner)fail(503,'Authority account mismatch');
 return v;
}
function quoteView(v){
 if(!ident.test(v.quoteId||'')||!ident.test(v.rateCardVersion||'')||!ident.test(v.policyVersion||'')||!money(v.maxCreditMinor)||!Number.isFinite(Date.parse(v.expiresAt))||Date.parse(v.expiresAt)<=Date.now())fail(503,'Invalid authority quote');
 return {quoteId:v.quoteId,maxCreditMinor:v.maxCreditMinor,rateCardVersion:v.rateCardVersion,policyVersion:v.policyVersion,expiresAt:v.expiresAt};
}
function runView(v){
 if(!ident.test(v.runId||'')||!['reserved','queued','provisioning','running','completed','failed','cancelled','reconciling'].includes(v.state)||!ident.test(v.reservationId||'')||!money(v.reservedMinor)||v.chargedMinor!=null&&(!money(v.chargedMinor)||v.chargedMinor>v.reservedMinor))fail(503,'Invalid authority run receipt');
 return {runId:v.runId,state:v.state,reservationId:v.reservationId,reservedMinor:v.reservedMinor,chargedMinor:v.chargedMinor??null};
}
function endpointView(v,id){
 if(v.deviceId!==id||!['unavailable','provisioning','offline','online','failed','revoked'].includes(v.state))fail(503,'Invalid endpoint receipt');
 let origin=null;
 if(v.origin!=null){const u=new URL(v.origin);if(u.protocol!=='https:'||u.username||u.password||u.pathname!=='/'||u.search||u.hash||u.port)fail(503,'Invalid endpoint origin');origin=u.origin;}
 return {state:v.state,origin};
}
export async function managedRoute({path,method,owner,db,req,res,body,send,cfg,request=fetch}){
 const call=(route,verb,input)=>authorityRequest(cfg,owner,route,verb,input,request);
 if(path==='/v1/managed/capabilities'&&method==='GET'){send(res,200,{creditConfigured:!!cfg?.credit,computeConfigured:!!cfg?.compute,domainsConfigured:!!cfg?.domains,requiresAuthority:true});return true;}
 if(path==='/v1/managed/credit'&&method==='GET'){
  if(!cfg?.credit)fail(503,'Managed Credit disabled');
  const v=await call('/credit/balance','GET');
  if(!money(v.availableMinor)||!money(v.reservedMinor))fail(503,'Invalid credit balance');
  send(res,200,{availableMinor:v.availableMinor,reservedMinor:v.reservedMinor});return true;
 }
 if(path==='/v1/managed/compute/quote'&&method==='POST'){
  if(!cfg?.compute||!cfg.credit)fail(503,'Managed compute disabled');
  const i=computeRequest(await body(req)),v=quoteView(await call('/compute/quote','POST',i));
  if(v.maxCreditMinor>i.maxCreditMinor)fail(409,'Quote exceeds requested budget');
  send(res,200,v);return true;
 }
 if(path==='/v1/managed/compute/accept'&&method==='POST'){
  if(!cfg?.compute||!cfg.credit)fail(503,'Managed compute disabled');
  const i=acceptedQuote(await body(req));
  // The authority must atomically compare the quote, reserve credit and admit the Run.
  // No separate public provision API exists.
  const v=runView(await call('/compute/accept','POST',i));
  if(v.reservedMinor!==i.maxCreditMinor)fail(503,'Authority reservation mismatch');
  send(res,202,v);return true;
 }
 const run=path.match(/^\/v1\/managed\/compute\/runs\/([A-Za-z0-9][A-Za-z0-9._:-]{0,199})(?:\/(cancel))?$/);
 if(run&&((method==='GET'&&!run[2])||(method==='POST'&&run[2]))){
  if(!cfg)fail(503,'Managed authority unavailable');
  const i=run[2]?await body(req):undefined;
  if(run[2]&&(i.confirm!==true||!uuid.test(i.requestId||'')))fail(400,'Confirm cancellation');
  const v=runView(await call('/compute/runs/'+encodeURIComponent(run[1])+(run[2]?'/cancel':''),method,i?{requestId:i.requestId}:undefined));
  if(v.runId!==run[1])fail(503,'Run identity mismatch');send(res,200,v);return true;
 }
 const m=path.match(/^\/v1\/agent-connect\/devices\/([0-9a-f-]+)\/endpoint$/i);
 if(!m||!uuid.test(m[1])||!['GET','POST','DELETE'].includes(method))return false;
 const d=await db.query("SELECT id FROM hub_devices WHERE id=$1 AND owner_id=$2 AND platform='desktop' AND revoked_at IS NULL",[m[1],owner]);
 if(!d.rowCount)fail(404,'Desktop not found');
 if(!cfg?.domains){if(method==='GET'){send(res,200,{state:'unavailable',origin:null});return true;}fail(503,'Managed endpoints disabled');}
 const i=method==='GET'?null:await body(req);
 if(i&&(i.confirm!==true||!uuid.test(i.requestId||'')||method==='POST'&&i.authenticatedGateway!==true))fail(400,'Explicit authenticated endpoint consent required');
 // Hostnames are assigned only by the domain authority, not a browser-supplied name or port.
 const v=endpointView(await call('/devices/'+m[1]+'/endpoint',method,i?{requestId:i.requestId}:undefined),m[1]);
 send(res,200,v);return true;
}
