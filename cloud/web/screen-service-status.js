import {createScreenContext} from './platform.js';
import {viState,viCancellation,canRequestCloudCancel,requestCloudCancel} from './chat-workspace.js';
export function createScreen(){
 const ctx=createScreenContext("service-status",["capabilities"]),{$,node,link,api,guarded,message}=ctx;

 return {init(){
  $('load-services').onclick=guarded(async()=>{const data=await api('/v1/services','GET',undefined,false);const list=$('capabilities');list.replaceChildren();for(const [k,v] of Object.entries(data.capabilities||{}))list.append(node('p',k+' — '+(v?'Khả dụng/đã cấu hình':'Chưa bật')));});
 },setSession(value,options){ctx.setSession(value,options);}};
}
