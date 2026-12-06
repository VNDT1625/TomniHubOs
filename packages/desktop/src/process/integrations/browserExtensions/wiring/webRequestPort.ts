import type {Session} from 'electron';
import type {NetworkEvent,WebRequestPort} from '@process/integrations/browserExtensions/api/groups/browser/webRequest';

/** Owns only the terminal event slots of the dedicated Browser session. */
export const createWebRequestPort=(session:Session):WebRequestPort&{dispose:()=>void}=>{
  const listeners=new Set<(event:NetworkEvent)=>void>();
  const notify=(event:NetworkEvent):void=>{for(const listener of listeners){try{listener(event);}catch{/* isolated listener */}}};
  const filter={urls:['http://*/*','https://*/*']};
  const base=(details:{id:number;webContentsId?:number;url:string;method:string;resourceType:string;timestamp:number})=>{
    if(typeof details.webContentsId!=='number')return undefined;
    const type=({mainFrame:'main_frame',subFrame:'sub_frame',stylesheet:'stylesheet',script:'script',image:'image',font:'font',object:'object',xhr:'xmlhttprequest',ping:'ping',media:'media',webSocket:'websocket'} as Record<string,string>)[details.resourceType]??'other';
    return {requestId:String(details.id),tabId:details.webContentsId,url:details.url,method:details.method,type,timeStamp:details.timestamp};
  };
    let enabled=false;
  const setEnabled=(next:boolean):void=>{
    if(enabled===next)return;
    enabled=next;
    if(!next){session.webRequest.onCompleted(null);session.webRequest.onErrorOccurred(null);return;}
    session.webRequest.onCompleted(filter,details=>{
      const data=base(details);if(data)notify({...data,phase:'completed',statusCode:details.statusCode,fromCache:details.fromCache});
    });
    session.webRequest.onErrorOccurred(filter,details=>{
      const data=base(details);if(data)notify({...data,phase:'error',error:String(details.error).slice(0,128)});
    });
  };
  return {setEnabled,subscribe:listener=>{listeners.add(listener);return ()=>{listeners.delete(listener);};},dispose:()=>{listeners.clear();setEnabled(false);}};
};
