// Shared screen infrastructure; feature handlers live in independently loaded modules.
import {requestChatJson,validApiPath,viError,viEmpty,screenLists} from './chat-workspace.js';
const $=id=>document.getElementById(id);
function node(tag,text,cls){const n=document.createElement(tag);if(text!==undefined)n.textContent=text;if(cls)n.className=cls;return n;}
function link(label,value){try{const u=new URL(value);if(u.protocol!=='https:'||u.username||u.password)return node('span','Liên kết không hợp lệ');const a=node('a',label);a.href=u.href;a.rel='noopener noreferrer';a.target='_blank';return a;}catch{return node('span','Không khả dụng');}}
const message=(id,value)=>{$(id).textContent=value;};
export function createScreenContext(sectionId,outputs){
 let token='',epoch=0,busy=false;
 const section=$(sectionId);
 const listIds=new Set(Object.values(screenLists).flat());
 function initial(){for(const id of outputs){const el=$(id);if(listIds.has(id)&&!el.children.length)el.append(node('p','Chưa tải. Bấm nút làm mới hoặc tải dữ liệu.'));}}
 async function api(path,method='GET',payload,auth=true){
  if(!validApiPath(path))throw Error('Đường dẫn dịch vụ không hợp lệ.');
  const headers={};if(auth){if(!token)throw Error('Đăng nhập để sử dụng dịch vụ.');headers.authorization='Bearer '+token;}
  const options={method,headers,redirect:'error'};if(payload!==undefined){headers['content-type']='application/json';options.body=JSON.stringify(payload);}
  const current=epoch,result=await requestChatJson(fetch,path,options);
  if(current!==epoch)throw Error('Phiên đăng nhập đã thay đổi');
  return result;
 }
 function sectionMessage(value){let el=section.querySelector('[data-screen-status]');if(!el){el=node('p');el.dataset.screenStatus='';el.setAttribute('role','status');section.append(el);}el.textContent=value;}
 const guarded=fn=>async e=>{
  e?.preventDefault();if(busy)return;const current=epoch;busy=true;message('platform-status','');sectionMessage('Đang tải…');
  try{await fn();if(current===epoch){for(const id of screenLists[fn.name]??[]){const list=$(id);if(!list.children.length)list.append(node('p',viEmpty(id)));}sectionMessage('');}}
  catch(err){if(current===epoch){const msg=viError(err);message('platform-status',msg);sectionMessage(msg);}}
  finally{if(current===epoch)busy=false;}
 };
 function setSession(value,{preserveDrafts=false}={}){
  token=value;epoch++;busy=false;for(const id of outputs)$(id).replaceChildren();
  if(!preserveDrafts){for(const form of section.querySelectorAll('form'))form.reset();for(const input of section.querySelectorAll('input:not([type=hidden]),textarea')){if(input.type!=='number'&&input.type!=='checkbox'&&input.type!=='radio')input.value='';}}
  sectionMessage('');initial();
 }
 return {$,node,link,api,guarded,message,setSession,get token(){return token;},get epoch(){return epoch;}};
}
