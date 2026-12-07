import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {join} from 'node:path';
import {request} from 'node:https';
import {devBrokerDirectory} from '../src/dev-broker-storage.mjs';
const ca=readFileSync(join(devBrokerDirectory(),'tls-cert.pem'));
function get(path){
 return new Promise((resolve,reject)=>{
  const req=request({hostname:'127.0.0.1',port:18443,path,method:'GET',ca,rejectUnauthorized:true,timeout:5000},res=>{
   let raw='';res.on('data',b=>{raw+=b;if(raw.length>4096)res.destroy(Error('limit'));});res.on('error',reject);res.on('end',()=>resolve({status:res.statusCode,body:JSON.parse(raw)}));
  });req.on('error',reject);req.on('timeout',()=>req.destroy(Error('timeout')));req.end();
 });
}
try{
 const h=await get('/health');assert.equal(h.status,200);assert.equal(h.body.localDev,true);assert.ok(Number.isSafeInteger(h.body.credentials)&&h.body.credentials>=4,'credentials>=4');assert.ok(h.body.unregistered===undefined||Array.isArray(h.body.unregistered));assert.equal(h.body.callbacksChecked,true);
 assert.equal((await get('/v1/oauth-mcp')).status,401);
 assert.equal((await get('/v1/oauth-mcp/callback')).status,400);
 assert.equal((await get('/oauth/callback/hubspot')).status,400);
 console.log('Persistent HTTPS broker PASS; '+h.body.credentials+' credentials'+(h.body.unregistered?.length?' (unregistered: '+h.body.unregistered.join(',')+')':'')+'; unauthorized status=401; both callbacks without state=400; public callback ready='+String(h.body.publicCallbackReady===true));
}catch{console.log('Running broker check FAIL');process.exitCode=1;}
