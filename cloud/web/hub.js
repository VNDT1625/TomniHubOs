import {requestChatJson,safeHttpsOrigin,createScreenRegistry,viState,viError} from './chat-workspace.js';
import {initChat,setChatSession} from './chat-app.js';
const $=id=>document.getElementById(id);
let session='',busy=false,sessionEpoch=0;
const platform=createScreenRegistry({
 'store':()=>import('./screen-store.js'),
 'distribution':()=>import('./screen-distribution.js'),
 'workspace':()=>import('./screen-workspace.js'),
 'execution':()=>import('./screen-execution.js'),
 'intelligence':()=>import('./screen-intelligence.js'),
 'cloud-files':()=>import('./screen-cloud-files.js'),
 'connectors':()=>import('./screen-connectors.js'),
 'notifications':()=>import('./screen-notifications.js'),
 'schedules':()=>import('./screen-schedules.js'),
 'administration':()=>import('./screen-administration.js'),
 'commerce':()=>import('./screen-commerce.js'),
 'developer':()=>import('./screen-developer.js'),
 'service-status':()=>import('./screen-service-status.js')
});
const sectionOf=el=>el?.closest('section')?.id;
function loadPlatform(section){return platform.ensure(section).catch(()=>{status('Không tải được màn hình. Vui lòng thử lại.');return null;});}
function deferInteraction(e){
 const section=sectionOf(e.target);if(!platform.has(section)||platform.ready(section))return;
 const control=e.type==='click'?e.target.closest('button'):e.target;
 if(!control)return;
 if(e.type==='click'&&control.type==='submit'&&control.form)return; // native submit is captured separately
 e.preventDefault();e.stopImmediatePropagation();
 const epoch=sessionEpoch;
 void loadPlatform(section).then(m=>{
  if(!m||epoch!==sessionEpoch||!control.isConnected)return;
  if(e.type==='click')control.click();
  else if(e.type==='submit')control.requestSubmit(e.submitter??undefined);
  else control.dispatchEvent(new Event(e.type,{bubbles:true}));
 });
}
for(const type of ['click','submit','change'])document.addEventListener(type,deferInteraction,true);
document.addEventListener('focusin',e=>{const section=sectionOf(e.target);if(platform.has(section)&&!platform.ready(section))void loadPlatform(section);});
function loadSection(){const section=location.hash.slice(1);if(platform.has(section))void loadPlatform(section);}
window.addEventListener('hashchange',loadSection);

const status=value=>{$('status').textContent=value;};
async function json(url,options={}){
  return requestChatJson(fetch,url,{...options,redirect:'error'});
}
const access=()=>({Authorization:'Bearer '+session});
async function refresh(){
  const result=await json('/v1/agent-connect/devices',{headers:access()});
  const list=$('devices');list.replaceChildren();
  if(!result.devices.length){list.textContent='Chưa có thiết bị đăng ký.';return;}
  for(const device of result.devices){
    const item=document.createElement('div');item.className='device';
    const title=document.createElement('div');title.textContent=device.name+' · '+viState(device.platform);
    const state=document.createElement('span');state.textContent=viState(device.status);
    const revoke=document.createElement('button');revoke.textContent='Thu hồi';
    revoke.onclick=()=>{if(confirm('Thu hồi quyền thiết bị này?')) void run(async()=>{await json('/v1/agent-connect/devices/'+encodeURIComponent(device.id),{method:'DELETE',headers:access()});await refresh();});};
    item.append(title,state,revoke);list.append(item);
  }
}
async function run(fn){
  if(busy)return;busy=true;status('');
  try{await fn();}catch(e){status(viError(e));}finally{busy=false;}
}
$('login-form').addEventListener('submit',e=>{
  e.preventDefault();void run(async()=>{
    const cfg=await json('/v1/client-config');
    let result;try{result=await json(safeHttpsOrigin(cfg.supabase)+'/auth/v1/token?grant_type=password',{method:'POST',headers:{'content-type':'application/json',apikey:cfg.anonKey},body:JSON.stringify({email:$('email').value,password:$('password').value})});}finally{$('password').value='';}
    if(typeof result?.access_token!=='string'||!result.access_token)throw Error('Phản hồi đăng nhập không hợp lệ');session=result.access_token;
    try{await refresh();}catch(e){session='';throw e;}
        $('login').hidden=true;$('dashboard').hidden=false;sessionEpoch++;$('private-services').hidden=false;platform.setSession(session);setChatSession(session);loadSection();$('logout').focus();const epoch=sessionEpoch;void json('/v1/account/capabilities',{headers:access()}).then(c=>{if(epoch===sessionEpoch)$('administration').hidden=!c.admin;}).catch(()=>{});
  });
});
$('refresh').onclick=()=>void run(refresh);
$('logout').onclick=()=>{if(busy)return;sessionEpoch++;session='';platform.setSession('');setChatSession('');$('private-services').hidden=true;$('administration').hidden=true;for(const form of $('private-services').querySelectorAll('form'))form.reset();$('devices').replaceChildren();$('login').hidden=false;$('dashboard').hidden=true;$('password').value='';$('email').focus();status('Đã đăng xuất trên thiết bị này.');};
initChat();loadSection();if(['/distribution','/store','/developer'].includes(location.pathname)){const section=location.pathname.slice(1);void loadPlatform(section).then(m=>{if(m&&section==='distribution')$('load-releases').click();});}
void (async()=>{
  const data=await json('/v1/services');
  for(const [label,value] of [['Cửa hàng và nhà phát triển',data.store],['Trung tâm phát hành',data.distribution]]){
    const el=document.createElement(value?'a':'span');el.textContent=value?label:label+' — chưa cấu hình';
    if(value){try{const u=new URL(value);if(u.protocol==='https:'&&!u.username&&!u.password){el.href=u.href;el.rel='noopener noreferrer';}else el.textContent=label+' — liên kết không hợp lệ';}catch{el.textContent=label+' — liên kết không hợp lệ';}}
    $('services').append(el);
  }
})().catch(()=>status('Chưa tải được danh sách dịch vụ.'));
