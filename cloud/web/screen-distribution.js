import {createScreenContext} from './platform.js';
import {viState,viCancellation,canRequestCloudCancel,requestCloudCancel} from './chat-workspace.js';
export function createScreen(){
 const ctx=createScreenContext("distribution",["releases","release-revision"]),{$,node,link,api,guarded,message}=ctx;
async function releases(){
  const query=new URLSearchParams();
  for(const [id,key] of [['release-kind','kind'],['release-platform','platform'],['release-channel','channel']])if($(id).value)query.set(key,$(id).value);
  const data=await api('/v1/distribution/releases?'+query,'GET',undefined,false);
  const list=$('releases');list.replaceChildren();message('release-revision','Phiên bản danh mục đã xác minh '+data.revision);
  for(const e of data.items){
    const item=node('article',undefined,'entry');
    item.append(node('strong',e.name+' '+e.version),node('p',[e.platform,e.arch,e.channel].join(' · ')),node('p',e.notes||''),link(e.kind==='mobile'?'Mở cửa hàng ứng dụng chính thức':'Tải xuống',e.url));
    if(e.sha256){const details=node('details');details.append(node('summary','Xác minh tệp'),node('p','SHA-256: '+e.sha256),node('p','Số byte: '+e.bytes));item.append(details);}
    list.append(item);
  }
  if(!list.children.length)list.append(node('p','Không có bản phát hành phù hợp bộ lọc.'));
}
 return {init(){
  $('load-releases').onclick=guarded(releases);
 },setSession(value,options){ctx.setSession(value,options);}};
}
