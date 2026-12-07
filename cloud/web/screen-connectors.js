import {createScreenContext} from './platform.js';
import {viState,viCancellation,canRequestCloudCancel,requestCloudCancel} from './chat-workspace.js';
export function createScreen(){
 const ctx=createScreenContext("connectors",["connector-status","github-list","oauth-list"]),{$,node,link,api,guarded,message}=ctx;
async function oauthConnectors(){
 const data=await api('/v1/oauth-mcp'),list=$('oauth-list');list.replaceChildren();
 for(const p of data.items){
  const card=node('article',undefined,'entry');card.append(node('strong',p.id),node('p',p.connected?'Đã kết nối':'Chưa kết nối'),node('p','Phạm vi quyền: '+p.scopes.join(', ')));
  const start=node('button','Cấp quyền'),out=node('div');
  start.onclick=guarded(async()=>{if(!confirm('Cấp quyền cho '+p.id+' với phạm vi quyền hiển thị?'))return;const result=await api('/v1/oauth-mcp/'+p.id+'/start','POST',{confirm:true});out.replaceChildren(link('Tiếp tục cấp quyền OAuth',result.url));});
  card.append(start,out);
  if(p.connected){
   const disconnect=node('button','Ngắt kết nối'),tools=node('button','Tải công cụ đã duyệt'),result=node('div');
   disconnect.onclick=guarded(async()=>{if(confirm('Thu hồi quyền OAuth Cloud này?')){await api('/v1/oauth-mcp/'+p.id,'DELETE');await oauthConnectors();}});
   tools.onclick=guarded(async()=>{const d=await api('/v1/oauth-mcp/'+p.id+'/tools');result.replaceChildren();for(const t of d.tools){
    const item=node('article',undefined,'entry'),args=node('textarea');args.value='{}';args.maxLength=10000;item.append(node('strong',t.name),node('p',t.description),node('pre',JSON.stringify(t.inputSchema,null,2)),args);
    const invoke=node('button','Gọi công cụ'),output=node('pre');invoke.onclick=guarded(async()=>{const parameters=JSON.parse(args.value);if(!confirm('Gửi các tham số này đến '+p.id+' / '+t.name+'? Công cụ có thể tác động bên ngoài.'))return;const d=await api('/v1/oauth-mcp/'+p.id+'/call','POST',{name:t.name,arguments:parameters,confirm:true});output.textContent=JSON.stringify(d,null,2);});item.append(invoke,output);result.append(item);
   }});card.append(disconnect,tools,result);
  }
  list.append(card);
 }
 if(!data.items.length)list.append(node('p','Chưa cấu hình nhà cung cấp OAuth/MCP.'));
}
async function connectors(){
  const data=await api('/v1/connectors'),g=data.items.find(e=>e.provider==='github');
  message('connector-status',g?.available?(g.connected?'Đã kết nối với '+g.login:'Chưa kết nối'):'Kết nối GitHub đã tắt');
  $('github-form').hidden=!g?.available;
  $('github-repos').disabled=!g?.available||!g?.connected;
  $('github-disconnect').disabled=!g?.connected;
  if(!g?.connected)$('github-list').replaceChildren();
}
async function githubRepos(){
  const data=await api('/v1/connectors/github/repos'),list=$('github-list');list.replaceChildren();
  for(const item of data.items){const card=node('article',undefined,'entry');card.append(link(item.name,item.url),node('p',(item.private?'Riêng tư':'Công khai')+' · '+(item.language||'Chưa rõ')));list.append(card);}
}
 return {init(){
    $('oauth-refresh').onclick=guarded(oauthConnectors);
  $('load-connectors').onclick=guarded(connectors);
  $('github-repos').onclick=guarded(githubRepos);
  $('github-disconnect').onclick=guarded(async()=>{if(!confirm('Xóa mã truy cập GitHub đã lưu?'))return;await api('/v1/connectors/github','DELETE');await connectors();});
  $('github-form').onsubmit=guarded(async()=>{
    if(!confirm('Lưu mã GitHub dưới dạng mã hóa trên Tomny Cloud để đọc thông tin tài khoản/kho mã?'))return;
    const credential=$('github-token').value;$('github-token').value='';
    await api('/v1/connectors/github','POST',{token:credential,confirm:true});await connectors();
  });
 },setSession(value,options){ctx.setSession(value,options);$('github-form').hidden=false;$('github-repos').disabled=true;$('github-disconnect').disabled=true;}};
}
