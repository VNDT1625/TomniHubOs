import {spawn} from 'node:child_process';
import {createHash,randomUUID} from 'node:crypto';
import {createReadStream} from 'node:fs';
import {readFile,mkdir,mkdtemp,writeFile,rm,realpath} from 'node:fs/promises';
import {createServer} from 'node:net';
import {tmpdir} from 'node:os';
import {join,resolve,dirname} from 'node:path';
import {setTimeout as sleep} from 'node:timers/promises';
const fail=message=>{throw Error(message);};
const osKeys=['PATH','Path','SystemRoot','SYSTEMROOT','WINDIR','ComSpec','COMSPEC','PATHEXT'];
export async function verifyBinary(directory,name,expected){
 const bin=join(directory,name+(process.platform==='win32'?'.exe':''));
 const manifest=JSON.parse(await readFile(join(directory,'manifest.json'),'utf8'));
 if(manifest.sourceType!=='source-build'||manifest.sourceCommit!==expected.commit||manifest.targetTriple!==expected.targetTriple||manifest.version!==expected.version||!(/^[a-f0-9]{64}$/).test(manifest.binarySha256))fail('Runtime binary provenance mismatch');
 const hash=createHash('sha256');for await(const bytes of createReadStream(bin))hash.update(bytes);
 if(hash.digest('hex')!==manifest.binarySha256)fail('Runtime binary digest mismatch');
 return await realpath(bin);
}
function childEnv(root){
 const env={};for(const k of osKeys)if(process.env[k])env[k]=process.env[k];
 return {...env,HOME:root,USERPROFILE:root,APPDATA:root,LOCALAPPDATA:root,TMPDIR:root,TEMP:root,TMP:root,XDG_CONFIG_HOME:root,XDG_DATA_HOME:root,XDG_CACHE_HOME:root};
}
async function port(){
 const server=createServer();await new Promise((ok,no)=>{server.once('error',no);server.listen(0,'127.0.0.1',ok);});
 const n=server.address().port;await new Promise(ok=>server.close(ok));return n;
}
function spawnBounded(bin,args,options){
 const child=spawn(bin,args,{...options,windowsHide:true,detached:process.platform!=='win32',stdio:['pipe','pipe','pipe']});
 child.stdin.on('error',()=>{});child.stderr.resume();
 let exited=false;const closed=new Promise(ok=>{child.once('close',()=>{exited=true;ok();});child.once('error',()=>{exited=true;ok();});});
 return {child,closed,get exited(){return exited;},async stop(){
  child.stdin.end();
  if(!exited&&child.pid){try{if(process.platform==='win32')child.kill();else process.kill(-child.pid,'SIGKILL');}catch{}}
  await Promise.race([closed,sleep(3000)]);
  if(!exited)fail('Runtime process termination unverified');
 }};
}
export async function bootCore({binary,root,signal}){
 const n=await port(),data=join(root,'core-data'),work=join(root,'work'),logs=join(root,'logs');
 await Promise.all([data,work,logs].map(p=>mkdir(p,{recursive:true})));
 const proc=spawnBounded(binary,['--port',String(n),'--data-dir',data,'--work-dir',work,'--log-dir',logs,'--log-level','error','--local'],{cwd:work,env:childEnv(root)});
 proc.child.stdout.resume();proc.child.stdin.end();
 const until=Date.now()+30000;
 try{
  while(Date.now()<until&&!proc.exited){
   signal?.throwIfAborted();
   try{const r=await fetch('http://127.0.0.1:'+n+'/health',{redirect:'error',signal:AbortSignal.timeout(800)});if(r.ok){await r.body?.cancel();return proc;}await r.body?.cancel();}catch{}
   await sleep(150);
  }
  fail('Core health check failed');
 }catch(e){await proc.stop();throw e;}
}
export function modelEndpoint(raw,{loopbackTest=false}={}){
 const u=new URL(raw);
 if(u.username||u.password||u.hash||u.search||(!['https:'].includes(u.protocol)&&!(loopbackTest&&u.protocol==='http:'&&u.hostname==='127.0.0.1')))fail('Model endpoint must be trusted HTTPS');
 return u.href.replace(/\/$/,'');
}
// One headless turn, with every CLI tool denied. Do not expose as a shared-host sandbox.
// The external compute authority must provide OS isolation, data policy and model quota.
export async function runCli({binary,root,prompt,model,origin,credential,signal,loopbackTest=false}){
 if(typeof prompt!=='string'||!prompt.trim()||prompt.length>4000||typeof model!=='string'||!model||model.length>160||typeof credential!=='string'||!credential)fail('Invalid runtime input');
 const endpoint=modelEndpoint(origin,{loopbackTest}),work=join(root,'work');
 await mkdir(work,{recursive:true});await writeFile(join(work,'.tomny.toml'),'[tools]\nauto_approve = false\nallow_list = []\n',{flag:'wx'});
 const env={...childEnv(root),PROVIDER:'openai',MODEL:model,API_KEY:credential,BASE_URL:endpoint,OPENAI_API_KEY:credential,OPENAI_BASE_URL:endpoint};
 const proc=spawnBounded(binary,['--json-stream','--no-color','--project-dir',work,'--max-turns','5','--max-tokens','1024'],{cwd:work,env});
 let output='',pending='',bytes=0,denied=0,ready=false;
 try{return await new Promise((ok,no)=>{
  let finished=false;
  const done=(error,value)=>{if(finished)return;finished=true;clearTimeout(timer);signal?.removeEventListener('abort',abort);error?no(error):ok(value);};
  const abort=()=>done(Error('Runtime cancelled'));
  const timer=setTimeout(()=>done(Error('Runtime deadline exceeded')),90000);
  signal?.addEventListener('abort',abort,{once:true});if(signal?.aborted)return abort();
  const send=value=>proc.child.stdin.write(JSON.stringify(value)+'\n');
  proc.child.once('error',()=>done(Error('CLI could not start')));
  proc.child.once('close',()=>done(Error('CLI exited before completion')));
  proc.child.stdout.setEncoding('utf8');
  proc.child.stdout.on('data',chunk=>{
   if(finished)return;
   bytes+=Buffer.byteLength(chunk);if(bytes>1024*1024)return done(Error('Runtime output limit'));
   pending+=chunk;
   let idx;while((idx=pending.indexOf('\n'))>=0&&!finished){
    const line=pending.slice(0,idx);pending=pending.slice(idx+1);let e;try{e=JSON.parse(line);}catch{continue;}
    if(e.type==='ready'&&!ready){ready=true;send({type:'message',msg_id:randomUUID(),content:prompt});}
    else if(e.type==='tool_request'){if(typeof e.call_id!=='string'||++denied>30)return done(Error('Tool policy limit'));send({type:'tool_deny',call_id:e.call_id,reason:'Cloud pilot: tool execution disabled'});}
    else if(e.type==='tool_running')return done(Error('Unexpected native tool execution'));
    else if(e.type==='text_delta'&&typeof e.text==='string'){output+=e.text;if(output.length>32000)return done(Error('Runtime result limit'));}
    else if(e.type==='error')return done(Error('CLI model request failed'));
    else if(e.type==='stream_end'){if(!ready||!output.trim())return done(Error('No completed model output'));done(null,{text:output,deniedTools:denied});}
   }
  });
 });}finally{await proc.stop();}
}
export async function runHeadless({core,cli,prompt,model,origin,credential,signal,loopbackTest=false}){
 const root=await mkdtemp(join(tmpdir(),'tomny-headless-'));
 let proc;
 try{proc=await bootCore({binary:core,root,signal});const result=await runCli({binary:cli,root,prompt,model,origin,credential,signal,loopbackTest});return {...result,coreHealthy:true};}
 finally{try{await proc?.stop();}finally{await rm(root,{recursive:true,force:true,maxRetries:3,retryDelay:150});}}
}
export async function repoBinaries(repo){
 const pkg=JSON.parse(await readFile(join(repo,'package.json'),'utf8'));
 const platform=process.platform,arch=process.arch,targetTriple=({win32:'x86_64-pc-windows-msvc',linux:'x86_64-unknown-linux-gnu'})[platform];
 if(arch!=='x64'||!targetTriple)fail('Pilot requires x64 Linux or Windows');
 const dir=join(repo,'resources');
 return {core:await verifyBinary(join(dir,'bundled-tomny-core',platform+'-'+arch),'tomny-core',{commit:pkg.tomnyCoreCommit,version:pkg.tomnyCoreVersion,targetTriple}),cli:await verifyBinary(join(dir,'bundled-tomny-cli',platform+'-'+arch),'tomny',{commit:pkg.tomnyCliCommit,version:pkg.tomnyCliVersion,targetTriple})};
}
