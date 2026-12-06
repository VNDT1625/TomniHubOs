import {randomUUID} from 'node:crypto';
import type {BrowserWindow,Session,dialog as ElectronDialog} from 'electron';
import type {IdentityPort} from '@process/integrations/browserExtensions/api/groups/ui/identity';
import {ApiError} from '@process/integrations/browserExtensions/api/types';
export const createIdentityPort=(Window:typeof BrowserWindow,sessionFor:(partition:string)=>Session,dialog:typeof ElectronDialog):IdentityPort&{dispose:()=>void}=>{
  const active=new Map<string,{window?:BrowserWindow;cancel?:()=>void}>();
  const cancel=(id:string):void=>{const entry=active.get(id);active.delete(id);entry?.cancel?.();if(entry?.window&&!entry.window.isDestroyed())entry.window.destroy();};
  return {cancel,dispose:()=>{for(const id of active.keys())cancel(id);},launch:async(id,name,target,redirectOrigin)=>{
    if(active.size)throw new ApiError('BUSY','Another authentication window is open.');
    const entry:{window?:BrowserWindow;cancel?:()=>void}={};active.set(id,entry);
    try{
      const initial=new URL(target);
      const approved=await dialog.showMessageBox({type:'question',title:'Extension authentication',message:'Allow extension sign-in?',detail:name.replace(/[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/gu,'').slice(0,120)+' — '+initial.origin,buttons:['Continue','Cancel'],defaultId:1,cancelId:1,noLink:true});
      if(approved.response!==0||active.get(id)!==entry)throw new ApiError('REJECTED','Authentication cancelled.');
      const profile=sessionFor('tomny-extension-oauth-'+randomUUID());
      profile.setPermissionRequestHandler((_contents,_permission,callback)=>callback(false));
      profile.setPermissionCheckHandler(()=>false);
      const denyDownload=(event:Electron.Event):void=>event.preventDefault();
      profile.on('will-download',denyDownload);
      const window=new Window({show:false,width:720,height:780,title:'Extension authentication — '+initial.hostname,webPreferences:{session:profile,contextIsolation:true,nodeIntegration:false,sandbox:true,webviewTag:false}});
      entry.window=window;
      try{return await new Promise<string>((resolve,reject)=>{
        let done=false;
        const finish=(value?:string):void=>{
          if(done)return;done=true;clearTimeout(timer);
          if(!window.isDestroyed())window.destroy();
          if(value)resolve(value);else reject(new ApiError('REJECTED','Authentication cancelled or timed out.'));
        };
        const timer=setTimeout(()=>finish(),120_000);
        entry.cancel=()=>finish();
        window.once('closed',()=>finish());
        window.webContents.setWindowOpenHandler(()=>({action:'deny'}));
        const navigate=(event:Electron.Event,raw:string):void=>{
          try{
            const url=new URL(raw);
            if(url.protocol!=='https:'||url.username||url.password){event.preventDefault();finish();return;}
            if(url.origin===redirectOrigin){event.preventDefault();finish(url.href);}
          }catch{event.preventDefault();finish();}
        };
        window.webContents.on('will-navigate',navigate);
        window.webContents.on('will-redirect',navigate);
        window.webContents.on('will-attach-webview',event=>event.preventDefault());
        void window.loadURL(target).then(()=>{if(!done&&!window.isDestroyed())window.show();},()=>finish());
      });}finally{
        profile.removeListener('will-download',denyDownload);
        if(!window.isDestroyed())window.destroy();
        await profile.clearStorageData().catch(():undefined=>undefined);
      }
    }finally{if(active.get(id)===entry)active.delete(id);}
  }};
};
