// Read-only, aggregate-only inspection. Never read grant/verifier blobs or log raw lines.
import {readdirSync,readFileSync,statSync,existsSync} from 'node:fs';
import {join} from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import {devBrokerDirectory} from '../src/dev-broker-storage.mjs';
const dir=devBrokerDirectory();
for(const f of readdirSync(dir).filter(n=>n.endsWith('.log'))){
 const path=join(dir,f),s=statSync(path);
 const lines=readFileSync(path,'utf8').split(/\r?\n/).filter(Boolean);
 const known=lines.filter(x=>x.includes('Dev broker HTTPS ready')).length;
 const diagnostics=lines.filter(x=>x.startsWith('OAUTH_DIAGNOSTIC ')).length;
 console.log(JSON.stringify({file:f,modified:s.mtime.toISOString(),lines:lines.length,readyLines:known,diagnosticLines:diagnostics}));
 for(const l of lines.filter(x=>x.startsWith('OAUTH_DIAGNOSTIC ')).slice(-20)){
  try{const v=JSON.parse(l.slice(17));if(/^[A-Z_]{1,60}$/.test(v.stage)&&['asana','asana-api','slack','hubspot-mcp','unknown'].includes(v.provider))console.log(JSON.stringify({stage:v.stage,provider:v.provider,status:Number.isInteger(v.status)?v.status:undefined,providerError:['invalid_request','invalid_client','invalid_grant','unauthorized_client','unsupported_grant_type','invalid_scope','access_denied','server_error','temporarily_unavailable','invalid_target'].includes(v.providerError)?v.providerError:undefined,at:typeof v.at==='string'&&/^\d{4}-\d\d-\d\dT/.test(v.at)?v.at.slice(0,24):undefined}));}catch{}
 }
}
const path=join(dir,'oauth.sqlite');
if(!existsSync(path)&&process.argv.includes('--require-idle'))process.exitCode=2;
if(existsSync(path)){
 const db=new DatabaseSync(path,{readOnly:true});
 try{
    const pending=db.prepare('SELECT connector_id AS provider,count(*) AS count,sum(CASE WHEN expires_at > ? THEN 1 ELSE 0 END) AS active FROM hub_oauth_pending GROUP BY connector_id').all(Date.now());
  console.log('pending counts',JSON.stringify(pending));
  if(process.argv.includes('--require-idle')&&pending.some(row=>row.active>0)){console.log('BROKER_RELOAD_BLOCKED_ACTIVE_OAUTH');process.exitCode=2;}
  console.log('connection counts',JSON.stringify(db.prepare('SELECT connector_id AS provider,count(*) AS count FROM hub_oauth_connections GROUP BY connector_id').all()));
 }finally{db.close();}
}
