import {z} from 'zod';
import {ApiError,defineApiMethod,type ApiGroup,type GroupContext} from '@process/integrations/browserExtensions/api/types';
import type {TabsPort} from '@process/integrations/browserExtensions/api/groups/browser/tabs';
import {urlCoveredBy} from '@process/integrations/browserExtensions/api/matchPattern';
export type DebuggerPort=Readonly<{
  attach:(id:string,name:string,tabId:number,url:string)=>Promise<boolean>;
  detach:(id:string)=>void;
  command:(id:string,tabId:number,url:string,method:string)=>Promise<unknown>;
}>;
const target=z.object({tabId:z.number().int().min(0).max(2147483647)}).strict();
const methods=z.enum(['Page.getLayoutMetrics','Performance.enable','Performance.getMetrics','Performance.disable']);
const callers=['service-worker','frame'] as const;
export const createDebuggerApi=(context:GroupContext,tabs?:TabsPort,port?:DebuggerPort)=>{
  const active=new Map<string,{tabId:number;url:string;grant:ReturnType<typeof context.grants.get>;timer:ReturnType<typeof setTimeout>}>();
    const pending=new Map<string,{tabId:number;url:string}>();
  const leases=new Map<string,{until:number;grant:ReturnType<typeof context.grants.get>}>();
  const userAction=(id:string):void=>{const grant=context.grants.get(id);if(port&&grant?.hasPermission('debugger'))leases.set(id,{until:Date.now()+10_000,grant});};
  const reset=(id:string,notify=false):void=>{
        pending.delete(id);
    leases.delete(id);
    const entry=active.get(id);active.delete(id);
    if(entry){clearTimeout(entry.timer);port?.detach(id);if(notify&&context.grants.has(id))context.events.emit({extensionId:id,name:'debugger.onDetach',payload:{tabId:entry.tabId},args:[{tabId:entry.tabId},'canceled_by_user']});}
    else port?.detach(id);
  };
  const allowed=(id:string,tabId:number,url?:string):boolean=>{
    const grant=context.grants.get(id),tab=tabs?.list().find(t=>t.id===tabId&&t.active&&!t.loading);
    return !!grant?.hasPermission('debugger')&&!!tab&&/^https?:\/\//u.test(tab.url)&&(!url||url===tab.url)&&(urlCoveredBy(grant.granted().origins,tab.url)||context.hasActiveTabGrant?.(id,tab)===true);
  };
  const revoke=tabs?.subscribe(event=>{
        for(const [id,entry] of pending)if(!allowed(id,entry.tabId,entry.url)||event.type==='updated'&&event.tab.id===entry.tabId&&event.changes.status==='loading')reset(id);
    for(const [id,entry] of active)if(!allowed(id,entry.tabId,entry.url)||event.type==='updated'&&event.tab.id===entry.tabId&&event.changes.status==='loading')reset(id,true);
  });
  const permissions=context.events.subscribe(event=>{if(event.name==='permissions.onRemoved')reset(event.extensionId,true);});
  const group:ApiGroup={methods:[
    defineApiMethod({name:'debugger.attach',callers,requires:['debugger'],audit:true,args:z.tuple([target,z.literal('1.3')]),handle:async(call,[t])=>{
      if(!port)throw new ApiError('UNSUPPORTED','Debugger host unavailable.');
      const id=call.extensionId,tab=tabs?.list().find(t2=>t2.id===t.tabId);
      if(!tab||!allowed(id,t.tabId))throw new ApiError('PERMISSION_DENIED','Only an approved active Browser tab may be inspected.');
      if(active.size||pending.size)throw new ApiError('BUSY','A debugger session is already open.');
            const lease=leases.get(id);leases.delete(id);
      if(!lease||lease.until<Date.now()||lease.grant!==call.grants)throw new ApiError('PERMISSION_DENIED','Press the extension toolbar action before diagnostics.');
      const token={tabId:tab.id,url:tab.url};pending.set(id,token);
      try{
        const ok=await port.attach(id,call.grants.name,tab.id,tab.url);
        if(!ok||pending.get(id)!==token||context.grants.get(id)!==call.grants||!allowed(id,tab.id,tab.url)){if(pending.get(id)===token)port.detach(id);throw new ApiError('REJECTED','Debugger approval or tab changed.');}
        active.set(id,{tabId:tab.id,url:tab.url,grant:call.grants,timer:setTimeout(()=>reset(id,true),5*60_000)});
        return null;
      }finally{if(pending.get(id)===token)pending.delete(id);}
    }}),
    defineApiMethod({name:'debugger.sendCommand',callers,requires:['debugger'],audit:true,args:z.union([z.tuple([target,methods]),z.tuple([target,methods,z.object({}).strict()])]),handle:async(call,[t,method])=>{
      const id=call.extensionId,entry=active.get(id);
      if(!port||!entry||entry.tabId!==t.tabId||entry.grant!==call.grants||!allowed(id,t.tabId,entry.url))throw new ApiError('PERMISSION_DENIED','No approved debugger session.');
      const result=await port.command(id,t.tabId,entry.url,method);
      if(active.get(id)!==entry||!allowed(id,t.tabId,entry.url))throw new ApiError('REJECTED','Debugger session ended.');
      return result;
    }}),
    defineApiMethod({name:'debugger.detach',callers,requires:['debugger'],audit:true,args:z.tuple([target]),handle:(call,[t])=>{
      if(active.get(call.extensionId)?.tabId!==t.tabId)throw new ApiError('REJECTED','No owned debugger session.');
      reset(call.extensionId);return null;
    }}),
    defineApiMethod({name:'debugger.getTargets',callers,requires:['debugger'],args:z.tuple([]),handle:call=>tabs?.list().filter(tab=>allowed(call.extensionId,tab.id)).map(tab=>({id:String(tab.id),tabId:tab.id,type:'page',title:tab.title,url:tab.url,attached:active.get(call.extensionId)?.tabId===tab.id}))??[]}),
  ],dispose:()=>{revoke?.();permissions();for(const id of new Set([...active.keys(),...pending.keys(),...leases.keys()]))reset(id);}};
    return {...group,reset,userAction};
};
