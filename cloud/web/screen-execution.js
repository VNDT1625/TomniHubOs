import {createScreenContext} from './platform.js';
import {viState,viCancellation,canRequestCloudCancel,requestCloudCancel} from './chat-workspace.js';
export function createScreen(){
 const ctx=createScreenContext("execution",["task-list","assignment-list"]),{$,node,link,api,guarded,message}=ctx;
async function tasks(){
  const {items}=await api('/v1/tasks');const list=$('task-list');list.replaceChildren();
  for(const e of items){const card=node('article',undefined,'entry');card.append(node('strong',e.title),node('p',viState(e.state)));if(e.state==='queued'){for(const [action,label] of [['complete','Đánh dấu hoàn thành thủ công'],['cancel','Hủy']]){const b=node('button',label);b.onclick=guarded(async()=>{await api('/v1/tasks/'+e.id+'/'+action,'POST',{});await tasks();});card.append(b);}}list.append(card);}
}
async function assignments(){
  const [data,devices]=await Promise.all([api('/v1/device-assignments'),api('/v1/agent-connect/devices')]);
  const select=$('assignment-device'),prev=select.value;select.replaceChildren();
  const option=node('option','Chọn máy tính');option.value='';select.append(option);
  for(const d of devices.devices.filter(d=>d.platform==='desktop')){const o=node('option',d.name+' · '+viState(d.status));o.value=d.id;select.append(o);}
  if(Array.from(select.options).some(o=>o.value===prev))select.value=prev;
  const list=$('assignment-list');list.replaceChildren();
  for(const e of data.items){const card=node('article',undefined,'entry');card.append(node('strong',e.title),node('p',viState(e.state)));if(e.result)card.append(node('p',e.result));
    if(['queued','accepted'].includes(e.state)){const b=node('button','Hủy nhiệm vụ được giao');b.onclick=guarded(async()=>{if(confirm('Hủy nhiệm vụ được giao này?')){await api('/v1/device-assignments/'+e.id+'/cancel','POST',{});await assignments();}});card.append(b);}list.append(card);}
}
 return {init(){
    $('load-tasks').onclick=guarded(tasks);
  $('load-assignments').onclick=guarded(assignments);
  $('assignment-form').onsubmit=guarded(async()=>{if(!confirm('Gửi nhiệm vụ đến máy tính đã chọn?'))return;await api('/v1/device-assignments','POST',{requestId:crypto.randomUUID(),deviceId:$('assignment-device').value,title:$('assignment-title').value});$('assignment-title').value='';await assignments();});
  $('task-form').onsubmit=guarded(async()=>{await api('/v1/tasks','POST',{title:$('task-title').value});$('task-title').value='';await tasks();});
 },setSession(value,options){ctx.setSession(value,options);$('assignment-device').replaceChildren();}};
}
