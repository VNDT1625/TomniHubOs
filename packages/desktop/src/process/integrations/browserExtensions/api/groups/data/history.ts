import {randomUUID} from 'node:crypto';
import {z} from 'zod';
import {urlCoveredBy} from '@process/integrations/browserExtensions/api/matchPattern';
import type {WebNavigationPort} from '@process/integrations/browserExtensions/api/groups/browser/webNavigation';
import type {TabsPort} from '@process/integrations/browserExtensions/api/groups/browser/tabs';
import {ApiError,defineApiMethod,type ApiGroup,type GroupContext,type CallContext} from '@process/integrations/browserExtensions/api/types';
type Visit={id:string;url:string;title:string;lastVisitTime:number;visitCount:number;typedCount:number};
const callers=['service-worker','frame'] as const;
const query=z.object({text:z.string().max(1024),startTime:z.number().finite().nonnegative().optional(),endTime:z.number().finite().nonnegative().optional(),maxResults:z.number().int().min(1).max(1000).optional()}).strict();
const allowed=(call:CallContext,url:string)=>/^https?:\/\//u.test(url)&&urlCoveredBy(call.grants.granted().origins,url);
const safeUrl=(raw:string):string|undefined=>{
  try{const url=new URL(raw);if(!['http:','https:'].includes(url.protocol)||url.username||url.password||raw.length>4096)return undefined;url.hash='';return url.href;}catch{return undefined;}
};
/** Session-only, per-approved-extension data. Never reads agent research or previous browsing. */
export const createHistoryApi=(context:GroupContext,navigation?:WebNavigationPort,tabs?:TabsPort):ApiGroup&{reset:(id:string)=>void}=>{
  const stores=new Map<string,Map<string,Visit>>();
  const reset=(id:string):void=>{stores.delete(id);};
  const need=(call:CallContext)=>{if(!navigation||!tabs)throw new ApiError('UNSUPPORTED','Browser session history is not available.');return stores.get(call.extensionId);};
  const unsubscribe=navigation?.subscribe(event=>{
    if(event.phase!=='completed')return;
    const tab=tabs?.list().find(item=>item.id===event.tabId&&item.url===event.url);
    const url=safeUrl(event.url);
    if(!tab||!url)return;
    for(const id of context.grants.ids()){
      const grant=context.grants.get(id);
      if(!grant?.hasPermission('history')||!urlCoveredBy(grant.granted().origins,url))continue;
      let store=stores.get(id);
      if(!store){if(stores.size>=64)continue;store=new Map();stores.set(id,store);}
      const prior=store.get(url);
      const row={id:prior?.id??randomUUID(),url,title:tab.title.slice(0,512),lastVisitTime:event.timeStamp,visitCount:(prior?.visitCount??0)+1,typedCount:0};
      store.delete(url);store.set(url,row);
      if(store.size>1000)store.delete(store.keys().next().value!);
      context.events.emit({extensionId:id,name:'history.onVisited',payload:row});
    }
  });
  const revoke=context.events.subscribe(event=>{if(event.name==='permissions.onRemoved')reset(event.extensionId);});
  return {reset,dispose:()=>{unsubscribe?.();revoke();stores.clear();},methods:[
    defineApiMethod({name:'history.search',callers,requires:['history'],audit:true,args:z.tuple([query]),handle:(call,[q])=>{
      const text=q.text.toLowerCase(),start=q.startTime??Date.now()-24*3600_000,end=q.endTime??Date.now();
      return [...(need(call)?.values()??[])].filter(row=>allowed(call,row.url)&&row.lastVisitTime>=start&&row.lastVisitTime<=end&&(row.url.toLowerCase().includes(text)||row.title.toLowerCase().includes(text))).sort((a,b)=>b.lastVisitTime-a.lastVisitTime).slice(0,q.maxResults??100);
    }}),
    defineApiMethod({name:'history.deleteUrl',callers,requires:['history'],audit:true,args:z.tuple([z.object({url:z.string().max(4096)}).strict()]),handle:(call,[q])=>{
      const url=safeUrl(q.url);if(!url||!allowed(call,url))throw new ApiError('REJECTED','History URL is not approved.');
      if(need(call)?.delete(url))context.events.emit({extensionId:call.extensionId,name:'history.onVisitRemoved',payload:{allHistory:false,urls:[url]}});
      return null;
    }}),
    defineApiMethod({name:'history.deleteAll',callers,requires:['history'],audit:true,args:z.tuple([]),handle:call=>{
      need(call);reset(call.extensionId);context.events.emit({extensionId:call.extensionId,name:'history.onVisitRemoved',payload:{allHistory:true}});return null;
    }}),
  ]};
};
