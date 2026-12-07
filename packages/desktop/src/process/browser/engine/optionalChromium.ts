import {lstat,mkdir,mkdtemp,readFile,realpath,rename,rm,statfs,writeFile} from 'node:fs/promises';
import type {Stats} from 'node:fs';
import path from 'node:path';
import type {ChromiumComponentStatus} from '@/common/types/platform/componentSetup';

export const CHROMIUM_REVISION='1217';
export const CHROMIUM_VERSION='147.0.7727.15';
export const CHROMIUM_EXECUTABLE=path.join('chromium-'+CHROMIUM_REVISION,'chrome-win64','chrome.exe');
const MIN_DISK=3*1024**3;
const marker='tomny-runtime.json';
type Deps=Readonly<{dataDir:string;canInstall:()=>boolean;install:(destination:string)=>Promise<void>}>;
/** Only the app-owned binaries directory is removable. Profiles and personal Chrome are never targets. */
export const createOptionalChromiumManager=(deps:Deps)=>{
  const parent=path.join(deps.dataDir,'optional-runtimes');
  const root=path.join(parent,'chromium');
  let operation:ChromiumComponentStatus['operation']=null;
    let failed=false;
  let leases=0;
  const exists=async(p:string):Promise<Stats|undefined>=>lstat(p).catch((e:NodeJS.ErrnoException):undefined=>{if(e.code==='ENOENT')return undefined;throw e;});
  const checkFolder=async(p:string):Promise<void>=>{
    const info=await exists(p);
    if(info&&(!info.isDirectory()||info.isSymbolicLink()))throw new Error('CHROMIUM_RUNTIME_UNSAFE_DIRECTORY');
    if(info){
      const expected=path.join(await realpath(path.dirname(p)),path.basename(p));
      if(await realpath(p)!==expected)throw new Error('CHROMIUM_RUNTIME_UNSAFE_DIRECTORY');
    }
  };
  const checkTree=async(base:string):Promise<void>=>{
    await checkFolder(base);
    await checkFolder(path.join(base,'chromium-'+CHROMIUM_REVISION));
    await checkFolder(path.join(base,'chromium-'+CHROMIUM_REVISION,'chrome-win64'));
    const exe=await lstat(path.join(base,CHROMIUM_EXECUTABLE));
    if(!exe.isFile()||exe.isSymbolicLink()||exe.size<=0)throw new Error('CHROMIUM_RUNTIME_INCOMPLETE');
  };
  const status=async():Promise<ChromiumComponentStatus>=>{
    let present=false,owned=false,broken=false;
    try{
      await checkFolder(parent);await checkFolder(root);
      if(await exists(root)){
        const receipt=await lstat(path.join(root,marker));
        if(!receipt.isFile()||receipt.isSymbolicLink()||receipt.size>4096)throw new Error('CHROMIUM_RUNTIME_RECEIPT_INVALID');
        const data=JSON.parse(await readFile(path.join(root,marker),'utf8'));
        owned=data?.schemaVersion===1&&data?.component==='chromium'&&data?.revision===CHROMIUM_REVISION;
        if(!owned)throw new Error('CHROMIUM_RUNTIME_RECEIPT_INVALID');
        await checkTree(root);present=true;
      }
    }catch{broken=true;}
    return {version:CHROMIUM_VERSION,state:operation?'checking':broken?'error':present?'present':failed?'error':'missing',operation,canInstall:deps.canInstall()&&!operation&&!owned&&!broken,canRemove:owned&&!operation&&leases===0};
  };
  const install=async():Promise<void>=>{
    if(operation)throw new Error('CHROMIUM_RUNTIME_BUSY');
    if(!deps.canInstall())throw new Error('CHROMIUM_RUNTIME_RELEASE_UNAVAILABLE');
    operation='installing';failed=false;
    let staging:string|undefined;
    try{
      await checkFolder(parent);
      await mkdir(parent,{recursive:true});
      await checkFolder(parent);
      if(await exists(root))throw new Error('CHROMIUM_RUNTIME_ALREADY_EXISTS');
      const space=await statfs(parent);
      if(space.bavail*space.bsize<MIN_DISK)throw new Error('CHROMIUM_RUNTIME_LOW_DISK');
      staging=await mkdtemp(path.join(parent,'chromium-staging-'));
      await deps.install(staging);
      await checkTree(staging);
      await writeFile(path.join(staging,marker),JSON.stringify({schemaVersion:1,component:'chromium',revision:CHROMIUM_REVISION}),{flag:'wx'});
      await checkFolder(parent);
      if(await exists(root))throw new Error('CHROMIUM_RUNTIME_ALREADY_EXISTS');
      await rename(staging,root);staging=undefined;
    }catch(error){failed=true;throw error;}
    finally{try{if(staging)await rm(staging,{recursive:true,force:true,maxRetries:3,retryDelay:200});}finally{operation=null;}}
  };
  const remove=async():Promise<void>=>{
        if(operation||leases)throw new Error('CHROMIUM_RUNTIME_BUSY');
    const current=await status();
        if(operation||leases||!current.canRemove)throw new Error('CHROMIUM_RUNTIME_NOT_OWNED');
    operation='removing';failed=false;
    try{
      await checkFolder(parent);await checkFolder(root);
            // A Main-owned session lease prevents removal until the browser has stopped.
      await rm(root,{recursive:true,force:true,maxRetries:3,retryDelay:200});
    }catch(error){failed=true;throw error;}
    finally{operation=null;}
  };
    const acquire=async():Promise<{executablePath:string;release:()=>void}>=>{
    if(operation)throw new Error('CHROMIUM_RUNTIME_BUSY');
    // Reserve synchronously, before awaiting filesystem checks.
    leases++;
    let released=false;
    const release=():void=>{if(!released){released=true;leases--;}};
    try{
      const current=await status();
      if(current.state!=='present')throw new Error('CHROMIUM_RUNTIME_UNAVAILABLE');
      return {executablePath:path.join(root,CHROMIUM_EXECUTABLE),release};
    }catch(error){release();throw error;}
  };
  return {status,install,remove,acquire};
};
