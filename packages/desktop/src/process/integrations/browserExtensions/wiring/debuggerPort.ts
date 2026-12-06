import type {WebContents,Session,BrowserWindow,dialog as Dialog} from 'electron';
import type {IBrowserViewManager} from '@process/browser/browserViewManager';
import type {DebuggerPort} from '@process/integrations/browserExtensions/api/groups/browser/debugger';
import {ApiError} from '@process/integrations/browserExtensions/api/types';
const ALLOWED=new Set(['Page.getLayoutMetrics','Performance.enable','Performance.getMetrics','Performance.disable']);
export const createDebuggerPort=(manager:IBrowserViewManager,profile:Session,getWindow:()=>BrowserWindow|null|undefined,dialog:typeof Dialog):DebuggerPort&{dispose:()=>void}=>{
  const entries=new Map<string,{contents?:WebContents;cancelled:boolean}>();
  const find=(tabId:number,url:string):WebContents|undefined=>{
    const visible=manager.listTabs().filter(tab=>tab.visible&&!tab.background);
    if(visible.length!==1)return undefined;
    const wc=manager.getWebContents(visible[0]!.id);
    return wc&&!wc.isDestroyed()&&wc.id===tabId&&wc.session===profile&&wc.getURL()===url?wc:undefined;
  };
  const detach=(id:string):void=>{
    const entry=entries.get(id);if(!entry)return;
    entries.delete(id);entry.cancelled=true;
    const wc=entry.contents;
    if(wc&&!wc.isDestroyed()&&wc.debugger.isAttached()){try{wc.debugger.detach();}catch{/* gone */}}
  };
  return {detach,dispose:()=>{for(const id of entries.keys())detach(id);},
    attach:async(id,name,tabId,url)=>{
      if(entries.size)return false;
      const window=getWindow(),wc=find(tabId,url);
      if(!window||window.isDestroyed()||!window.isFocused()||!wc||wc.debugger.isAttached())return false;
      const entry:{contents?:WebContents;cancelled:boolean}={cancelled:false};entries.set(id,entry);
      try{
        const choice=await dialog.showMessageBox(window,{type:'question',title:'Extension diagnostics',message:'Allow temporary page diagnostics?',detail:name.replace(/[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/gu,'').slice(0,120)+' — '+new URL(url).origin,buttons:['Allow once','Cancel'],defaultId:1,cancelId:1,noLink:true});
        if(choice.response!==0||entry.cancelled||entries.get(id)!==entry||find(tabId,url)!==wc||wc.debugger.isAttached())return false;
                wc.debugger.attach('1.3');entry.contents=wc;
        wc.debugger.once('detach',()=>{if(entries.get(id)===entry){entries.delete(id);entry.contents=undefined;}});
        return true;
      }finally{if(!entry.contents&&entries.get(id)===entry)entries.delete(id);}
    },
    command:async(id,tabId,url,method)=>{
      const wc=entries.get(id)?.contents;
      if(!ALLOWED.has(method)||!wc||find(tabId,url)!==wc||!wc.debugger.isAttached())throw new ApiError('REJECTED','Diagnostics target or command is not allowed.');
      return wc.debugger.sendCommand(method);
    },
  };
};
