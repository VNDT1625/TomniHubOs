import type {ApiGroup,GroupContext} from '@process/integrations/browserExtensions/api/types';
import type {TabsPort} from '@process/integrations/browserExtensions/api/groups/browser/tabs';
import {urlCoveredBy} from '@process/integrations/browserExtensions/api/matchPattern';

export type NetworkEvent=Readonly<{phase:'completed'|'error';requestId:string;tabId:number;url:string;method:string;type:string;timeStamp:number;statusCode?:number;fromCache?:boolean;error?:string}>;
export type WebRequestPort=Readonly<{subscribe:(listener:(event:NetworkEvent)=>void)=>()=>void;setEnabled?:(enabled:boolean)=>void}>;
/** Passive terminal notifications, never intercept or mutate a request. */
export const createWebRequestApi=(context:GroupContext,port?:WebRequestPort,tabs?:TabsPort):ApiGroup=>{
  let second=0,count=0;
  const unsubscribe=port?.subscribe(event=>{
    const stamp=Math.floor(Date.now()/1000);
    if(stamp!==second){second=stamp;count=0;}
    if(++count>120)return;
    const tab=tabs?.list().find(item=>item.id===event.tabId);
    if(!tab||!/^https?:\/\//u.test(tab.url)||!/^https?:\/\//u.test(event.url)||event.url.length>4096)return;
    for(const id of context.grants.ids()){
      const grant=context.grants.get(id);
      if(!grant?.hasPermission('webRequest'))continue;
      const origins=grant.granted().origins;
      if(!urlCoveredBy(origins,tab.url)||!urlCoveredBy(origins,event.url))continue;
      const {phase,...details}=event;
      context.events.emit({extensionId:id,name:phase==='completed'?'webRequest.onCompleted':'webRequest.onErrorOccurred',payload:{...details,frameId:details.type==='main_frame'?0:-1,parentFrameId:-1}});
    }
  });
  return {methods:[],dispose:()=>{unsubscribe?.();}};
};
