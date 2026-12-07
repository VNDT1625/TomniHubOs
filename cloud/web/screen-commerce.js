import {createScreenContext} from './platform.js';
import {viState,viCancellation,canRequestCloudCancel,requestCloudCancel} from './chat-workspace.js';
export function createScreen(){
 const ctx=createScreenContext("commerce",["entitlements","managed-status","compute-quote","compute-status","endpoint-list"]),{$,node,link,api,guarded,message}=ctx;
async function entitlements(){const data=await api('/v1/store/entitlements');const list=$('entitlements');list.replaceChildren();for(const e of data.items||[])list.append(node('p',String(e.package_id??e.packageId??'Quyền sử dụng')+' · '+viState(e.state??e.status??'')));if(!list.children.length)list.append(node('p','Không có quyền sử dụng.'));}
let currentQuote=null,currentRun=null,acceptId=null;
async function managedStatus(){
 const status=await api('/v1/managed/capabilities');let balance=null;
 if(status.creditConfigured)balance=await api('/v1/managed/credit');
 message('managed-status',JSON.stringify({configuration:status,balance},null,2));
}
async function refreshRun(){
 const id=currentRun||$('compute-run').value;if(!id)throw Error('Nhập mã lượt chạy hiện có.');
 const d=await api('/v1/managed/compute/runs/'+encodeURIComponent(id));currentRun=d.runId;message('compute-status',JSON.stringify(d,null,2));$('compute-cancel').disabled=['completed','cancelled','failed'].includes(d.state);
}
async function endpoints(){
 const data=await api('/v1/agent-connect/devices'),list=$('endpoint-list');list.replaceChildren();
 for(const d of data.devices.filter(d=>d.platform==='desktop')){
  const card=node('article',undefined,'entry'),state=node('pre');
  const route='/v1/agent-connect/devices/'+d.id+'/endpoint',refresh=async()=>{const v=await api(route);state.textContent=JSON.stringify(v,null,2);};
  const check=node('button','Kiểm tra địa chỉ truy cập'),create=node('button','Yêu cầu địa chỉ cố định'),remove=node('button','Thu hồi địa chỉ truy cập');
  check.onclick=guarded(refresh);
  create.onclick=guarded(async()=>{if(confirm('Yêu cầu địa chỉ quản lý cho '+d.name+'? Hệ thống phải xác minh quyền sử dụng, Gateway và điều khoản đã chấp nhận.')){await api(route,'POST',{requestId:crypto.randomUUID(),confirm:true,authenticatedGateway:true});await refresh();}});
  remove.onclick=guarded(async()=>{if(confirm('Thu hồi địa chỉ cố định?')){await api(route,'DELETE',{requestId:crypto.randomUUID(),confirm:true});await refresh();}});
  card.append(node('strong',d.name),check,create,remove,state);list.append(card);
 }
}
 return {init(){
  $('load-entitlements').onclick=guarded(entitlements);
  $('managed-refresh').onclick=guarded(managedStatus);
  $('endpoint-refresh').onclick=guarded(endpoints);
  $('compute-refresh-run').onclick=guarded(refreshRun);
  $('compute-quote-form').onsubmit=guarded(async()=>{
    currentQuote=null;acceptId=null;$('compute-accept').disabled=true;
    const requestId=crypto.randomUUID(),runId=$('compute-run').value,targetId=$('compute-target').value;
    currentQuote=await api('/v1/managed/compute/quote','POST',{requestId,runId,targetId,serviceLevel:'standard',isolation:'sandbox',networkClass:'restricted',maxCreditMinor:Number($('compute-budget').value),cpuMillis:Number($('compute-cpu').value),memoryMiB:Number($('compute-ram').value),diskMiB:Number($('compute-disk').value),expectedDurationMs:Number($('compute-seconds').value)*1000,deadlineAt:new Date(Date.now()+1800000).toISOString()});
    acceptId=crypto.randomUUID();message('compute-quote',JSON.stringify(currentQuote,null,2));$('compute-accept').disabled=false;
  });
  $('compute-accept').onclick=guarded(async()=>{
    if(!currentQuote||Date.parse(currentQuote.expiresAt)<=Date.now())throw Error('Báo giá đã hết hạn.');
    if(!confirm('Giữ chỗ tối đa '+currentQuote.maxCreditMinor+' đơn vị tín dụng nhỏ nhất theo đúng báo giá này?'))return;
    $('compute-accept').disabled=true;
    try{const d=await api('/v1/managed/compute/accept','POST',{requestId:acceptId,quoteId:currentQuote.quoteId,maxCreditMinor:currentQuote.maxCreditMinor,rateCardVersion:currentQuote.rateCardVersion,policyVersion:currentQuote.policyVersion,confirm:true});currentRun=d.runId;message('compute-status',JSON.stringify(d,null,2));$('compute-cancel').disabled=false;}
    catch(e){$('compute-accept').disabled=false;throw e;}
  });
  $('compute-cancel').onclick=guarded(async()=>{if(currentRun&&confirm('Hủy lượt chạy và yêu cầu dọn tài nguyên/quyết toán trong giới hạn?')){const d=await api('/v1/managed/compute/runs/'+encodeURIComponent(currentRun)+'/cancel','POST',{requestId:crypto.randomUUID(),confirm:true});message('compute-status',JSON.stringify(d,null,2));await refreshRun();}});
 },setSession(value,options){ctx.setSession(value,options);currentQuote=null;currentRun=null;acceptId=null;$('compute-accept').disabled=true;$('compute-cancel').disabled=true;}};
}
