import {z} from 'zod';
import {ApiError,defineApiMethod,type ApiGroup,type GroupContext,type CallContext} from '@process/integrations/browserExtensions/api/types';
import type {TabsPort} from '@process/integrations/browserExtensions/api/groups/browser/tabs';
import type {PortTab} from '@process/integrations/browserExtensions/api/groups/shared/tabAccess';
import {ownDocumentUrl} from '@process/integrations/browserExtensions/api/groups/ui/offscreen';

export type SidePanelPort=Readonly<{open:(extensionId:string,tabId:number,url:string,toggle:boolean)=>Promise<boolean>;close:(extensionId:string)=>void}>;
type Options={path?:string;enabled?:boolean};
const callers=['frame','service-worker'] as const;
const tabId=z.number().int().min(0).max(2147483647);
const options=z.object({tabId:tabId.optional(),path:z.string().max(512).optional(),enabled:z.boolean().optional()}).strict();
export const createSidePanelApi=(context:GroupContext,tabs?:TabsPort,port?:SidePanelPort)=>{
  const defaults=new Map<string,Options>();
  const behavior=new Map<string,boolean>();
  const leases=new Map<string,{tabId:number;url:string;until:number;grant:ReturnType<typeof context.grants.get>}>();
  const reset=(id:string):void=>{defaults.delete(id);behavior.delete(id);leases.delete(id);port?.close(id);};
  const active=():PortTab|undefined=>tabs?.list().find(tab=>tab.active&&!tab.loading&&/^https?:\/\//u.test(tab.url));
  const permitted=(_call:CallContext,requested?:number):PortTab=>{
    const tab=active();if(!tab||requested!==undefined&&tab.id!==requested)throw new ApiError('REJECTED','Only the active Browser tab is supported.');
    return tab;
  };
  const configured=(id:string)=>({path:context.grants.get(id)?.defaultSidePanel,enabled:true,...defaults.get(id)});
  const execute=async(id:string,tab:PortTab,toggle:boolean):Promise<boolean>=>{
    const value=configured(id);
    if(!port||!value.enabled||!value.path)return false;
    return port.open(id,tab.id,ownDocumentUrl(id,value.path),toggle);
  };
  const userAction=(id:string,tab:PortTab,noPopup:boolean):boolean=>{
    const grant=context.grants.get(id);
    if(!grant?.hasPermission('sidePanel')||!port)return false;
    leases.set(id,{tabId:tab.id,url:tab.url,until:Date.now()+1000,grant});
    // Tomny opens a declared panel on its toolbar action when there is no popup,
    // unless the extension explicitly opts out.
    if(!(behavior.get(id)??noPopup)||!configured(id).enabled||!configured(id).path)return false;
    leases.delete(id);
    void execute(id,tab,true).catch(():undefined=>undefined);
    return true;
  };
  const unsubscribe=context.events.subscribe(event=>{if(event.name==='permissions.onRemoved'&&!context.grants.get(event.extensionId)?.hasPermission('sidePanel'))reset(event.extensionId);});
  const group:ApiGroup={methods:[
    defineApiMethod({name:'sidePanel.setOptions',callers,requires:['sidePanel'],args:z.tuple([options]),audit:true,handle:(call,[value])=>{
      if(value.tabId!==undefined)throw new ApiError('UNSUPPORTED','Per-tab panel options are not supported.');
      if(value.path!==undefined)ownDocumentUrl(call.extensionId,value.path);
      defaults.set(call.extensionId,{...defaults.get(call.extensionId),...value});port?.close(call.extensionId);return null;
    }}),
    defineApiMethod({name:'sidePanel.getOptions',callers,requires:['sidePanel'],args:z.tuple([z.object({tabId:tabId.optional()}).strict()]),handle:(call,[q])=>{if(q.tabId!==undefined)permitted(call,q.tabId);return configured(call.extensionId);}}),
    defineApiMethod({name:'sidePanel.setPanelBehavior',callers,requires:['sidePanel'],args:z.tuple([z.object({openPanelOnActionClick:z.boolean()}).strict()]),handle:(call,[value])=>{behavior.set(call.extensionId,value.openPanelOnActionClick);return null;}}),
    defineApiMethod({name:'sidePanel.getPanelBehavior',callers,requires:['sidePanel'],args:z.tuple([]),handle:call=>({openPanelOnActionClick:behavior.get(call.extensionId)??false})}),
    defineApiMethod({name:'sidePanel.open',callers,requires:['sidePanel'],audit:true,args:z.tuple([z.object({tabId:tabId.optional(),windowId:z.literal(1).optional()}).strict()]),handle:async(call,[q])=>{
      const tab=permitted(call,q.tabId),lease=leases.get(call.extensionId);
      leases.delete(call.extensionId);
      if(!lease||lease.until<Date.now()||lease.grant!==call.grants||lease.tabId!==tab.id||lease.url!==tab.url)throw new ApiError('PERMISSION_DENIED','A recent user action is required.');
      if(!await execute(call.extensionId,tab,false))throw new ApiError('REJECTED','Side panel could not open.');
      return null;
    }}),
    defineApiMethod({name:'sidePanel.close',callers,requires:['sidePanel'],args:z.union([z.tuple([]),z.tuple([z.object({tabId:tabId.optional(),windowId:z.literal(1).optional()}).strict()])]),handle:call=>{port?.close(call.extensionId);return null;}}),
  ],dispose:()=>{unsubscribe();for(const id of context.grants.ids())reset(id);}};
  return {...group,reset,userAction};
};
