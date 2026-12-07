// Durable workspace conversation metadata; jobs remain authoritative on the server.
// Never store credentials. A pending request is saved before dispatch.
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export function newConversation(id,title='New conversation'){
 if(!uuid.test(id)||typeof title!=='string'||!title.trim()||title.length>120)throw Error('Invalid conversation');
 return {id,revision:0,data:{format:'tomny-web-chat-v1',title:title.trim(),pending:null,assignments:[]}};
}
export function parseConversation(record){
 try{
  if(record.kind!=='chat'||!uuid.test(record.id)||!Number.isSafeInteger(record.revision)||record.revision<1||typeof record.content!=='string')return null;
  const d=JSON.parse(record.content);
  if(d.format!=='tomny-web-chat-v1'||typeof d.title!=='string'||!d.title.trim()||d.title.length>120||!Array.isArray(d.assignments)||d.assignments.length>30||d.assignments.some(x=>!uuid.test(x)))return null;
  if(d.pending!==null&&!validPending(d.pending))return null;
  return {id:record.id,revision:record.revision,data:{format:d.format,title:d.title,pending:d.pending,assignments:[...new Set(d.assignments)]}};
 }catch{return null;}
}
function validPending(p){
 return p&&uuid.test(p.requestId)&&['cloud','local','local-agent'].includes(p.target)&&typeof p.prompt==='string'&&p.prompt.trim()===p.prompt&&p.prompt.length>0&&p.prompt.length<=(p.target==='local'?200:4000)&&(p.target==='cloud'?p.deviceId===undefined&&p.channelId===undefined:p.target==='local-agent'?uuid.test(p.channelId)&&p.deviceId===undefined:uuid.test(p.deviceId)&&p.channelId===undefined);
}
export function pendingRequest(target,prompt,requestId,deviceId){
 const p={target,prompt:typeof prompt==='string'?prompt.trim():'',requestId,...(target==='local'?{deviceId}:target==='local-agent'?{channelId:deviceId}:{})};
 if(!validPending(p))throw Error(target==='local'?'Select a Desktop and enter a task up to 200 characters.':'Enter explicit Cloud text up to 4000 characters.');
 return p;
}
export async function saveConversation(api,conversation,data=conversation.data){
 const content=JSON.stringify(data);
 if(content.length>10000)throw Error('Conversation metadata is full. Start a new conversation.');
 const result=await api('/v1/workspace/records','PUT',{kind:'chat',id:conversation.id,revision:conversation.revision,content});
 if(result.id!==conversation.id||result.revision!==conversation.revision+1)throw Error('Invalid conversation save receipt');
 return {id:conversation.id,revision:result.revision,data};
}
export async function stageRequest(api,conversation,pending){
 if(conversation.data.pending)throw Error('Resolve the existing pending request first.');
 if(!validPending(pending))throw Error('Invalid pending request');
 if(pending.target==='local'&&conversation.data.assignments.length>=30)throw Error('Start a new conversation for additional Desktop assignments.');
 return saveConversation(api,conversation,{...conversation.data,pending});
}
export async function dispatchPending(api,conversation){
 const p=conversation.data.pending;
 if(!validPending(p))throw Error('No pending request');
 const job=p.target==='cloud'
  ? await api('/v1/cloud-jobs','POST',{requestId:p.requestId,conversationId:conversation.id,kind:'headless',prompt:p.prompt,confirmEgress:true})
  : p.target==='local-agent'?await api('/v1/local-agent/jobs','POST',{requestId:p.requestId,conversationId:conversation.id,channelId:p.channelId,prompt:p.prompt}):await api('/v1/device-assignments','POST',{requestId:p.requestId,deviceId:p.deviceId,title:p.prompt});
 if(!uuid.test(job?.id??''))throw Error('Invalid task receipt; retry same request');
 return job;
}
export async function acknowledgePending(api,conversation,job){
 if(!uuid.test(job?.id)||!validPending(conversation.data.pending))throw Error('Invalid task receipt');
 const assignments=conversation.data.pending.target==='local'?[...new Set([...conversation.data.assignments,job.id])]:conversation.data.assignments;
 return saveConversation(api,conversation,{...conversation.data,pending:null,assignments});
}

// Cloud accepts cancellation intent; GET remains authoritative for terminal status.
const active = new Set(['queued','running','accepted','claimed','cancelling','cancel_requested']);
// Request cancellation on the real endpoint; only an authoritative read may show stopped.
export const canRequestCloudCancel = job => job?.target==='cloud' && uuid.test(job.id??'') && ['queued','running'].includes(job.state);
export async function requestCloudCancel(api,job){
 if(!canRequestCloudCancel(job))throw Error('This job cannot be cancelled.');
 let rejected=false;
 try{await api('/v1/cloud-jobs/'+job.id+'/cancel','POST',{});}catch(e){if(e?.status!==409)throw e;rejected=true;}
 const actual=await api('/v1/cloud-jobs/'+job.id);
 if(actual?.id!==job.id||typeof actual.state!=='string')throw Error('Cancellation outcome unknown. Refresh task status.');
 return {job:actual,rejected};
}
export function cancellationMessage({job,rejected}){
 if(job.state==='cancelled')return 'Server confirms task cancelled.';
 if(['completed','failed','uncertain'].includes(job.state))return 'Server reports task '+job.state+'.';
 return rejected?'Cancellation rejected by Cloud. Task remains '+job.state+'.':'Cancellation requested. Server reports '+job.state+'; stop is not confirmed.';
}
export async function revokeLocalChannel(api,id){
 if(!uuid.test(id??''))throw Error('Invalid Local Agent channel.');
 const receipt=await api('/v1/local-agent/channels/'+id+'/disable','POST',{});
 if(receipt?.ok!==true)throw Error('Revocation not confirmed. Refresh channel list.');
}
export function localDeviceRows(devices,channels){
 return devices.filter(d=>d.platform==='desktop').map(device=>({device,channel:channels.find(c=>(c.device_id??c.deviceId)===device.id)??null}));
}
export const canCancelJob = job => job?.target === 'cloud' && job.state === 'queued';
export const hasActiveJobs = jobs => jobs.some(job => active.has(job.state));
export async function cancelQueuedJob(api, job) {
  if (!canCancelJob(job)) throw Error('Only queued Cloud jobs can be cancelled.');
  return api('/v1/cloud-jobs/'+job.id+'/cancel','POST',{});
}
// One bounded refresh at a time. Session reset invalidates queued work.
export function createLiveRefresh({refresh, shouldRefresh, schedule=setTimeout, unschedule=clearTimeout, interval=5000, maxInterval=30000}) {
  let timer=null, epoch=0, enabled=false, inFlight=false, delay=interval;
  function clear(){if(timer!==null){unschedule(timer);timer=null;}}
  function arm() {
    if (!enabled || !shouldRefresh()){clear();return;}
    if(timer!==null || inFlight)return;
    const g=epoch;
    timer=schedule(async()=>{
      if(g!==epoch)return;
      timer=null;
      if (!enabled || !shouldRefresh()) return;
      inFlight=true;
      let outcome;
      try { outcome=await refresh(); } catch { outcome={failed:true}; }
      finally {
        inFlight=false;
        if(g===epoch){
          if(outcome?.failed||outcome?.changed===false)delay=Math.min(maxInterval,delay*2);
          else delay=interval;
        }
        arm();
      }
    },delay);
  }
  return {
    start(){enabled=true;delay=interval;arm();},
    stop(){enabled=false;epoch++;clear();delay=interval;},
    wake(){delay=interval;clear();arm();},
    sync:arm
  };
}
export function jobProgress(job){
 const states={queued:'Queued · waiting for execution',accepted:'Accepted by Desktop',claimed:'Claimed by Agent',running:'Running · awaiting server output',cancel_requested:'Stop requested · awaiting confirmation',cancelling:'Stopping · awaiting confirmation',completed:'Completed',failed:'Failed',denied:'Denied',uncertain:'Outcome uncertain · check before retrying',cancelled:'Cancelled by server'};
 const partial=typeof job?.partialResult==='string'?job.partialResult:typeof job?.partial_result==='string'?job.partial_result:null;
 return {label:states[job?.state]??'Unknown state',active:active.has(job?.state),output:typeof job?.result==='string'?job.result:partial,partial:typeof job?.result!=='string'&&partial!==null};
}
export function permissionEvents(rows,now=Date.now()){
 if(!Array.isArray(rows))throw Error('Invalid permission history');
 const events=[];
 for(const r of rows){
  if(!uuid.test(r?.id??'')||!uuid.test(r?.device_id??''))continue;
  const add=(kind,at)=>{const t=Date.parse(at);if(Number.isFinite(t)&&t<=now)events.push({channelId:r.id,deviceId:r.device_id,name:String(r.name??'Desktop'),kind,at,t});};
  add('granted',r.created_at);
  add('revoked',r.revoked_at);
  add('device revoked',r.device_revoked_at);
  const expiry=Date.parse(r.expires_at),revoked=Date.parse(r.revoked_at),deviceRevoked=Date.parse(r.device_revoked_at);
  if((!Number.isFinite(revoked)||expiry<revoked)&&(!Number.isFinite(deviceRevoked)||expiry<deviceRevoked))add('expired',r.expires_at);
 }
 return events.sort((a,b)=>b.t-a.t||a.channelId.localeCompare(b.channelId));
}
export async function loadPermissionHistory(api){
 try{const data=await api('/v1/local-agent/permission-history');return {available:true,events:permissionEvents(data.items)};}
 catch(e){if(optionalLocalUnavailable(e))return {available:false,events:[]};throw e;}
}

/** An approved channel is not proof that its Desktop is currently connected. */
export function localConnection(channels,devices,selectedId,available=true){
 if(!available)return {state:'unavailable',label:'Local Agent status unavailable'};
 if(!Array.isArray(channels)||!channels.length)return {state:'unavailable',label:'No approved Local Agent channel'};
 const channel=channels.find(c=>c.id===selectedId);
 if(!channel)return {state:'select',label:'Select an approved Local Agent channel'};
 const device=devices.find(d=>d.id===(channel.device_id??channel.deviceId));
 const state=device?.status==='online'?'online':device?.status==='offline'?'offline':'unknown';
 return {state,label:state==='online'?'Desktop online · channel approved':state==='offline'?'Desktop offline · channel approved':'Channel approved · connection unverified'};
}
export const optionalLocalUnavailable = error => error?.status===404||error?.status===503;
export function screenStatus(phase,error){
 if(phase==='loading')return 'Loading…';
 if(phase==='error')return error instanceof Error?error.message:'Request failed. Refresh to try again.';
 return '';
}
export const screenLists=Object.freeze({catalogRefresh:['catalog'],releases:['releases'],entitlements:['entitlements'],workspace:['records'],tasks:['task-list'],assignments:['assignment-list'],workflows:['workflow-list'],jobContext:['context-list'],cloudJobs:['cloud-jobs'],cloudFiles:['cloud-file-list'],objects:['object-list'],oauthConnectors:['oauth-list'],endpoints:['endpoint-list'],githubRepos:['github-list'],notifications:['notification-list'],schedules:['schedule-list'],reviews:['review-list']});
export const emptyScreenText=id=>({catalog:'No packages found.',releases:'No published releases.',entitlements:'No entitlements.',records:'No workspace records.', 'task-list':'No tasks.', 'assignment-list':'No assignments.', 'workflow-list':'No workflows.', 'context-list':'No records available for context.', 'cloud-jobs':'No Cloud jobs.', 'cloud-file-list':'No Cloud files.', 'object-list':'No stored objects.', 'oauth-list':'No OAuth connectors.', 'endpoint-list':'No eligible Desktop devices.', 'github-list':'No repositories.', 'notification-list':'No notifications.', 'schedule-list':'No schedules.', 'review-list':'No submissions to review.'}[id]??'No items.');
// Never attach account authorization to an external or normalized-away API path.
// Load once, share concurrent requests, retry on failure, bind only the latest session.
export function createLazyPlatform(load){
 let module=null,pending=null,session='';
 function setSession(value){session=value;if(module)module.setPlatformSession(value);}
 function ensure(){
  if(module)return Promise.resolve(module);
  if(!pending)pending=Promise.resolve().then(load).then(m=>{m.initPlatform();m.setPlatformSession(session,{preserveDrafts:Boolean(session)});module=m;return m;}).finally(()=>{pending=null;});
  return pending;
 }
 return {ensure,setSession,ready:()=>module!==null};
}
// Translate presentation only; API states, IDs and user/AI text remain untouched.
export function viState(value){
 return ({queued:'Đang chờ',running:'Đang chạy',accepted:'Đã chấp nhận',claimed:'Agent đã nhận',completed:'Đã hoàn thành',failed:'Thất bại',cancel_requested:'Đã yêu cầu dừng',cancelling:'Đang dừng',cancelled:'Đã hủy',uncertain:'Chưa rõ kết quả',denied:'Bị từ chối',online:'Trực tuyến',offline:'Ngoại tuyến',unknown:'Chưa rõ',unavailable:'Không khả dụng',select:'Chưa chọn',granted:'Đã cấp quyền',revoked:'Đã thu hồi quyền','device revoked':'Đã thu hồi thiết bị',expired:'Hết hạn','trial-available':'Có thể dùng thử',trial:'Dùng thử',subscription:'Gói đăng ký',exhausted:'Hết hạn mức',active:'Đang hoạt động',pending:'Đang chờ',ready:'Sẵn sàng',disabled:'Đã tắt',enabled:'Đã bật',approved:'Đã duyệt',rejected:'Bị từ chối',approve:'Duyệt',reject:'Từ chối',desktop:'Máy tính',mobile:'Di động',headless:'AI văn bản Cloud',reminder:'Nhắc việc',text:'AI văn bản',note:'Ghi chú',memory:'Bộ nhớ',knowledge:'Kiến thức',chat:'Trò chuyện',settings:'Cài đặt',skill:'Kỹ năng',stable:'Ổn định'})[value]??String(value??'Chưa rõ');
}
export function viError(e){
 const m=e instanceof Error?e.message:'';
 const known={'Sign in again.':'Vui lòng đăng nhập lại.','Conflict. Refresh before trying again.':'Có xung đột. Làm mới trước khi thử lại.','Too many requests. Try refreshing later.':'Quá nhiều yêu cầu. Thử lại sau.','Service unavailable. Refresh before retrying; keep the original request ID.':'Dịch vụ chưa khả dụng. Làm mới trước khi thử lại, giữ nguyên mã yêu cầu.','Connection timed out. Refresh before retrying; keep the original request ID.':'Kết nối hết thời gian chờ. Làm mới trước khi thử lại, giữ nguyên mã yêu cầu.','Network unavailable. Refresh before retrying; keep the original request ID.':'Mất kết nối. Làm mới trước khi thử lại, giữ nguyên mã yêu cầu.','Invalid server response. Refresh before retrying; keep the original request ID.':'Phản hồi máy chủ không hợp lệ. Làm mới trước khi thử lại, giữ nguyên mã yêu cầu.','Resolve the existing pending request first.':'Xử lý yêu cầu đang chờ trước.','Enter explicit Cloud text up to 4000 characters.':'Nhập nội dung nhiệm vụ tối đa 4.000 ký tự.','Conversation metadata is full. Start a new conversation.':'Cuộc trò chuyện đã đầy. Hãy tạo cuộc trò chuyện mới.','Cancellation outcome unknown. Refresh task status.':'Chưa rõ kết quả hủy. Làm mới trạng thái nhiệm vụ.'};
 return known[m]??(/[ăâđêôơưàáảãạèéẻẽẹìíỉĩịòóỏõọùúủũụỳýỷỹỵ]/i.test(m)?m:'Yêu cầu thất bại. Kiểm tra kết nối và thử làm mới.'+(Number.isInteger(e?.status)?' (HTTP '+e.status+')':''));
}
export function viCancellation(outcome){
 const {job,rejected}=outcome;
 if(job.state==='cancelled')return 'Máy chủ xác nhận đã hủy nhiệm vụ.';
 return (rejected?'Cloud từ chối yêu cầu hủy. ':'Đã gửi yêu cầu hủy. ')+'Trạng thái máy chủ: '+viState(job.state)+'.'+(hasActiveJobs([job])?' Chưa xác nhận đã dừng.':'');
}
export function viLocalConnection(connection){
 return ({'Local Agent status unavailable':'Chưa có trạng thái Local Agent','No approved Local Agent channel':'Chưa có kênh Local Agent được cấp quyền','Select an approved Local Agent channel':'Chọn kênh Local Agent đã cấp quyền','Desktop online · channel approved':'Máy tính trực tuyến · kênh đã cấp quyền','Desktop offline · channel approved':'Máy tính ngoại tuyến · kênh đã cấp quyền','Channel approved · connection unverified':'Kênh đã cấp quyền · chưa xác minh kết nối'})[connection.label]??'Chưa rõ trạng thái Local Agent';
}
export function viEmpty(id){return ({catalog:'Không có gói.',releases:'Không có bản phát hành.',entitlements:'Không có quyền sử dụng.',records:'Không có bản ghi.', 'task-list':'Không có nhiệm vụ.', 'assignment-list':'Không có nhiệm vụ được giao.', 'workflow-list':'Không có quy trình.', 'context-list':'Không có bản ghi để đính kèm.', 'cloud-jobs':'Không có nhiệm vụ Cloud.', 'cloud-file-list':'Không có tệp Cloud.', 'object-list':'Không có đối tượng lưu trữ.', 'oauth-list':'Không có kết nối OAuth.', 'endpoint-list':'Không có máy tính phù hợp.', 'github-list':'Không có kho mã.', 'notification-list':'Không có thông báo.', 'schedule-list':'Không có lịch nhắc.', 'review-list':'Không có gói chờ xét duyệt.'})[id]??'Không có dữ liệu.';}
export function cloudSendAllowed(runtime,allowance){
 return Boolean(runtime&&!(allowance?.configured===true&&(allowance.state==='exhausted'||(allowance.remainingSeconds===0&&allowance.state!=='trial-available')||allowance.activeTasks>=1)));
}
export function createScreenRegistry(loaders){
 const slots=new Map();let session='';
 const has=name=>Object.hasOwn(loaders,name);
 function ensure(name){
  if(!has(name))return Promise.reject(Error('Unknown screen'));
  if(!slots.has(name)){
   const slot=createLazyPlatform(async()=>{
    const mod=await loaders[name](),screen=mod.createScreen();
    return {initPlatform:()=>screen.init(),setPlatformSession:(...args)=>screen.setSession(...args)};
   });
   slot.setSession(session);slots.set(name,slot);
  }
  return slots.get(name).ensure();
 }
 return {has,ensure,ready:name=>slots.get(name)?.ready()??false,setSession(value){session=value;for(const slot of slots.values())slot.setSession(value);}};
}
export function validApiPath(path){
 if(typeof path!=='string'||!path.startsWith('/v1/')||/[\\\\\r\n]/.test(path))return false;
 try{const url=new URL(path,'https://tomny.invalid');return url.origin==='https://tomny.invalid'&&url.pathname.startsWith('/v1/')&&!url.hash;}catch{return false;}
}
export function safeHttpsOrigin(value){
 const u=new URL(value);
 if(u.protocol!=='https:'||u.username||u.password||u.pathname!=='/'||u.search||u.hash)throw Error('Invalid authentication origin');
 return u.origin;
}
export function plainTextNode(document,tag,value,cls){
 const el=document.createElement(tag);if(value!==undefined)el.textContent=String(value);if(cls)el.className=cls;return el;
}
// Cloud publishes cumulative snapshots, not token deltas. GET is authoritative.
export function createJobSnapshots(){
 const events=new Map(),rank={queued:0,running:1,cancel_requested:2,cancelling:2,completed:3,failed:3,cancelled:3,uncertain:3};
 function accept(event,jobs){
  const job=jobs.find(j=>j.target==='cloud'&&j.id===event.jobId);
  if(!job||!hasActiveJobs([job]))return false;
  const prev=events.get(job.id);
  if(prev&&event.sequence<=prev.sequence)return false;
  if((rank[event.state]??-1)<Math.max(rank[job.state]??-1,rank[prev?.state]??-1))return false;
  if(prev&&rank[prev.state]===3)return false;
  events.set(job.id,{...event,partialResult:event.partialResult??prev?.partialResult});return true;
 }
 function view(job){
  if(job.target!=='cloud'||!hasActiveJobs([job]))return {job,provisional:false};
  const event=events.get(job.id);
  if(!event)return {job,provisional:false};
  const state=(rank[event.state]??-1)>=(rank[job.state]??-1)?event.state:job.state;
  return {job:{...job,state,partialResult:event.partialResult??job.partialResult},provisional:state!==job.state||typeof event.partialResult==='string',terminalPreview:rank[state]===3};
 }
 function reconcile(jobs){
  const activeIds=new Set(jobs.filter(j=>j.target==='cloud'&&hasActiveJobs([j])).map(j=>j.id));
  for(const id of events.keys())if(!activeIds.has(id))events.delete(id);
 }
 return {accept,view,reconcile,clear:()=>events.clear(),size:()=>events.size};
}
export function shouldRefreshChat({hasSession,sessionExpired,online,history,localView,networkReady,allowance,pending}){
 return Boolean(hasSession&&!sessionExpired&&online&&(hasActiveJobs(history)||localView||!networkReady||allowance?.activeTasks>0||pending));
}
// Strictly numbered cumulative snapshots, never executable HTML.
export function createJobEventParser(conversationId,onEvent,initialCursor=0){
 // PostgreSQL UUIDs in Cloud snapshots are canonical lowercase.
 conversationId=String(conversationId).toLowerCase();
 let buffer='',fields=[],size=0,cursor=initialCursor;
 function line(raw){
  const s=raw.endsWith('\r')?raw.slice(0,-1):raw;
  if(s===''){
   const frame=fields;fields=[];size=0;
   const type=frame.find(x=>x[0]==='event')?.[1];
   const id=frame.find(x=>x[0]==='id')?.[1];
   if(type!=='job'||!/^\d{1,15}$/.test(id??''))return;
   const seq=Number(id);if(!Number.isSafeInteger(seq)||seq<=cursor)return;
   let v;try{v=JSON.parse(frame.filter(x=>x[0]==='data').map(x=>x[1]).join('\n'));}catch{return;}
   if(v?.conversationId!==conversationId||!uuid.test(v.jobId??'')||!['queued','running','cancel_requested','cancelling','completed','failed','cancelled','uncertain'].includes(v.state)||!(v.partialResult===undefined||typeof v.partialResult==='string'&&v.partialResult.length<=131072))return;
   cursor=seq;onEvent({sequence:seq,jobId:v.jobId,state:v.state,partialResult:v.partialResult});
   return;
  }
  if(s.startsWith(':'))return;
  size+=s.length;if(size>524288)throw Error('SSE frame too large');
  const i=s.indexOf(':');if(i<0)return;
  const name=s.slice(0,i);if(['id','event','data'].includes(name))fields.push([name,s.slice(i+1).replace(/^ /,'')]);
 }
 return {push(chunk){buffer+=chunk;if(buffer.length>1048576)throw Error('SSE buffer too large');let i;while((i=buffer.indexOf('\n'))>=0){line(buffer.slice(0,i));buffer=buffer.slice(i+1);}},cursor:()=>cursor};
}
export function createJobStream({request=fetch,onEvent,onMode=()=>{},onAuth=()=>{},schedule=setTimeout,unschedule=clearTimeout,idleMs=45000,baseDelay=2000,maxDelay=30000}){
 let key='',credential='',epoch=0,controller=null,timer=null,cursor=0,delay=baseDelay,mode='idle',unsupported=false;
 function report(next){if(mode!==next){mode=next;onMode(next);}}
 function stop(){epoch++;key='';credential='';controller?.abort();controller=null;if(timer!==null)unschedule(timer);timer=null;cursor=0;delay=baseDelay;unsupported=false;report('idle');}
 function sync(conversationId,access,enabled){
  if(!enabled||!uuid.test(conversationId??'')||!access){if(key)stop();return;}
   conversationId=conversationId.toLowerCase();
  if(key===conversationId&&credential===access)return;
  stop();key=conversationId;credential=access;const g=epoch;
  async function connect(){
   if(g!==epoch||unsupported)return;
   const abort=new AbortController();controller=abort;let watchdog=null,reader,receivedBytes=false;
   const touch=()=>{if(watchdog!==null)unschedule(watchdog);watchdog=schedule(()=>abort.abort(),idleMs);};
   report('connecting');touch();
   try{
    const headers={Accept:'text/event-stream',Authorization:'Bearer '+access};if(cursor)headers['Last-Event-ID']=String(cursor);
    const res=await request('/v1/headless/jobs/'+conversationId+'/events',{method:'GET',headers,signal:abort.signal,redirect:'error',cache:'no-store',credentials:'omit'});
    if(g!==epoch)return;
    if(res.status===401){unsupported=true;report('auth');onAuth();return;}
    if([403,404,405,410,501].includes(res.status)||(res.ok&&!/^text\/event-stream(?:\s*;|$)/i.test(res.headers.get('content-type')??''))){unsupported=true;report('polling');return;}
    if(!res.ok||!res.body)throw Error('Stream unavailable');
    reader=res.body.getReader();const decoder=new TextDecoder();
    const parser=createJobEventParser(conversationId,e=>{if(g===epoch&&!abort.signal.aborted){cursor=e.sequence;delay=baseDelay;onEvent(e);}},cursor);
    report('streaming');
    while(g===epoch&&!abort.signal.aborted){const {done,value}=await reader.read();if(done){parser.push(decoder.decode());break;}receivedBytes=true;touch();parser.push(decoder.decode(value,{stream:true}));}
   }catch{/* Polling stays authoritative during reconnect. */}
   finally{
    if(watchdog!==null)unschedule(watchdog);
    if(reader){try{void reader.cancel().catch(()=>{});}catch{}}
    if(g===epoch){controller=null;if(!unsupported){report('polling');if(receivedBytes&&!abort.signal.aborted)delay=baseDelay;const wait=delay;delay=Math.min(maxDelay,delay*2);timer=schedule(()=>{timer=null;void connect();},wait);}}
   }
  }
  void connect();
 }
 return {sync,stop,mode:()=>mode};
}
export async function requestChatJson(request,path,options={},timeoutMs=15000){
 let response;
 try{response=await request(path,{...options,cache:'no-store',credentials:'omit',redirect:'error',signal:AbortSignal.timeout(timeoutMs)});}
 catch(e){throw Error(e?.name==='TimeoutError'||e?.name==='AbortError'?'Connection timed out. Refresh before retrying; keep the original request ID.':'Network unavailable. Refresh before retrying; keep the original request ID.');}
 if(!response.ok){
  const status=response.status;
  throw Object.assign(Error(status===401?'Sign in again.':status===409?'Conflict. Refresh before trying again.':status===429?'Too many requests. Try refreshing later.':status>=500?'Service unavailable. Refresh before retrying; keep the original request ID.':'Request failed ('+status+').'),{status});
 }
 try{return await response.json();}catch{throw Error('Invalid server response. Refresh before retrying; keep the original request ID.');}
}
