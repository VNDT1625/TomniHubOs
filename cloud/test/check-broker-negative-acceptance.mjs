// Real local broker, no bearer, no OAuth, no provider requests or personal data.
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {join} from 'node:path';
import {request} from 'node:https';
import {devBrokerDirectory} from '../src/dev-broker-storage.mjs';
const ca=readFileSync(join(devBrokerDirectory(),'tls-cert.pem'));
const cases=[['AS-01','asana','get_projects',{}],['AS-02','asana','get_tasks',{}],['AS-03','asana-api','list_tasks',{project_gid:'123'}],['SL-01','slack','list_channels',{}],['SL-02','slack','read_channel_history',{channel:'C123'}]];
let failures=0;
for(const [id,provider,name,args] of cases){
 try{
  const status=await new Promise((resolve,reject)=>{
   const req=request({hostname:'127.0.0.1',port:18443,path:'/v1/oauth-mcp/'+provider+'/mcp',method:'POST',headers:{'content-type':'application/json'},ca,rejectUnauthorized:true,timeout:5000},res=>{res.resume();res.on('end',()=>resolve(res.statusCode));});
   req.on('error',reject);req.on('timeout',()=>req.destroy());req.end(JSON.stringify({jsonrpc:'2.0',id:1,method:'tools/call',params:{name,arguments:args}}));
  });
  assert.equal(status,401);console.log(id+': HTTP 401 PASS (unauthenticated request rejected)');
 }catch{failures++;console.log(id+': FAIL');}
}
process.exitCode=failures?1:0;
