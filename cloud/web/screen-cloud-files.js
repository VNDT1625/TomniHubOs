import {createScreenContext} from './platform.js';
import {viState,viCancellation,canRequestCloudCancel,requestCloudCancel} from './chat-workspace.js';
export function createScreen(){
 const ctx=createScreenContext("cloud-files",["cloud-file-list","object-list","object-progress"]),{$,node,link,api,guarded,message}=ctx;
async function cloudFiles(){
  const data=await api('/v1/workspace/files'),list=$('cloud-file-list');list.replaceChildren();
  for(const e of data.items){
    const card=node('article',undefined,'entry');card.append(node('strong',e.name),node('p',e.size+' byte'));
    const download=node('button','Tải xuống'),del=node('button','Xóa');
    download.onclick=guarded(async()=>{
      const current=ctx.epoch;const response=await fetch('/v1/workspace/files/'+encodeURIComponent(e.id),{headers:{authorization:'Bearer '+ctx.token},redirect:'error',cache:'no-store',credentials:'omit'});
      if(!response.ok)throw Error('Chưa tải được');
      const bytes=await response.arrayBuffer();
      const hash=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),v=>v.toString(16).padStart(2,'0')).join('');
      if(current!==ctx.epoch||hash!==e.sha256)throw Error('Xác minh tệp thất bại');
      const url=URL.createObjectURL(new Blob([bytes],{type:'application/octet-stream'}));const a=node('a');a.href=url;a.download=e.name;a.click();setTimeout(()=>URL.revokeObjectURL(url),30000);
    });
    del.onclick=guarded(async()=>{if(confirm('Xóa tệp Cloud này?')){await api('/v1/workspace/files/'+e.id,'DELETE');await cloudFiles();}});
    card.append(download,del);list.append(card);
  }
}
async function objects(){
  const data=await api('/v1/workspace/objects'),list=$('object-list');list.replaceChildren();
  message('object-quota',Math.round(data.limitBytes/1048576)+' MiB/tệp · '+Math.round(data.accountLimitBytes)+' MiB/tài khoản');
  for(const e of data.items){
    const card=node('article',undefined,'entry');card.append(node('strong',e.name),node('p',viState(e.state)+' · '+e.size+' byte'));
    if(e.state==='ready'){
      const b=node('button','Tải xuống');b.onclick=guarded(async()=>{
        const current=ctx.epoch,response=await fetch('/v1/workspace/objects/'+encodeURIComponent(e.id),{headers:{authorization:'Bearer '+ctx.token},redirect:'error',cache:'no-store',credentials:'omit'});
        if(!response.ok)throw Error('Chưa tải được');const bytes=await response.arrayBuffer();
        if(current!==ctx.epoch||bytes.byteLength!==e.size||await hashBytes(bytes)!==e.sha256)throw Error('Xác minh tệp thất bại');
        const url=URL.createObjectURL(new Blob([bytes],{type:'application/octet-stream'}));const a=node('a');a.href=url;a.download=e.name;a.click();setTimeout(()=>URL.revokeObjectURL(url),30000);
      });card.append(b);
    }
    const del=node('button',e.state==='pending'?'Hủy tải lên chưa hoàn tất':'Xóa');del.onclick=guarded(async()=>{if(confirm('Xóa đối tượng này khỏi Cloud?')){await api('/v1/workspace/objects/'+e.id,'DELETE');await objects();}});card.append(del);list.append(card);
  }
}
async function hashBytes(bytes){return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),v=>v.toString(16).padStart(2,'0')).join('');}
 return {init(){
    $('load-cloud-files').onclick=guarded(cloudFiles);
    $('load-objects').onclick=guarded(objects);
  $('object-form').onsubmit=guarded(async()=>{
    const file=$('object-file').files[0];if(!file||!file.size||file.size>16777216)throw Error('Chọn tệp tối đa 16 MiB.');
    if(!confirm('Tải tệp này lên kho đối tượng Cloud riêng tư?'))return;
    const current=ctx.epoch,bytes=await file.arrayBuffer(),sha256=await hashBytes(bytes);
    if(current!==ctx.epoch)throw Error('Phiên đăng nhập đã thay đổi');
    message('object-progress','Đang giữ chỗ lưu trữ...');
    const entry=await api('/v1/workspace/objects','POST',{requestId:crypto.randomUUID(),name:file.name,size:file.size,sha256});
    message('object-progress','Đang tải lên và xác minh...');
    const response=await fetch('/v1/workspace/objects/'+encodeURIComponent(entry.id),{method:'PUT',headers:{authorization:'Bearer '+ctx.token,'content-type':'application/octet-stream'},body:bytes,redirect:'error',cache:'no-store',credentials:'omit'});
    if(current!==ctx.epoch)throw Error('Phiên đăng nhập đã thay đổi');
    if(!response.ok){message('object-progress','Chưa tải lên xong. Hủy mục giữ chỗ chưa hoàn tất trong danh sách lưu trữ.');throw Error('Tải lên thất bại');}
    message('object-progress','Đã xác minh tệp tải lên');$('object-file').value='';await objects();
  });
  $('cloud-file-form').onsubmit=guarded(async()=>{
    const file=$('cloud-file').files[0];if(!file||file.size>1048576||!file.size)throw Error('Chọn tệp tối đa 1 MiB.');
    if(!confirm('Tải tệp lên kho Cloud riêng tư?'))return;
    const current=ctx.epoch,bytes=new Uint8Array(await file.arrayBuffer());let binary='';for(let i=0;i<bytes.length;i+=8192)binary+=String.fromCharCode(...bytes.subarray(i,i+8192));
    if(current!==ctx.epoch)throw Error('Phiên đăng nhập đã thay đổi');
    await api('/v1/workspace/files','POST',{name:file.name,mime:file.type||'application/octet-stream',base64:btoa(binary)});
    $('cloud-file').value='';await cloudFiles();
  });
 },setSession(value,options){ctx.setSession(value,options);}};
}
