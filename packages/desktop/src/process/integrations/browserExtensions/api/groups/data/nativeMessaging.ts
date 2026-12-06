import {z} from 'zod';
import {ApiError,defineApiMethod,type ApiGroup,type GroupContext} from '@process/integrations/browserExtensions/api/types';

export type NativeMessagingPort=Readonly<{
  send:(id:string,extensionName:string,host:string,message:unknown)=>Promise<unknown>;
  cancel:(id:string)=>void;
}>;
const host=z.string().min(1).max(128).regex(/^[a-z0-9_]+(?:\.[a-z0-9_]+)*$/u);
const callers=['service-worker','frame'] as const;
export const createNativeMessagingApi=(context:GroupContext,port?:NativeMessagingPort)=>{
  const leases=new Map<string,{until:number;grant:ReturnType<typeof context.grants.get>}>();
  const pending=new Map<string,object>();
  const reset=(id:string):void=>{leases.delete(id);pending.delete(id);port?.cancel(id);};
  const userAction=(id:string):void=>{
    const grant=context.grants.get(id);
    if(grant?.hasPermission('nativeMessaging')&&port)leases.set(id,{until:Date.now()+10_000,grant});
  };
  const unsubscribe=context.events.subscribe(event=>{if(event.name==='permissions.onRemoved')reset(event.extensionId);});
  const group:ApiGroup={methods:[
    defineApiMethod({name:'runtime.sendNativeMessage',callers,requires:['nativeMessaging'],audit:true,args:z.tuple([host,z.unknown()]),handle:async(call,[name,message])=>{
      if(!port)throw new ApiError('UNSUPPORTED','Native messaging host is unavailable.');
      const id=call.extensionId,lease=leases.get(id);
      if(pending.size)throw new ApiError('BUSY','Another native messaging request is open.');
      leases.delete(id);
      if(!lease||lease.until<Date.now()||lease.grant!==call.grants)throw new ApiError('PERMISSION_DENIED','Press the extension toolbar action before connecting.');
      const serialized=JSON.stringify(message);
      if(serialized===undefined||Buffer.byteLength(serialized)>32*1024)throw new ApiError('INVALID_ARGUMENTS','Invalid or oversized native message.');
      const token={};pending.set(id,token);
      try{
        const reply=await port.send(id,call.grants.name,name,JSON.parse(serialized));
        if(pending.get(id)!==token||context.grants.get(id)!==call.grants||!call.grants.hasPermission('nativeMessaging'))throw new ApiError('REJECTED','Native messaging permission changed.');
        return reply;
      }finally{if(pending.get(id)===token)pending.delete(id);}
    }}),
  ],dispose:()=>{unsubscribe();for(const id of new Set([...pending.keys(),...leases.keys()]))reset(id);}};
  return {...group,userAction,reset};
};
