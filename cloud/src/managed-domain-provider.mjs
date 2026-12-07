// Provider adapter for a future managed-domain authority. Never exposed directly to Web.
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const hex=/^[a-f0-9]{32}$/;
const fail=(status,message)=>{throw Object.assign(Error(message),{status});};
export function domainPlan({deviceId,suffix,accessTeam,accessAudience}){
 if(!uuid.test(deviceId)||typeof suffix!=='string'||suffix.length>180||!(/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/).test(suffix)||!(/^[a-z0-9-]{1,63}$/).test(accessTeam)||!(/^[a-f0-9]{64}$/).test(accessAudience))fail(400,'Invalid managed domain policy');
 const name='d-'+deviceId.toLowerCase().replaceAll('-',''),hostname=name+'.'+suffix;
 return {name,hostname,origin:'https://'+hostname,config:{ingress:[{hostname,service:'http://127.0.0.1:25808',originRequest:{access:{required:true,teamName:accessTeam,audTag:[accessAudience]}}},{service:'http_status:404'}]}};
}
export function cloudflareDomainAdapter({accountId,zoneId,apiKey,suffix,request=fetch}){
 if(!hex.test(accountId)||!hex.test(zoneId)||typeof apiKey!=='string'||!apiKey||typeof suffix!=='string')throw Error('Invalid Cloudflare configuration');
 async function call(path,method,body){
  const r=await request('https://api.cloudflare.com/client/v4'+path,{method,headers:{authorization:'Bearer '+apiKey,accept:'application/json',...(body?{'content-type':'application/json'}:{})},...(body?{body:JSON.stringify(body)}:{}),redirect:'error',signal:AbortSignal.timeout(15000)});
  if(!r.ok||!r.body)fail(503,'Cloudflare operation requires reconciliation');
  const chunks=[];let n=0;const reader=r.body.getReader();try{while(true){const {done,value}=await reader.read();if(done)break;n+=value.byteLength;if(n>262144)fail(503,'Cloudflare response too large');chunks.push(Buffer.from(value));}}catch(e){await reader.cancel().catch(()=>{});throw e;}finally{reader.releaseLock();}
  const v=JSON.parse(Buffer.concat(chunks).toString());if(v.success!==true)fail(503,'Cloudflare operation requires reconciliation');return v.result;
 }
 const tunnelBase='/accounts/'+accountId+'/cfd_tunnel',dnsBase='/zones/'+zoneId+'/dns_records';
 function tunnelPath(id){if(!uuid.test(id))fail(400,'Invalid tunnel ID');return tunnelBase+'/'+id;}
 function dnsPath(id){if(!hex.test(id))fail(400,'Invalid DNS record ID');return dnsBase+'/'+id;}
 return {
  // A durable authority must resolve entitlement, verified device Gateway auth and Access policy
  // before calling. Browser booleans are never evidence. Each create must be journaled.
  async provision({admission,journal}){
   if(!admission||admission.entitlementVerified!==true||admission.gatewayAuthenticationVerified!==true||admission.accessPolicyVerified!==true||typeof journal!=='function')fail(403,'Managed endpoint admission missing');
   const plan=domainPlan({...admission,suffix});
   await journal({phase:'creating_tunnel',hostname:plan.hostname});
   const tunnel=await call(tunnelBase,'POST',{name:plan.name,config_src:'cloudflare'});
   if(!uuid.test(tunnel?.id))fail(503,'Tunnel create result uncertain');
   await journal({phase:'tunnel_created',tunnelId:tunnel.id,hostname:plan.hostname});
   await call(tunnelPath(tunnel.id)+'/configurations','PUT',{config:plan.config});
   const saved=await call(tunnelPath(tunnel.id)+'/configurations','GET');
   const rules=saved?.config?.ingress,rule=rules?.[0],access=rule?.originRequest?.access;
   if(rules?.length!==2||rule.hostname!==plan.hostname||rule.service!=='http://127.0.0.1:25808'||access?.required!==true||access.teamName!==admission.accessTeam||access.audTag?.length!==1||access.audTag[0]!==admission.accessAudience||rules[1].service!=='http_status:404')fail(503,'Tunnel Access policy not verified');
   await journal({phase:'creating_dns',tunnelId:tunnel.id,hostname:plan.hostname});
   const dns=await call(dnsBase,'POST',{type:'CNAME',name:plan.hostname,content:tunnel.id+'.cfargotunnel.com',proxied:true,ttl:1});
   if(!hex.test(dns?.id)||dns.name!==plan.hostname||dns.content!==tunnel.id+'.cfargotunnel.com'||dns.proxied!==true)fail(503,'DNS create result uncertain');
   const receipt={phase:'offline',tunnelId:tunnel.id,dnsId:dns.id,hostname:plan.hostname,origin:plan.origin};
   await journal(receipt);return receipt;
  },
  async revoke({record,journal}){
   if(typeof journal!=='function'||!record||record.hostname!==domainPlan({deviceId:record.deviceId,suffix,accessTeam:record.accessTeam,accessAudience:record.accessAudience}).hostname)fail(400,'Invalid durable domain record');
   const dns=await call(dnsPath(record.dnsId),'GET');
   if(dns.name!==record.hostname||dns.type!=='CNAME'||dns.content!==record.tunnelId+'.cfargotunnel.com')fail(409,'DNS ownership mismatch');
   await journal({phase:'deleting_dns',dnsId:record.dnsId});
   await call(dnsPath(record.dnsId),'DELETE');
   await journal({phase:'deleting_tunnel',tunnelId:record.tunnelId});
   await call(tunnelPath(record.tunnelId),'DELETE');
   await journal({phase:'revoked'});
  }
 };
}
