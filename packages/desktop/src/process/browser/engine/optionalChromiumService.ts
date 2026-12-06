import {app,dialog} from 'electron';
import {execFile} from 'node:child_process';
import {existsSync,readFileSync} from 'node:fs';
import path from 'node:path';
import {createOptionalChromiumManager} from './optionalChromium';

const PINNED_PLAYWRIGHT='1.59.1';
// Development-only distribution path. No CLI, npm, or browser download in a
// packaged app until a current, signed runtime artifact has been qualified.
const cli=():string|undefined=>{
  if(app.isPackaged||process.platform!=='win32'||process.arch!=='x64')return undefined;
  const base=path.resolve(process.cwd(),'node_modules','playwright');
  try{
    const pkg=JSON.parse(readFileSync(path.join(base,'package.json'),'utf8'));
    const script=path.join(base,'cli.js');
    return pkg.name==='playwright'&&pkg.version===PINNED_PLAYWRIGHT&&existsSync(script)?script:undefined;
  }catch{return undefined;}
};
const install=async(destination:string):Promise<void>=>{
  const script=cli();
  if(!script)throw new Error('CHROMIUM_RUNTIME_RELEASE_UNAVAILABLE');
  const env:NodeJS.ProcessEnv={};
  for(const [key,value] of Object.entries(process.env)){
    if(['SYSTEMROOT','WINDIR','TEMP','TMP','USERPROFILE','LOCALAPPDATA','APPDATA','SYSTEMDRIVE','COMSPEC','PATHEXT','HOME','LANG','PROCESSOR_ARCHITECTURE'].includes(key.toUpperCase()))env[key]=value;
  }
  // No app credentials, proxy overrides, custom download URLs, shell, or npm.
  // The reviewed development Playwright dependency owns its CDN download.
  await new Promise<void>((resolve,reject)=>{
    execFile(process.execPath,[script,'install','chromium','--no-shell'],{windowsHide:true,timeout:180_000,maxBuffer:512*1024,env:{...env,ELECTRON_RUN_AS_NODE:'1',PLAYWRIGHT_BROWSERS_PATH:destination,PLAYWRIGHT_SKIP_BROWSER_GC:'1',PLAYWRIGHT_DOWNLOAD_CONNECTION_TIMEOUT:'60000'}},error=>error?reject(new Error('CHROMIUM_RUNTIME_DOWNLOAD_FAILED')):resolve());
  });
};
let manager:ReturnType<typeof createOptionalChromiumManager>|undefined;
const get=()=>manager??=createOptionalChromiumManager({dataDir:app.getPath('userData'),canInstall:()=>!!cli(),install});
export const optionalChromiumStatus=()=>get().status();
/** Main-only lease; release only after the owned Chromium process has closed. */
export const acquireOptionalChromium=()=>get().acquire();
let confirming=false;
export const changeOptionalChromium=async(action:unknown):Promise<void>=>{
  if(action!=='install'&&action!=='remove')throw new Error('CHROMIUM_RUNTIME_INVALID_ACTION');
  if(confirming)throw new Error('CHROMIUM_RUNTIME_BUSY');
  confirming=true;
  try{
    const state=await get().status();
    if(action==='install'?!state.canInstall:!state.canRemove)throw new Error('CHROMIUM_RUNTIME_ACTION_UNAVAILABLE');
    const result=await dialog.showMessageBox({type:'question',title:'Chromium runtime',message:action==='install'?'Download the optional development Chromium runtime?':'Remove the optional Chromium runtime?',detail:action==='install'?'Requires internet and at least 3 GiB free disk space. This experimental runtime is not the default Browser.':'Only Tomny-managed runtime binaries are removed. Personal Chrome and browsing profiles are not removed.',buttons:['Continue','Cancel'],defaultId:1,cancelId:1,noLink:true});
    if(result.response!==0)return;
    await get()[action]();
  }finally{confirming=false;}
};
