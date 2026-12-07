// Operator launcher: start only the local broker, no global trust or firewall changes.
import {spawn} from 'node:child_process';
import {readFileSync,existsSync,mkdirSync,openSync,closeSync} from 'node:fs';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {request} from 'node:https';
import {devBrokerDirectory} from './dev-broker-storage.mjs';
const dir=devBrokerDirectory(),cert=join(dir,'tls-cert.pem'),log=join(dir,'startup.log');
function health(){
 if(!existsSync(cert))return Promise.resolve(null);
 return new Promise(resolve=>{
  const req=request({hostname:'127.0.0.1',port:18443,path:'/health',ca:readFileSync(cert),rejectUnauthorized:true,timeout:1000},res=>{
   let raw='';res.on('data',b=>{raw+=b;if(raw.length>2048)res.destroy();});res.on('end',()=>{try{const v=JSON.parse(raw);resolve(res.statusCode===200&&v.localDev===true&&Number.isSafeInteger(v.credentials)&&v.credentials>=4&&v.callbacksChecked===true?v:null);}catch{resolve(null);}});res.on('error',()=>resolve(null));
  });req.on('error',()=>resolve(null));req.on('timeout',()=>req.destroy());req.end();
 });
}
const existing=await health();if(existing){console.log('Dev broker already ready: HTTPS 18443; credentials '+existing.credentials+(existing.unregistered?.length?' (unregistered: '+existing.unregistered.join(',')+')':'')+'; callback checks PASS');process.exit(0);}
mkdirSync(dir,{recursive:true});
// Preserve prior callback diagnostics across local broker reloads.
const fd=openSync(log,'a');
const child=spawn(process.execPath,[fileURLToPath(new URL('./dev-broker.mjs',import.meta.url))],{env:{...process.env,TOMNY_LOCAL_BROKER_DEV:'true'},detached:true,windowsHide:true,stdio:['ignore',fd,fd]});
closeSync(fd);let exited=false;child.once('exit',()=>{exited=true;});child.once('error',()=>{exited=true;});child.unref();
for(let i=0;i<40&&!exited;i++){
 const started=await health();if(started){console.log('Dev broker running; PID '+child.pid+'; HTTPS 18443; credentials '+started.credentials+(started.unregistered?.length?' (unregistered: '+started.unregistered.join(',')+')':'')+'; callback checks PASS');process.exit(0);}
 await new Promise(r=>setTimeout(r,500));
}
if(!exited)try{child.kill();}catch{}
const raw=existsSync(log)?readFileSync(log,'utf8'):'';
console.log('Dev broker not ready; '+(raw.match(/DEV_BROKER_START_FAILED(?:_[A-Z]+)?/)?.[0]??'startup or TLS health failed'));
process.exitCode=1;
