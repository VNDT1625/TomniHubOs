import { z } from 'zod';
import { ApiError,defineApiMethod,type ApiGroup,type GroupContext } from '@process/integrations/browserExtensions/api/types';

export type OffscreenPort=Readonly<{
  open:(id:string,url:string)=>Promise<void>;
  close:(id:string)=>void;
  exists:(id:string)=>boolean;
}>;
const callers=['service-worker','frame'] as const;
// No device capture, clipboard, geolocation or audio playback privileges.
const reasons=z.enum(['BLOBS','DOM_PARSER','WORKERS','LOCAL_STORAGE','MATCH_MEDIA','BATTERY_STATUS']);
const options=z.object({url:z.string().min(1).max(512),reasons:z.array(reasons).min(1).max(6),justification:z.string().min(1).max(512)}).strict();
export const ownDocumentUrl=(id:string,raw:string):string=>{
  const path=raw.replace(/^\//u,'');
  if(!/^[a-zA-Z0-9_./-]+\.html?$/u.test(path)||path.split('/').some(part=>!part||part==='.'||part==='..'))throw new ApiError('REJECTED','Only a bundled extension HTML document is allowed.');
  return 'chrome-extension://'+id+'/'+path;
};
export const createOffscreenApi=(context:GroupContext,port?:OffscreenPort):ApiGroup&{reset:(id:string)=>void}=>{
  const pending=new Map<string,object>();
  const owned=new Set<string>();
  const need=()=>{if(!port)throw new ApiError('UNSUPPORTED','Offscreen document host is unavailable.');return port;};
  const reset=(id:string):void=>{pending.delete(id);owned.delete(id);port?.close(id);};
    const unsubscribe=context.events.subscribe(event=>{if(event.name==='permissions.onRemoved'&&!context.grants.get(event.extensionId)?.hasPermission('offscreen'))reset(event.extensionId);});
  return {reset,dispose:()=>{unsubscribe();for(const id of new Set([...owned,...pending.keys()]))reset(id);},methods:[
    defineApiMethod({name:'offscreen.createDocument',callers,requires:['offscreen'],audit:true,args:z.tuple([options]),handle:async(call,[details])=>{
      const host=need(),id=call.extensionId,url=ownDocumentUrl(id,details.url);
      if(pending.has(id)||host.exists(id))throw new ApiError('REJECTED','An offscreen document already exists.');
            for(const owner of owned)if(!host.exists(owner))owned.delete(owner);
      if(pending.size+owned.size>=16)throw new ApiError('BUSY','Offscreen document capacity reached.');
      const token={};pending.set(id,token);
      try{
        await host.open(id,url);
        if(pending.get(id)!==token||context.grants.get(id)!==call.grants||!call.grants.hasPermission('offscreen'))throw new ApiError('REJECTED','Offscreen permission changed.');
        owned.add(id);return null;
      }catch(error){if(pending.get(id)===token)host.close(id);throw error;}
      finally{if(pending.get(id)===token)pending.delete(id);}
    }}),
    defineApiMethod({name:'offscreen.hasDocument',callers,requires:['offscreen'],args:z.tuple([]),handle:call=>need().exists(call.extensionId)}),
    defineApiMethod({name:'offscreen.closeDocument',callers,requires:['offscreen'],audit:true,args:z.tuple([]),handle:call=>{need();reset(call.extensionId);return null;}}),
  ]};
};
