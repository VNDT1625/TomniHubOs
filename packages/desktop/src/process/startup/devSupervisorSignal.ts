import {existsSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import path from 'node:path';

export function devSupervisorDirectory(env:NodeJS.ProcessEnv=process.env):string|undefined{
 const raw=env.TOMNY_DEV_SUPERVISOR_DIR;
 if(!raw||!path.isAbsolute(raw))return undefined;
 const dir=path.resolve(raw);
 if(path.dirname(dir).toLowerCase()!==path.resolve(tmpdir()).toLowerCase()||!/^tomny-dev-supervisor-[A-Za-z0-9]+$/.test(path.basename(dir)))return undefined;
 return existsSync(dir)?dir:undefined;
}
export function markDevSupervisorStop():boolean{
 const dir=devSupervisorDirectory();
 if(!dir)return false;
 try{writeFileSync(path.join(dir,'stop'),'confirmed-stop\n',{flag:'wx',mode:0o600});return true;}
 catch{return existsSync(path.join(dir,'stop'));}
}
