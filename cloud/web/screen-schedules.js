import {createScreenContext} from './platform.js';
import {viState,viCancellation,canRequestCloudCancel,requestCloudCancel} from './chat-workspace.js';
export function createScreen(){
 const ctx=createScreenContext("schedules",["schedule-list"]),{$,node,link,api,guarded,message}=ctx;
async function schedules(){
  const {items}=await api('/v1/schedules');const list=$('schedule-list');list.replaceChildren();
  for(const e of items){const card=node('article',undefined,'entry'),b=node('button','Xóa lịch nhắc');card.append(node('strong',e.message),node('p',(e.enabled?'Đã bật':'Đã tắt')+' · mỗi '+e.interval_minutes+' phút'),node('small',new Date(e.next_at).toLocaleString('vi-VN')));b.onclick=guarded(async()=>{if(confirm('Dừng các lần nhắc tiếp theo?')){await api('/v1/schedules/'+e.id,'DELETE');await schedules();}});card.append(b);list.append(card);}
}
 return {init(){
  $('load-schedules').onclick=guarded(schedules);
  $('schedule-form').onsubmit=guarded(async()=>{
    if(!confirm('Tạo nhắc việc Cloud định kỳ?'))return;
    await api('/v1/schedules','POST',{message:$('schedule-message').value,intervalMinutes:Number($('schedule-interval').value),nextAt:new Date($('schedule-start').value).toISOString()});
    $('schedule-message').value='';await schedules();
  });
 },setSession(value,options){ctx.setSession(value,options);}};
}
