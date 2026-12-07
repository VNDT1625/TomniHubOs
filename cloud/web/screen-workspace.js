import {createScreenContext} from './platform.js';
import {viState,viCancellation,canRequestCloudCancel,requestCloudCancel} from './chat-workspace.js';
export function createScreen(){
 const ctx=createScreenContext("workspace",["records"]),{$,node,link,api,guarded,message}=ctx;
async function workspace(){
    const query=new URLSearchParams({kind:$('record-filter').value,q:$('record-search').value});
  const {items}=await api('/v1/workspace/records?'+query);const list=$('records');list.replaceChildren();
  for(const e of items){const card=node('article',undefined,'entry');const area=node('textarea');area.value=e.content;area.maxLength=10000;const save=node('button','Lưu');save.onclick=guarded(async()=>{await api('/v1/workspace/records','PUT',{kind:e.kind,id:e.id,revision:e.revision,content:area.value});await workspace();});const del=node('button','Xóa');del.onclick=guarded(async()=>{if(confirm('Xóa bản ghi Cloud này?')){await api('/v1/workspace/records','DELETE',{kind:e.kind,id:e.id,revision:e.revision});await workspace();}});card.append(node('small',viState(e.kind)+' · phiên bản dữ liệu '+e.revision),area,save,del);list.append(card);}
}
 return {init(){
    $('load-records').onclick=guarded(workspace);
  $('record-filter').onchange=guarded(workspace);
  $('note-form').onsubmit=guarded(async()=>{if(!confirm('Lưu ghi chú trên Tomny Cloud? Không lưu thông tin xác thực hoặc khóa riêng.'))return;await api('/v1/workspace/records','PUT',{kind:$('record-kind').value,id:crypto.randomUUID(),revision:0,content:$('note-content').value});$('note-content').value='';await workspace();});
 },setSession(value,options){ctx.setSession(value,options);}};
}
