import {z} from 'zod';
import {ApiError,defineApiMethod,type ApiGroup,type GroupContext} from '@process/integrations/browserExtensions/api/types';
export type IdentityPort=Readonly<{launch:(id:string,name:string,url:string,redirectOrigin:string)=>Promise<string>;cancel:(id:string)=>void}>;
const callers=['service-worker','frame'] as const;
const originOf=(id:string)=>'https://'+id+'.chromiumapp.org';
const redirect=(id:string,path=''):string=>{
  if(path.length>512||/[\\\u0000-\u001f]/u.test(path)||path.startsWith('//'))throw new ApiError('INVALID_ARGUMENTS','Invalid redirect path.');
  const base=originOf(id);
  const url=new URL('/'+path.replace(/^\//u,''),base);
  if(url.origin!==base)throw new ApiError('INVALID_ARGUMENTS','Invalid redirect path.');
  return url.href;
};
export const createIdentityApi=(context:GroupContext,port?:IdentityPort):ApiGroup&{reset:(id:string)=>void}=>{
  const pending=new Map<string,object>();
  const reset=(id:string):void=>{pending.delete(id);port?.cancel(id);};
  const unsubscribe=context.events.subscribe(event=>{if(event.name==='permissions.onRemoved'&&!context.grants.get(event.extensionId)?.hasPermission('identity'))reset(event.extensionId);});
  return {reset,dispose:()=>{unsubscribe();for(const id of pending.keys())reset(id);},methods:[
    defineApiMethod({name:'identity.getRedirectURL',callers,requires:['identity'],args:z.union([z.tuple([]),z.tuple([z.string().max(512)])]),handle:(call,args)=>redirect(call.extensionId,typeof args[0]==='string'?args[0]:'')}),
    defineApiMethod({name:'identity.launchWebAuthFlow',callers,requires:['identity'],audit:true,args:z.tuple([z.object({url:z.string().max(4096),interactive:z.boolean().optional()}).strict()]),handle:async(call,[details])=>{
      if(!port)throw new ApiError('UNSUPPORTED','Interactive identity host is unavailable.');
      if(details.interactive!==true)throw new ApiError('UNSUPPORTED','Only interactive authentication with user approval is supported.');
      let target:URL;try{target=new URL(details.url);}catch{throw new ApiError('INVALID_ARGUMENTS','Invalid login URL.');}
      const id=call.extensionId,origin=originOf(id);
      if(target.protocol!=='https:'||target.username||target.password||target.origin===origin||target.hostname==='localhost'||target.hostname.endsWith('.localhost')||/^\d+(?:\.\d+){3}$/u.test(target.hostname)||target.hostname.startsWith('['))throw new ApiError('REJECTED','Login requires an HTTPS provider.');
      if(pending.size)throw new ApiError('BUSY','An authentication flow is already open.');
      const token={};pending.set(id,token);
      try{
        const result=await port.launch(id,call.grants.name,target.href,origin);
        if(pending.get(id)!==token||context.grants.get(id)!==call.grants||!call.grants.hasPermission('identity'))throw new ApiError('REJECTED','Authentication permission changed.');
        const url=new URL(result);
        if(url.origin!==origin||url.username||url.password||result.length>16384)throw new ApiError('REJECTED','Invalid extension callback.');
        return url.href;
      }finally{if(pending.get(id)===token)pending.delete(id);}
    }}),
  ]};
};
