/** Main-owned permission request, presented only in the trusted Tomny renderer. */
import { ipcMain, type BrowserWindow, type IpcMainInvokeEvent } from 'electron';
import { randomUUID } from 'node:crypto';
import type { AppPermissionRequest } from '@/common/security/appPermissionContract';
type Options={title:string;message:string;detail?:string;buttons:string[];cancelId:number;signal?:AbortSignal};
type Pending={view:AppPermissionRequest;parent:BrowserWindow;finish:(response:number)=>void;signal?:AbortSignal};
let pending:Pending|undefined;
let opening=false;
export const inAppPermissionPending=()=>opening||!!pending;
export async function requestInAppPermission(options:Options,parent?:BrowserWindow):Promise<{response:number}>{
  if(inAppPermissionPending()||options.signal?.aborted)return {response:options.cancelId};
  opening=true;
  try{
    const main=(await import('@process/bridge/applicationBridge')).getApplicationMainWindow();
    if(!main||main.isDestroyed()||(parent&&parent!==main)||options.signal?.aborted)return {response:options.cancelId};
    if(main.isMinimized())main.restore();
    if(!main.isVisible())main.show();
    main.focus();
    if(!main.isVisible()||main.isMinimized())return {response:options.cancelId};
    return await new Promise(resolve=>{
      const view:AppPermissionRequest={id:randomUUID(),title:options.title,message:options.message,detail:options.detail??'',buttons:[...options.buttons],cancelId:options.cancelId,expiresAt:Date.now()+120000};
      let timer:ReturnType<typeof setTimeout>;
      let done=false;
      const cancel=()=>finish(options.cancelId);
      const finish=(response:number)=>{
        if(done)return;
        done=true;clearTimeout(timer);options.signal?.removeEventListener('abort',cancel);
        if(pending?.view.id===view.id)pending=undefined;
        resolve({response});
      };
      pending={view,parent:main,finish,signal:options.signal};
      opening=false;
      timer=setTimeout(cancel,120000);timer.unref?.();
      options.signal?.addEventListener('abort',cancel,{once:true});
      if(options.signal?.aborted)cancel();
    });
  }finally{opening=false;}
}
const trusted=(event:IpcMainInvokeEvent,item:Pending)=>!item.parent.isDestroyed()&&event.sender===item.parent.webContents&&event.senderFrame===item.parent.webContents.mainFrame;
export function initAppPermissionPromptBridge(){
  ipcMain.handle('tomny-app-permission:pending',event=>{
    const item=pending;
    return item&&trusted(event,item)&&Date.now()<item.view.expiresAt&&!item.signal?.aborted?item.view:null;
  });
  ipcMain.handle('tomny-app-permission:decide',(event,payload:unknown)=>{
    const item=pending;
    if(!item||!trusted(event,item)||!item.parent.isVisible()||!item.parent.isFocused()||item.signal?.aborted||Date.now()>=item.view.expiresAt||!payload||typeof payload!=='object')return false;
    const {id,response}=payload as {id?:unknown;response?:unknown};
    if(id!==item.view.id||typeof response!=='number'||!Number.isInteger(response)||response<0||response>=item.view.buttons.length)return false;
    item.finish(response);return true;
  });
}
