import {newConversation,parseConversation,pendingRequest,saveConversation,stageRequest,dispatchPending,acknowledgePending} from './chat-workspace.js';
import {canRequestCloudCancel,requestCloudCancel,cancellationMessage,revokeLocalChannel,localDeviceRows,hasActiveJobs,createLiveRefresh,localConnection,requestChatJson,optionalLocalUnavailable,jobProgress,loadPermissionHistory,createJobStream,validApiPath,plainTextNode,viState,viError,viCancellation,viLocalConnection,cloudSendAllowed,createJobSnapshots,shouldRefreshChat} from './chat-workspace.js';
const $=id=>document.getElementById(id);
const node=(tag,text,cls)=>plainTextNode(document,tag,text,cls);
let session='',generation=0,busy=false,current=null,records=[],devices=[],available=false,history=[],allowance=null,channels=[],channelAvailable=false,networkReady=false,sessionExpired=false,permissionHistory={available:false,events:[]},localHistoryStale=false;
const status=text=>{$('chat-status').textContent=text;};
const localView=()=> $('chat-target').value==='local-agent'||location.hash==='#local-agent-access';
const snapshot=()=>JSON.stringify([history,allowance,devices,channels,channelAvailable,permissionHistory,localHistoryStale,networkReady,available]);
const snapshots=createJobSnapshots();
const stream=createJobStream({onMode:mode=>{
 $('chat-stream-status').textContent=mode==='streaming'?'Đã kết nối cập nhật trực tiếp; kiểm tra định kỳ để xác minh kết quả.':mode==='connecting'?'Đang kết nối cập nhật trực tiếp; vẫn kiểm tra định kỳ.':mode==='auth'?'Vui lòng đăng nhập lại.':mode==='polling'?'Chưa có luồng trực tiếp; đang cập nhật định kỳ thông minh.':'Đang chờ cập nhật.';
 if(mode==='polling')live.wake();
},onAuth:()=>{sessionExpired=true;networkReady=false;live.stop();status('Vui lòng đăng nhập lại.');render();},onEvent:event=>{
 const job=history.find(x=>x.target==='cloud'&&x.id===event.jobId);
 if(!job||!hasActiveJobs([job])){live.wake();return;}
 if(!snapshots.accept(event,history))return;
 if(event.state!==job.state)live.wake();
 if(!busy)renderHistory();
}});
function syncStream(){stream.sync(current?.id,session,Boolean(session&&!sessionExpired&&networkReady&&navigator.onLine!==false&&history.some(x=>x.target==='cloud'&&hasActiveJobs([x]))));}
function resetStream(){stream.stop();snapshots.clear();}
const live=createLiveRefresh({interval:2000,maxInterval:30000,shouldRefresh:()=>shouldRefreshChat({hasSession:!!session,sessionExpired,online:navigator.onLine!==false,history,localView:localView(),networkReady,allowance,pending:current?.data.pending}),refresh:()=>action(async api=>{if(!networkReady||current?.data.pending)await refresh(api);else{if(localView())await refreshConnections(api);await loadHistory(api);}},{background:true})});
function render(){
 const focus=document.activeElement?.dataset?.focusKey;
 const connections=$('local-agent-devices');connections.replaceChildren();
 $('local-agent-refresh').disabled=busy||!session||sessionExpired;
 $('local-agent-status').textContent=!session?'Đăng nhập để quản lý Local Agent.':!channelAvailable?'Chưa có trạng thái kênh. Làm mới hoặc bật Local Agent trên máy tính.':'Chỉ máy tính có thể cấp quyền cho phiên Agent. Thu hồi ngăn nhận nhiệm vụ mới; nhiệm vụ đang chạy có thể chưa rõ kết quả.';
 for(const {device,channel} of localDeviceRows(devices,channelAvailable?channels:[])){
  const card=node('article',undefined,'entry');card.append(node('strong',device.name),node('p','Máy tính: '+(networkReady?viState(device.status):'lần cuối ghi nhận '+viState(device.status))),node('small','Kết nối gần nhất: '+(device.lastSeenAt?new Date(device.lastSeenAt).toLocaleString('vi-VN'):'Chưa rõ')));
  if(channel){card.append(node('p','Kênh đã cấp quyền · hết hạn '+new Date(channel.expires_at??channel.expiresAt).toLocaleString('vi-VN')));const revoke=node('button','Thu hồi quyền Agent');revoke.dataset.focusKey='revoke:'+channel.id;revoke.disabled=busy||!networkReady||sessionExpired;revoke.onclick=()=>{if(confirm('Thu hồi quyền kênh Agent này? Nhiệm vụ đang chạy có thể chưa rõ kết quả.'))void action(async api=>{await revokeLocalChannel(api,channel.id);await refreshConnections(api);await loadHistory(api);status('Đã xác nhận thu hồi quyền và làm mới danh sách kênh.');});};card.append(revoke);}
  else card.append(node('p',channelAvailable?'Chưa cấp quyền. Mở Tomny Desktop và bật Local Agent cho phiên cần dùng.':'Chưa rõ trạng thái quyền.'));
  connections.append(card);
 }
 if(!connections.children.length)connections.append(node('p',networkReady?'Chưa có máy tính. Đăng ký thiết bị từ Tomny Desktop trước.':'Chưa xác minh danh sách thiết bị. Làm mới khi có kết nối.'));
 const audit=$('local-agent-history');audit.replaceChildren();
 if(!permissionHistory.available)audit.append(node('p','Chưa có lịch sử quyền từ máy chủ. Không suy đoán lịch sử.'));
 else if(!permissionHistory.events.length)audit.append(node('p','Chưa ghi nhận sự kiện cấp quyền.'));
 else for(const e of permissionHistory.events)audit.append(node('p',e.name+' · '+viState(e.kind)+' · '+new Date(e.t).toLocaleString('vi-VN')));
 const list=$('chat-conversations');list.replaceChildren();
 for(const record of records){const b=node('button',record.data.title,'chat-conversation');b.type='button';b.dataset.focusKey='conversation:'+record.id;b.disabled=busy||sessionExpired;b.setAttribute('aria-pressed',String(current?.id===record.id));b.onclick=()=>void action(async api=>{resetStream();current=record;history=[];localHistoryStale=false;$('chat-prompt').value='';await loadHistory(api);live.wake();});list.append(b);}
 $('chat-new').disabled=busy||!session||!networkReady||sessionExpired;$('chat-refresh').disabled=busy||!session||sessionExpired;
 $('chat-current').textContent=current?.data.title??'Chọn hoặc tạo cuộc trò chuyện';
 const target=$('chat-target').value,pending=current?.data.pending;
 $('chat-target').disabled=busy||!!pending;
 $('chat-device-row').hidden=target==='cloud';
 const options=target==='local-agent'?(channelAvailable?channels:[]):devices;const select=$('chat-device'),old=select.value;
 select.replaceChildren();const choice=node('option',target==='local-agent'?'Chọn kênh đã cấp quyền':'Chọn máy tính');choice.value='';select.append(choice);
 for(const d of options){const o=node('option',String(d.name)+(target==='local'?' · '+viState(d.status):' · '+viState(localConnection(channels,devices,d.id,channelAvailable).state)));o.value=d.id;select.append(o);}
 if(options.some(d=>d.id===old))select.value=old;
 $('chat-device').disabled=busy||!!pending;
 $('chat-prompt').disabled=busy||!current||!!pending;
 $('chat-prompt').maxLength=target==='local'?200:4000;
 const connection=localConnection(channels,devices,select.value,channelAvailable);
 $('chat-submit').disabled=busy||!networkReady||sessionExpired||!current||!!pending||(target==='cloud'?!cloudSendAllowed(available,allowance):target==='local-agent'?connection.state==='offline'||!channelAvailable||!select.value:!select.value);
 $('chat-pending').hidden=!pending;
 $('chat-retry').disabled=busy||!networkReady||sessionExpired||!pending;
 $('chat-pending-text').textContent=pending?'Yêu cầu '+(pending.target==='cloud'?'Cloud':'Desktop')+' chưa xác nhận. Thử lại với cùng mã yêu cầu; không gửi bản mới.':'';
 $('chat-permission').textContent=target==='cloud'?(available?'Cloud thử nghiệm văn bản đã bật. Không truy cập tệp hay công cụ cục bộ. Mỗi tài khoản chạy một nhiệm vụ.':'Cloud Runtime chưa được bật cho tài khoản này.'): target==='local-agent'?viLocalConnection(connection)+'. Chỉ chạy trong phiên đã cấp quyền; vẫn cần duyệt quyền công cụ.':'Hộp thư nhiệm vụ máy tính thủ công. Người dùng phải chấp nhận và hoàn thành.';
  const duration=s=>Math.floor(s/60)+' phút '+(s%60)+' giây';
 $('chat-quota').textContent=allowance?.configured===true?'Hạn mức Cloud: '+duration(allowance.remainingSeconds)+' còn lại · '+duration(allowance.reservedSeconds)+' giữ chỗ · '+allowance.activeTasks+' đang chạy · '+viState(allowance.state)+(allowance.endsAt?' · kết thúc '+new Date(allowance.endsAt).toLocaleString('vi-VN'):''):'Chưa có hạn mức Cloud hoặc chưa bật thử nghiệm. Máy chủ kiểm soát mọi giới hạn.';
 renderHistory();
 restoreFocus(focus);
}
function restoreFocus(key){if(key){const match=Array.from(document.querySelectorAll('[data-focus-key]')).find(el=>el.dataset.focusKey===key&&!el.disabled);match?.focus({preventScroll:true});}}
function renderHistory(){
 const focus=document.activeElement?.dataset?.focusKey;
 const out=$('chat-history'),top=out.scrollTop,atEnd=out.scrollHeight-out.clientHeight-top<32;out.replaceChildren();
 if(!history.length)out.append(node('p',networkReady?'Chưa có nhiệm vụ trong cuộc trò chuyện này.':'Lịch sử chưa xác minh. Làm mới khi có kết nối.'));
 if(localHistoryStale)out.append(node('p','Chưa có lịch sử Local Agent mới; dữ liệu hiển thị là lần ghi nhận gần nhất.'));
 for(const item of history){
  const box=node('article',undefined,'chat-turn');
  const view=snapshots.view(item),progress=jobProgress(view.job);box.append(node('small',(item.target==='cloud'?'Cloud':'Desktop')+' · '+viState(view.job.state)+(view.terminalPreview?' · đang xác minh kết quả':'')),node('p',String(item.prompt??item.title??''),'chat-user'));
  if(progress.active||view.terminalPreview){const bar=node('progress');bar.setAttribute('aria-label',viState(view.job.state));box.append(bar);}
  if(progress.output!==null){if(progress.partial)box.append(node('small',view.terminalPreview?'Kết quả SSE đang chờ xác minh':'Kết quả từng phần từ máy chủ'));box.append(node('p',progress.output,'chat-result'));}
  if(item.usage){const u=item.usage;box.append(node('small','Thời gian: '+(u.elapsedMs??'—')+' ms · Token đầu vào: '+(u.inputTokens??'—')+' · Token đầu ra: '+(u.outputTokens??'—')));}
  if(canRequestCloudCancel(item)&&canRequestCloudCancel(view.job)){const cancel=node('button',item.state==='running'?'Yêu cầu dừng':'Hủy nhiệm vụ đang chờ');cancel.dataset.focusKey='cancel:'+item.id;cancel.disabled=busy||!networkReady||sessionExpired;cancel.onclick=()=>{if(confirm('Yêu cầu Cloud hủy nhiệm vụ? Nhiệm vụ đang chạy có thể tiếp tục đến khi máy chủ xác nhận kết quả.'))void action(async api=>{const outcome=await requestCloudCancel(api,item);await loadHistory(api);status(viCancellation(outcome));live.wake();});};box.append(cancel);}
  out.append(box);
 }
 out.scrollTop=atEnd?out.scrollHeight:top;restoreFocus(focus);
}
async function action(fn,{background=false}={}){
 if(busy||!session||sessionExpired){if(busy&&!background)status('Đang cập nhật. Vui lòng thử lại sau khi cập nhật xong.');return {changed:false};}const g=generation,access=session,before=snapshot();
 busy=true;if(!background){status('');render();}
 const api=async(path,method='GET',payload)=>{
  if(g!==generation)throw Error('Session changed');
  if(!validApiPath(path))throw Error('Invalid service path');
  const data=await requestChatJson(fetch,path,{method,redirect:'error',headers:{authorization:'Bearer '+access,...(payload!==undefined?{'content-type':'application/json'}:{})},...(payload!==undefined?{body:JSON.stringify(payload)}:{})});
  if(g!==generation)throw Error('Session changed');
  return data;
 };
 let failed=false;
 try{await fn(api);if(g===generation){const wasOffline=!networkReady;networkReady=navigator.onLine!==false;if(background&&wasOffline&&networkReady)status('Đã khôi phục kết nối.');}}
 catch(e){failed=true;if(g===generation){networkReady=false;channelAvailable=false;permissionHistory={available:false,events:[]};localHistoryStale=true;if(e?.status===401){sessionExpired=true;live.stop();}status(viError(e));}}
 finally{if(g===generation){busy=false;if(!background||failed||before!==snapshot())render();else if(snapshots.size())renderHistory();live.sync();syncStream();}}
 return {failed,changed:g===generation&&before!==snapshot()};
}
function keep(record){
 current=record;records=[record,...records.filter(x=>x.id!==record.id)];
}
async function refreshAllowance(api){
 try{const a=await api('/v1/headless/allowance');allowance=a.configured===true&&['trial-available','trial','subscription','exhausted'].includes(a.state)&&[a.remainingSeconds,a.reservedSeconds,a.activeTasks].every(v=>Number.isSafeInteger(v)&&v>=0)?a:null;}catch(e){if(!optionalLocalUnavailable(e))throw e;allowance=null;}
}
async function loadHistory(api){
 await refreshAllowance(api);
 if(!current){history=[];snapshots.clear();localHistoryStale=false;return;}
 const id=current.id;
 const jobs=await api('/v1/headless/jobs/'+id);
 if(!Array.isArray(jobs.items))throw Error('Invalid job list');
 const localIds=current.data.assignments;
 const assignments=localIds.length?await api('/v1/device-assignments'):{items:[]};
 if(!Array.isArray(assignments.items))throw Error('Invalid assignments');
 let localJobs=history.filter(x=>x.target==='local-agent');localHistoryStale=false;try{const a=await api('/v1/local-agent/jobs/'+id);if(!Array.isArray(a.items))throw Error('Invalid Local Agent jobs');localJobs=a.items;}catch(e){if(!optionalLocalUnavailable(e))throw e;channelAvailable=false;localHistoryStale=true;}
 history=[...jobs.items.map(x=>({...x,target:'cloud'})),...assignments.items.filter(x=>localIds.includes(x.id)).map(x=>({...x,target:'local'})),...localJobs.map(x=>({...x,target:'local-agent'}))].sort((a,b)=>Date.parse(a.createdAt??a.created_at??0)-Date.parse(b.createdAt??b.created_at??0));
 snapshots.reconcile(history);
}
async function refresh(api){
 const d=await api('/v1/workspace/records?kind=chat');
 if(!Array.isArray(d.items))throw Error('Invalid workspace records');
 records=d.items.map(parseConversation).filter(Boolean);
 const previous=current?.id;current=records.find(x=>x.id===previous)??records[0]??null;if(current?.id!==previous){resetStream();history=[];}
 const runtime=await api('/v1/headless/status');
 available=runtime.configured===true&&runtime.mode==='text-only';
 await refreshConnections(api);
 await loadHistory(api);
}
async function refreshConnections(api){
 channelAvailable=false;
 const list=await api('/v1/agent-connect/devices');if(!Array.isArray(list.devices))throw Error('Invalid Desktop list');devices=list.devices.filter(x=>x.platform==='desktop');
 try{const ch=await api('/v1/local-agent/channels');if(!Array.isArray(ch.items))throw Error('Invalid Local Agent channels');channels=ch.items;channelAvailable=true;}catch(e){if(!optionalLocalUnavailable(e))throw e;channels=[];}
 permissionHistory=await loadPermissionHistory(api);
}
async function submitSaved(api){
 // If dispatch or the following metadata save fails, keep the original pending ID.
 const job=await dispatchPending(api,current);
 keep(await acknowledgePending(api,current,job));
 $('chat-prompt').value='';await loadHistory(api);status('Đã lưu xác nhận nhiệm vụ.');
}
export function setChatSession(value){
 live.stop();resetStream();generation++;session=value;busy=false;current=null;records=[];history=[];devices=[];available=false;allowance=null;channels=[];channelAvailable=false;networkReady=false;sessionExpired=false;permissionHistory={available:false,events:[]};localHistoryStale=false;
 $('chat-workspace').hidden=!session;$('chat-prompt').value='';$('chat-title').value='';$('chat-device').replaceChildren();$('chat-target').value='cloud';status('');render();
 if(session){live.start();void action(refresh);}
}
export function initChat(){
 $('chat-prompt').addEventListener('keydown',e=>{if(e.key==='Enter'&&(e.ctrlKey||e.metaKey)&&!e.isComposing&&!$('chat-submit').disabled){e.preventDefault();$('chat-form').requestSubmit();}});
 $('chat-target').onchange=()=>{render();live.wake();};$('chat-device').onchange=render;
 window.addEventListener('online',()=>{if(session&&!sessionExpired){live.wake();void action(refresh);}});
 window.addEventListener('hashchange',()=>{if(localView())live.wake();else live.sync();});
 window.addEventListener('offline',()=>{stream.stop();networkReady=false;channelAvailable=false;permissionHistory={available:false,events:[]};localHistoryStale=true;status('Mất kết nối. Yêu cầu đã lưu không tự gửi lại.');render();live.sync();});
 $('chat-refresh').onclick=()=>void action(refresh);
 $('local-agent-refresh').onclick=()=>void action(refresh);
 $('chat-new').onclick=()=>void action(async api=>{
  const title=$('chat-title').value.trim()||'Cuộc trò chuyện mới';
  keep(await saveConversation(api,newConversation(crypto.randomUUID(),title)));
  resetStream();history=[];localHistoryStale=false;$('chat-title').value='';$('chat-prompt').value='';status('Đã lưu cuộc trò chuyện.');
 });
 $('chat-form').onsubmit=e=>{e.preventDefault();if(busy||!networkReady||sessionExpired||!current||current.data.pending)return;
  const target=$('chat-target').value;
  if(target==='cloud'&&!cloudSendAllowed(available,allowance))return;
  if(target==='local-agent'&&(!channelAvailable||localConnection(channels,devices,$('chat-device').value,channelAvailable).state==='offline'||!$('chat-device').value))return;
  if(!confirm(target==='cloud'?'Lưu yêu cầu vào cuộc trò chuyện Cloud và gửi văn bản đến nhà cung cấp AI đã cấu hình? Không gửi thông tin xác thực.':target==='local-agent'?'Gửi nhiệm vụ đến phiên Agent máy tính đã cấp quyền? Quyền công cụ vẫn được kiểm soát.':'Lưu và gửi nhiệm vụ thủ công đến máy tính đã chọn?'))return;
  void action(async api=>{
   const pending=pendingRequest(target,$('chat-prompt').value,crypto.randomUUID(),$('chat-device').value);
   keep(await stageRequest(api,current,pending));await submitSaved(api);live.wake();
  });
 };
 $('chat-retry').onclick=()=>{if(!busy&&networkReady&&!sessionExpired&&current?.data.pending&&confirm('Thử lại đúng yêu cầu đã lưu?'))void action(submitSaved);};
 render();
}
