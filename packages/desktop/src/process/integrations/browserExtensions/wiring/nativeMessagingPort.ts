import {spawn} from 'node:child_process';
import {createHash} from 'node:crypto';
import {readFile,realpath,stat} from 'node:fs/promises';
import path from 'node:path';
import {z} from 'zod';
import type {BrowserWindow,dialog as Dialog} from 'electron';
import type {NativeMessagingPort} from '@process/integrations/browserExtensions/api/groups/data/nativeMessaging';
import {ApiError} from '@process/integrations/browserExtensions/api/types';

const MAX=64*1024;
const manifestSchema=z.object({name:z.string(),description:z.string().optional(),path:z.string().min(1).max(4096),type:z.literal('stdio'),allowed_origins:z.array(z.string()).max(128)});
const sanitize=(s:string)=>s.replace(/[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/gu,'').slice(0,512);
const localDrivePath=(p:string)=>/^[a-zA-Z]:[\\/]/u.test(p)&&!p.slice(2).includes(':');
const fingerprint=async(file:string):Promise<string>=>{
  const info=await stat(file);if(!info.isFile()||info.size>128*1024*1024)throw new ApiError('REJECTED','Invalid native executable.');
  const data=await readFile(file);if(data.length!==info.size||data.length>128*1024*1024)throw new ApiError('REJECTED','Native executable changed.');
  return createHash('sha256').update(data).digest('hex');
};
export const encodeNativeMessage=(value:unknown):Buffer=>{
  const raw=JSON.stringify(value);
  if(raw===undefined)throw new ApiError('INVALID_ARGUMENTS','Native message must be JSON.');
  const payload=Buffer.from(raw,'utf8');
  if(payload.length>MAX)throw new ApiError('INVALID_ARGUMENTS','Native message exceeds limit.');
  const header=Buffer.alloc(4);header.writeUInt32LE(payload.length);return Buffer.concat([header,payload]);
};
export const decodeNativeMessage=(data:Buffer):unknown=>{
  if(data.length<4||data.readUInt32LE(0)>MAX||data.readUInt32LE(0)!==data.length-4)throw new ApiError('REJECTED','Invalid native message frame.');
  return JSON.parse(data.subarray(4).toString('utf8')) as unknown;
};
/** Windows only. No registry auto-discovery, executable path from extension, shell, or persistent approval. */
export const createNativeMessagingPort=(getWindow:()=>BrowserWindow|null|undefined,dialog:typeof Dialog):NativeMessagingPort&{dispose:()=>void}=>{
  const active=new Map<string,{cancelled:boolean;stop?:()=>void}>();
  const cancel=(id:string):void=>{const entry=active.get(id);if(entry){entry.cancelled=true;entry.stop?.();}};
  return {cancel,dispose:()=>{for(const id of active.keys())cancel(id);},send:async(id,name,host,message)=>{
    if(process.platform!=='win32')throw new ApiError('UNSUPPORTED','Manual native hosts currently require Windows.');
    const window=getWindow();
    if(!window||window.isDestroyed()||!window.isFocused()||active.size)throw new ApiError('REJECTED','No focused approval window available.');
    const entry:{cancelled:boolean;stop?:()=>void}={cancelled:false};active.set(id,entry);
    const check=()=>{if(entry.cancelled||window.isDestroyed())throw new ApiError('REJECTED','Native messaging cancelled.');};
    try{
      const choice=await dialog.showOpenDialog(window,{title:'Select installed native host manifest: '+sanitize(host),properties:['openFile'],filters:[{name:'Native host manifest',extensions:['json']}]});
      check();if(choice.canceled||choice.filePaths.length!==1)throw new ApiError('REJECTED','Native host not selected.');
      const selected=choice.filePaths[0]!;
      if(!localDrivePath(selected))throw new ApiError('REJECTED','Native host must be on a local drive.');
      const manifestFile=await realpath(selected);check();
      const info=await stat(manifestFile);
      if(!localDrivePath(manifestFile)||!info.isFile()||info.size>64*1024)throw new ApiError('REJECTED','Invalid native host manifest.');
      const raw=await readFile(manifestFile,'utf8');
      if(Buffer.byteLength(raw)>64*1024)throw new ApiError('REJECTED','Native manifest too large.');
      const manifest=manifestSchema.parse(JSON.parse(raw.replace(/^\uFEFF/u,'')));
      const origin='chrome-extension://'+id+'/';
      if(manifest.name!==host||!manifest.allowed_origins.includes(origin))throw new ApiError('PERMISSION_DENIED','Native host does not authorize this extension.');
      const candidate=path.resolve(path.dirname(manifestFile),manifest.path);
      if(!localDrivePath(candidate)||path.extname(candidate).toLowerCase()!=='.exe')throw new ApiError('REJECTED','Only a local installed Windows executable is supported.');
      const executable=await realpath(candidate);check();
      if(!localDrivePath(executable)||executable.length>512||sanitize(executable)!==executable||path.extname(executable).toLowerCase()!=='.exe')throw new ApiError('REJECTED','Invalid native host executable.');
      const hash=await fingerprint(executable);check();
      const bytes=encodeNativeMessage(message);
      const decision=await dialog.showMessageBox(window,{type:'warning',title:'Native application connection',message:'Allow this extension to run the selected native application once?',detail:sanitize(name)+'\n'+sanitize(host)+'\n'+sanitize(executable)+'\nSHA-256: '+hash+'\nMessage: '+(bytes.length-4)+' bytes. This application runs with your Windows permissions, outside the browser sandbox.',buttons:['Run once','Cancel'],defaultId:1,cancelId:1,noLink:true});
      check();
      if(decision.response!==0||await fingerprint(executable)!==hash||await realpath(candidate)!==executable)throw new ApiError('REJECTED','Native host not approved or changed.');
      check();
      return await new Promise<unknown>((resolve,reject)=>{
        const env:NodeJS.ProcessEnv={};
        for(const key of ['SystemRoot','WINDIR','TEMP','TMP','USERPROFILE','APPDATA','LOCALAPPDATA','ProgramFiles','ProgramFiles(x86)','ProgramData','ComSpec'])if(process.env[key])env[key]=process.env[key];
        const child=spawn(executable,[origin,'--parent-window=0'],{cwd:path.dirname(executable),env,shell:false,windowsHide:true,stdio:['pipe','pipe','ignore']});
        let buffer=Buffer.alloc(0),done=false;
        const finish=(error?:Error,value?:unknown):void=>{
          if(done)return;done=true;clearTimeout(timer);entry.stop=undefined;
          child.stdin.destroy();child.stdout.destroy();if(child.exitCode===null)child.kill();
          if(error)reject(error);else resolve(value);
        };
        const timer=setTimeout(()=>finish(new ApiError('REJECTED','Native host timed out.')),10_000);
        entry.stop=()=>finish(new ApiError('REJECTED','Native messaging cancelled.'));
        child.once('error',()=>finish(new ApiError('FAILED','Native host failed to start.')));
        child.once('close',()=>{if(!done)finish(new ApiError('REJECTED','Native host returned no complete response.'));});
        child.stdin.on('error',()=>finish(new ApiError('FAILED','Native host input closed.')));
        child.stdout.on('data',(chunk:Buffer)=>{
          if(done)return;
          if(buffer.length+chunk.length>MAX+4){finish(new ApiError('REJECTED','Native response exceeds limit.'));return;}
          buffer=Buffer.concat([buffer,chunk]);
          if(buffer.length<4)return;
          const size=buffer.readUInt32LE(0);
          if(size>MAX){finish(new ApiError('REJECTED','Native response exceeds limit.'));return;}
          if(buffer.length>=size+4){try{finish(undefined,decodeNativeMessage(buffer));}catch{finish(new ApiError('REJECTED','Invalid native response.'));}}
        });
        child.stdin.end(bytes);
      });
    }finally{if(active.get(id)===entry)active.delete(id);}
  }};
};
