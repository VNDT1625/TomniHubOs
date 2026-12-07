import {createScreenContext} from './platform.js';
import {viState,viCancellation,canRequestCloudCancel,requestCloudCancel} from './chat-workspace.js';
export function createScreen(){
 const ctx=createScreenContext("intelligence",["models","cloud-jobs","workflow-list","workflow-status","context-list","context-count"]),{$,node,link,api,guarded,message}=ctx;
async function workflows(){
 const data=await api('/v1/workflows'),list=$('workflow-list');list.replaceChildren();
 message('workflow-status',data.enabled?'Đã bật thử nghiệm quy trình văn bản':'Chưa có thử nghiệm quy trình văn bản');
 $('workflow-submit').disabled=!data.enabled;
 for(const w of data.items){
  const card=node('article',undefined,'entry');card.append(node('strong',w.title),node('p',viState(w.state)));
  const inspect=node('button','Xem các bước'),detail=node('div');
  inspect.onclick=guarded(async()=>{const d=await api('/v1/workflows/'+w.id);detail.replaceChildren();for(const step of d.steps){detail.append(node('p',step.step_key+' · '+viState(step.state)));if(step.result)detail.append(node('p',step.result));}});
  card.append(inspect,detail);
  if(w.state==='active'){const cancel=node('button','Hủy các bước còn lại');cancel.onclick=guarded(async()=>{if(confirm('Hủy các bước đang chờ và bước tiếp theo? Lượt gọi nhà cung cấp đang chạy có thể vẫn hoàn thành.')){await api('/v1/workflows/'+w.id+'/cancel','POST',{});await workflows();}});card.append(cancel);}
  list.append(card);
 }
}
const selectedContext=new Map();
async function jobContext(){
 const kind=$('context-kind').value,data=await api('/v1/workspace/records?kind='+encodeURIComponent(kind)),list=$('context-list');
 list.replaceChildren();
 for(const record of data.items.slice(0,30)){
  const label=node('label'),input=node('input');input.type='checkbox';
  const id=record.id,revision=record.revision;
  input.onchange=()=>{if(input.checked){if(selectedContext.size>=3){input.checked=false;message('platform-status','Chọn tối đa 3 bản ghi.');return;}selectedContext.set(kind+':'+id,{kind,id,revision});}else selectedContext.delete(kind+':'+id);message('context-count',selectedContext.size+' bản ghi đã chọn');};
  input.checked=selectedContext.has(kind+':'+id)&&selectedContext.get(kind+':'+id).revision===revision;
  if(!input.checked)selectedContext.delete(kind+':'+id);
  label.append(input,node('span',record.content));list.append(label);
 }
 message('context-count',selectedContext.size+' bản ghi đã chọn');
}
async function cloudJobs(){
  const [jobs,models]=await Promise.all([api('/v1/cloud-jobs'),api('/v1/intelligence/models')]);
  message('models',models.items.length?'Mô hình đã bật: '+models.items[0].id+' (thử nghiệm do đơn vị vận hành tài trợ)':'Tài khoản chưa được bật thử nghiệm AI.');
  const list=$('cloud-jobs');list.replaceChildren();
  for(const e of jobs.items){
    const card=node('article',undefined,'entry');
    card.append(node('strong',viState(e.kind)+' · '+viState(e.state)),node('p',e.prompt),node('p',new Date(e.dueAt).toLocaleString('vi-VN')));
    if(e.result)card.append(node('p',e.result));
    if(canRequestCloudCancel({...e,target:'cloud'})){
      const b=node('button',e.state==='running'?'Yêu cầu dừng':'Hủy');b.onclick=guarded(async()=>{if(confirm('Yêu cầu Cloud hủy? Chờ máy chủ xác nhận kết quả.')){const outcome=await requestCloudCancel(api,{...e,target:'cloud'});await cloudJobs();message('platform-status',viCancellation(outcome));}});card.append(b);
    }else if(!['queued','running','cancelling','cancel_requested'].includes(e.state)){
      const b=node('button','Xóa lịch sử');b.onclick=guarded(async()=>{if(confirm('Xóa nhiệm vụ và thông báo này?')){await api('/v1/cloud-jobs/'+e.id,'DELETE');await cloudJobs();}});card.append(b);
    }
    list.append(card);
  }
}
 return {init(){
  $('load-cloud-jobs').onclick=guarded(cloudJobs);
  $('load-workflows').onclick=guarded(workflows);
  $('workflow-form').onsubmit=guarded(async()=>{
   const steps=JSON.parse($('workflow-steps').value);
   if(!confirm('Chạy các bước văn bản bằng nhà cung cấp AI đã cấu hình? Bước phụ thuộc nhận kết quả bước trước.'))return;
   await api('/v1/workflows','POST',{requestId:crypto.randomUUID(),title:$('workflow-title').value,steps,confirmEgress:true});
   $('workflow-title').value='';$('workflow-steps').value='';await workflows();
  });
    $('load-context').onclick=guarded(jobContext);
  $('clear-context').onclick=()=>{selectedContext.clear();$('context-list').replaceChildren();message('context-count','Đã chọn 0 bản ghi');};
  $('cloud-job-form').onsubmit=guarded(async()=>{
    const kind=$('cloud-job-kind').value,prompt=$('cloud-job-prompt').value,time=$('cloud-job-time').value;
        const context=Array.from(selectedContext.values());
    if(kind!=='text'&&context.length)throw Error('Bỏ chọn bản ghi trước khi tạo nhắc việc.');
    if(!confirm(kind==='headless'?'Chạy văn bản trên Tomny Runtime đã cấu hình riêng? Không truy cập tệp hay dòng lệnh.':kind==='text'?'Gửi văn bản này và '+context.length+' bản ghi đã chọn tới nhà cung cấp AI đã cấu hình? Bản sao còn trong lịch sử nhiệm vụ. Không gửi thông tin xác thực.':'Lưu nhắc việc này lên Cloud?'))return;
    await api('/v1/cloud-jobs','POST',{requestId:crypto.randomUUID(),kind,prompt,confirmEgress:kind!=='reminder',...(context.length?{context}:{}),...(time?{dueAt:new Date(time).toISOString()}: {})});
    $('cloud-job-prompt').value='';$('cloud-job-time').value='';selectedContext.clear();$('context-list').replaceChildren();message('context-count','Đã chọn 0 bản ghi');await cloudJobs();
  });
 },setSession(value,options){ctx.setSession(value,options);selectedContext.clear();$('workflow-submit').disabled=true;}};
}
