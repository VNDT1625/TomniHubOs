import {createScreenContext} from './platform.js';
import {viState,viCancellation,canRequestCloudCancel,requestCloudCancel} from './chat-workspace.js';
export function createScreen(){
 const ctx=createScreenContext("administration",["admin-overview"]),{$,node,link,api,guarded,message}=ctx;
async function adminOverview(){
  const a=await api('/v1/admin/overview');message('admin-overview',JSON.stringify(a,null,2));
}
 return {init(){
    $('load-admin').onclick=guarded(adminOverview);
 },setSession(value,options){ctx.setSession(value,options);}};
}
