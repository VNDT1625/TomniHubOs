import {lstat,mkdir,readFile,realpath,rename,rm,writeFile} from 'node:fs/promises';
import {randomUUID} from 'node:crypto';
import path from 'node:path';
import type {BrowserContext,Worker} from 'playwright';

const LIMIT=10*1024**2;
const MAX_KEYS=10000;
const ID=/^[a-p]{32}$/u;
const safeObject=(value:unknown):Record<string,unknown>=>{
  if(!value||typeof value!=='object'||Array.isArray(value)||Object.keys(value).length>MAX_KEYS)throw new Error('CHROMIUM_STORAGE_INVALID');
  return value as Record<string,unknown>;
};
const bounded=async<T>(work:Promise<T>):Promise<T>=>{
  let timer:ReturnType<typeof setTimeout>|undefined;
  try{return await Promise.race([work,new Promise<never>((_resolve,reject)=>{timer=setTimeout(()=>reject(new Error('CHROMIUM_STORAGE_TIMEOUT')),5000);})]);}
  finally{if(timer)clearTimeout(timer);}
};
const workerFor=(context:BrowserContext,id:string):Worker=>{
  const worker=context.serviceWorkers().find(w=>w.url().startsWith('chrome-extension://'+id+'/'));
  if(!worker)throw new Error('CHROMIUM_STORAGE_WORKER_UNAVAILABLE');
  return worker;
};
/** Development-only storage.local snapshot, not a general profile migration.
 * Session storage, cookies, account data and browsing history are not copied.
 * The caller owns the dedicated local directory; never expose its contents to agents.
 */
export const createChromiumStorageCheckpoint=(directory:string)=>{
  const root=path.resolve(directory);
  const prepare=async(id:string):Promise<string>=>{
    if(!ID.test(id))throw new Error('CHROMIUM_STORAGE_INVALID_ID');
    await mkdir(root,{recursive:true,mode:0o700});
    const info=await lstat(root);
    if(!info.isDirectory()||info.isSymbolicLink()||await realpath(root)!==path.join(await realpath(path.dirname(root)),path.basename(root)))throw new Error('CHROMIUM_STORAGE_UNSAFE_DIR');
    return path.join(root,id+'.json');
  };
  const save=async(context:BrowserContext,id:string):Promise<void>=>{
    const file=await prepare(id);
    const value=await bounded(workerFor(context,id).evaluate("(async()=>JSON.stringify(await chrome.storage.local.get(null)))()"));
    if(typeof value!=='string'||Buffer.byteLength(value)>LIMIT)throw new Error('CHROMIUM_STORAGE_LIMIT');
    safeObject(JSON.parse(value));
    const temp=file+'.'+randomUUID()+'.tmp';
    try{await writeFile(temp,value,{flag:'wx',mode:0o600});await rename(temp,file);}
    finally{await rm(temp,{force:true});}
  };
  const restore=async(context:BrowserContext,id:string):Promise<void>=>{
    const file=await prepare(id);
    let raw:string;
    try{
      const info=await lstat(file);
      if(!info.isFile()||info.isSymbolicLink()||info.size>LIMIT)throw new Error('CHROMIUM_STORAGE_INVALID_FILE');
      raw=await readFile(file,'utf8');
    }catch(error){if((error as NodeJS.ErrnoException).code==='ENOENT')return;throw error;}
    if(Buffer.byteLength(raw)>LIMIT)throw new Error('CHROMIUM_STORAGE_LIMIT');
    safeObject(JSON.parse(raw));
    // JSON.parse of a quoted string avoids interpreting keys or values as source.
    await bounded(workerFor(context,id).evaluate('(async()=>{const data=JSON.parse('+JSON.stringify(raw)+');await chrome.storage.local.set(data);})()'));
  };
  return {save,restore};
};
