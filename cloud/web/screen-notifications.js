import {createScreenContext} from './platform.js';
import {viState,viCancellation,canRequestCloudCancel,requestCloudCancel} from './chat-workspace.js';
export function createScreen(){
 const ctx=createScreenContext("notifications",["notification-list"]),{$,node,link,api,guarded,message}=ctx;
async function notifications(){
  const {items}=await api('/v1/notifications');const list=$('notification-list');list.replaceChildren();
  for(const n of items){const card=node('article',undefined,'entry');card.append(node('strong',n.read_at?'Đã đọc':'Chưa đọc'),node('p',n.message),node('small',new Date(n.created_at).toLocaleString('vi-VN')));list.append(card);}
}
 return {init(){
  $('load-notifications').onclick=guarded(notifications);
  $('read-notifications').onclick=guarded(async()=>{await api('/v1/notifications/read-all','POST',{});await notifications();});
 },setSession(value,options){ctx.setSession(value,options);}};
}
