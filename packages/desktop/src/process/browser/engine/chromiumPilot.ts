import {access,mkdtemp,readFile,realpath,rm,statfs} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import path from 'node:path';
import type {BrowserContext,BrowserType} from 'playwright';
import {createChromiumStorageCheckpoint} from './chromiumStorageCheckpoint';
import type {ExtensionLoaderPort,LoadedExtensionInfo} from '@process/integrations/browserExtensions/host';
import {extensionIdFromKey,readManifestFile,scanExtensionSource,verifyWorkingCopy} from '@process/integrations/browserExtensions/workingCopy';

type ChromiumRuntime=Pick<BrowserType,'executablePath'|'launchPersistentContext'>;
type Candidate=LoadedExtensionInfo&Readonly<{directory:string;digest:string;bytes:number}>;
type Active=Readonly<{entries:readonly Candidate[];profile:string;context:BrowserContext}>;
const MIN_FREE=3*1024**3;
const MAX_EXTENSIONS=8;
const MAX_TOTAL_BYTES=200*1024**2;

/**
 * Development-only native extension pilot. Existing approved connection host
 * supplies working copies. No renderer/agent IPC or personal profile.
  * Membership changes restart with a fresh disposable profile. Opt-in storage.local
 * checkpoints preserve fixture data without reloading removed extensions.
 * Not an authorization boundary for arbitrary third-party code.
 */
export const createChromiumPilot=(deps:Readonly<{runtime:ChromiumRuntime;workingRoot:string;temporaryRoot:string;storageRoot?:string;acquireRuntime?:()=>Promise<{executablePath:string;release:()=>void}>}>)=>{
  const checkpoints=deps.storageRoot?createChromiumStorageCheckpoint(deps.storageRoot):undefined;
  let runtimeLease:{executablePath:string;release:()=>void}|undefined;
  let storageFault=false;
  let active:Active|undefined;
  let busy=false;
    let fault:string|undefined;
  const retiredProfiles=new Set<string>();
  const stop=async():Promise<void>=>{
    const previous=active;
        if(previous){
            // Snapshot failures must not prevent revoking or closing the browser.
      if(checkpoints){
        const results=await Promise.allSettled(previous.entries.map(entry=>checkpoints.save(previous.context,entry.id)));
        storageFault=results.some(result=>result.status==='rejected');
      }
      // Never remove files from a live browser profile if close fails.
      await previous.context.close();
            active=undefined;
      runtimeLease?.release();runtimeLease=undefined;
      retiredProfiles.add(previous.profile);
    }
    for(const profile of retiredProfiles){await rm(profile,{recursive:true,force:true,maxRetries:5,retryDelay:200});retiredProfiles.delete(profile);}
  };
  const inspect=async(directory:string):Promise<Candidate>=>{
    const root=await realpath(deps.workingRoot);
    const source=await realpath(directory);
    const rel=path.relative(root,source);
    if(!rel||rel.startsWith('..')||path.isAbsolute(rel)||source.includes(','))throw new Error('CHROMIUM_PILOT_INVALID_WORKING_COPY');
    const scan=await scanExtensionSource(source);
    const manifest=await readManifestFile(source);
    if(!manifest||typeof manifest!=='object'||Array.isArray(manifest))throw new Error('CHROMIUM_PILOT_INVALID_MANIFEST');
    const data=manifest as Record<string,unknown>;
    if(data.manifest_version!==3||typeof data.key!=='string'||!data.background||typeof data.background!=='object'||typeof (data.background as Record<string,unknown>).service_worker!=='string')throw new Error('CHROMIUM_PILOT_REQUIRES_MV3_WORKER');
    // No new native permissions admitted in this development pilot.
    const permissions=data.permissions??[];
    const hosts=data.host_permissions??[];
    if(!Array.isArray(permissions)||permissions.some(p=>p!=='storage')||!Array.isArray(hosts)||hosts.length!==0||
      data.optional_permissions!==undefined||data.optional_host_permissions!==undefined||data.content_scripts!==undefined||data.externally_connectable!==undefined)
      throw new Error('CHROMIUM_PILOT_PERMISSION_SCOPE');
    const id=extensionIdFromKey(data.key);
    const summary=await verifyWorkingCopy(source,id);
    const hash=createHash('sha256');
    for(const file of scan.files){
      const raw=await readFile(path.join(source,...file.relativePath.split('/')));
      if(raw.length!==file.size)throw new Error('CHROMIUM_PILOT_COPY_CHANGED');
      hash.update(JSON.stringify([file.relativePath,file.size])).update(raw);
    }
    return {id,name:summary.name,version:summary.version,directory:source,digest:hash.digest('hex'),bytes:scan.totalBytes};
  };
  const start=async(entries:readonly Candidate[]):Promise<void>=>{
    if(!entries.length)return;
    if(entries.length>MAX_EXTENSIONS||entries.reduce((total,e)=>total+e.bytes,0)>MAX_TOTAL_BYTES)throw new Error('CHROMIUM_PILOT_CAPACITY');
    const space=await statfs(deps.temporaryRoot);
    if(space.bavail*space.bsize<MIN_FREE)throw new Error('CHROMIUM_PILOT_BLOCKED_DISK');
        if(!deps.acquireRuntime)await access(deps.runtime.executablePath());
    // Reject tampered old copies rather than loading them again on restart.
    for(const entry of entries){
      const current=await inspect(entry.directory);
      if(current.digest!==entry.digest||current.id!==entry.id)throw new Error('CHROMIUM_PILOT_COPY_CHANGED');
    }
    const profile=await mkdtemp(path.join(deps.temporaryRoot,'tomny-chromium-pilot-'));
    let context:BrowserContext|undefined;
    try{
            runtimeLease=await deps.acquireRuntime?.();
      const sources=entries.map(e=>e.directory).join(',');
      context=await deps.runtime.launchPersistentContext(profile,{
                channel:'chromium',headless:true,chromiumSandbox:true,timeout:20_000,
        ...(runtimeLease?{executablePath:runtimeLease.executablePath}:{}),
        args:['--disable-extensions-except='+sources,'--load-extension='+sources,'--disable-background-networking','--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE localhost, EXCLUDE 127.0.0.1'],
      });
      const current=context;
      await Promise.all(entries.map(async entry=>{
        const own=(worker:{url:()=>string})=>worker.url().startsWith('chrome-extension://'+entry.id+'/');
        const worker=current.serviceWorkers().find(own)??await current.waitForEvent('serviceworker',{predicate:own,timeout:10_000});
        if(!own(worker))throw new Error('CHROMIUM_PILOT_ID_MISMATCH');
      }));
            if(checkpoints)await Promise.all(entries.map(entry=>checkpoints.restore(current,entry.id)));
      active={entries,profile,context};
      context.once('close',()=>{if(active?.context===current){active=undefined;runtimeLease?.release();runtimeLease=undefined;retiredProfiles.add(profile);fault='CHROMIUM_PILOT_CONTEXT_CLOSED';}});
    }catch(error){
            if(context)await context.close();
      runtimeLease?.release();runtimeLease=undefined;
      retiredProfiles.add(profile);
      await rm(profile,{recursive:true,force:true,maxRetries:5,retryDelay:200});
      retiredProfiles.delete(profile);
      throw error;
    }
  };
  const replace=async(entries:readonly Candidate[]):Promise<void>=>{
    // Stop first: do not keep an old, broader permission set alive on failure.
        try{await stop();await start(entries);fault=storageFault?'CHROMIUM_STORAGE_CHECKPOINT_FAILED':undefined;storageFault=false;}
    catch(error){fault='CHROMIUM_PILOT_RESTART_FAILED';throw error;}
  };
  const loader:ExtensionLoaderPort={
    load:async(directory):Promise<LoadedExtensionInfo>=>{
      if(busy)throw new Error('CHROMIUM_PILOT_BUSY');
      busy=true;
      try{
        const candidate=await inspect(directory);
        const previous=active?.entries??[];
        if(previous.some(entry=>entry.id===candidate.id))throw new Error('CHROMIUM_PILOT_DUPLICATE_ID');
        const next=[...previous,candidate];
        if(next.length>MAX_EXTENSIONS||next.reduce((total,e)=>total+e.bytes,0)>MAX_TOTAL_BYTES)throw new Error('CHROMIUM_PILOT_CAPACITY');
        await replace(next);
        return {id:candidate.id,name:candidate.name,version:candidate.version};
      }finally{busy=false;}
    },
    unload:async(id)=>{
      if(busy)throw new Error('CHROMIUM_PILOT_BUSY');
      if(!active?.entries.some(entry=>entry.id===id))return;
      busy=true;try{await replace(active.entries.filter(entry=>entry.id!==id));}finally{busy=false;}
    },
  };
  return {loader,activeId:()=>active?.entries.length===1?active.entries[0]?.id:undefined,activeIds:()=>active?.entries.map(entry=>entry.id)??[],context:()=>active?.context,
    status:()=>({busy,fault,activeIds:active?.entries.map(entry=>entry.id)??[]}),
    dispose:async()=>{if(busy)throw new Error('CHROMIUM_PILOT_BUSY');busy=true;try{await stop();}finally{busy=false;}}};
};
