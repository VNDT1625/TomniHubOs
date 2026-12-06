import {spawn} from 'node:child_process';
import {mkdtemp,rm,access} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {setTimeout as delay} from 'node:timers/promises';

export const restartDecision=({intentional,stopping,failures,runtimeMs})=>{
 if(intentional||stopping)return {restart:false,failures:0,delayMs:0};
 const next=runtimeMs>=120000?1:failures+1;
 return {restart:next<=3,failures:next,delayMs:Math.min(10000,1000*2**(next-1))};
};
export async function runSupervisor({launch,hasStop,cleanup,wait=delay,now=Date.now,stopping=()=>false,report=console.log}){
 let failures=0;
 while(!stopping()){
  const started=now();
  let intentional=false;
  try{await launch();}catch{report('[Desktop supervisor] launcher failed.');}
  try{intentional=await hasStop();}catch{intentional=false;}
  const decision=restartDecision({intentional,stopping:stopping(),failures,runtimeMs:now()-started});
  failures=decision.failures;
  await cleanup();
  if(!decision.restart){report(intentional?'[Desktop supervisor] confirmed stop.':'[Desktop supervisor] stopped (operator or crash-loop limit).');return;}
  report('[Desktop supervisor] unexpected exit; retry '+failures+'/3.');
  await wait(decision.delayMs);
 }
}

async function main(){
 const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'../..');
 let child,dir,stop=false;
  const requestStop=()=>{stop=true; console.log('[Desktop supervisor] Relaunch disabled. Quit Tomny normally if it is still running.');};
 process.once('SIGINT',requestStop);process.once('SIGTERM',requestStop);
 try{
  await runSupervisor({
   stopping:()=>stop,
   launch:async()=>{
    dir=await mkdtemp(path.join(tmpdir(),'tomny-dev-supervisor-'));
    await new Promise((resolve,reject)=>{
     // Use only the existing Dev launcher; do not construct shell commands.
     child=spawn(process.platform==='win32'?'bun.exe':'bun',['run','start'],{cwd:root,stdio:'inherit',shell:false,env:{...process.env,TOMNY_DEV_SUPERVISOR_DIR:dir}});
     child.once('error',reject);child.once('exit',resolve);
    });
   },
   hasStop:async()=>{if(!dir)return false;try{await access(path.join(dir,'stop'));return true;}catch{return false;}},
   cleanup:async()=>{child=undefined;if(dir){const old=dir;dir=undefined;await rm(old,{recursive:true,force:true});}},
  });
 }finally{process.removeListener('SIGINT',requestStop);process.removeListener('SIGTERM',requestStop);}
}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url))await main();
