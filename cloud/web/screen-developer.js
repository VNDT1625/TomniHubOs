import {createScreenContext} from './platform.js';
import {viState,viCancellation,canRequestCloudCancel,requestCloudCancel} from './chat-workspace.js';
export function createScreen(){
 const ctx=createScreenContext("developer",["developer-result","review-list","publish-result"]),{$,node,link,api,guarded,message}=ctx;
async function reviews(){
  const data=await api('/v1/store/reviews');const list=$('review-list');list.replaceChildren();
  for(const e of data.items||[]){
    const card=node('article',undefined,'entry');card.append(node('strong',e.package_id+' · '+e.version),node('p','Tệp: '+e.artifact_digest),node('p','Manifest: '+e.manifest_digest));
    const reason=node('textarea');reason.placeholder='Bằng chứng xét duyệt / lý do từ chối';reason.maxLength=1000;card.append(reason);
    for(const decision of ['approve','reject']){
      const b=node('button',viState(decision));
      b.onclick=guarded(async()=>{if(!reason.value.trim())throw Error('Nhập bằng chứng xét duyệt hoặc lý do từ chối.');if(!confirm(decision==='approve'?'Xác nhận đã kiểm tra độc lập đúng tệp này và xác minh an toàn. Duyệt mã kiểm tra này?':'Từ chối đề xuất này?'))return;
        await api('/v1/store/reviews/'+encodeURIComponent(e.submission_id)+'/'+decision,'POST',{artifactDigest:e.artifact_digest,reason:reason.value.trim()});await reviews();
      });card.append(b);
    }list.append(card);
  }
}
async function hashBytes(bytes){return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),v=>v.toString(16).padStart(2,'0')).join('');}
 return {init(){
  $('load-reviews').onclick=guarded(reviews);
  $('publisher-enroll').onclick=guarded(async()=>{if(!confirm('Đăng ký tài khoản này làm nhà phát hành Cửa hàng?'))return;const data=await api('/v1/store/publishers/enroll','POST',{});message('developer-result',JSON.stringify(data,null,2));});
    $('stage-form').onsubmit=guarded(async()=>{
    const file=$('stage-file').files[0];
    if(!file||!file.size||file.size>16777216)throw Error('Chọn tệp nén tối đa 16 MiB.');
    if(!confirm('Tải gói lên khu vực chờ của Cửa hàng? Gói không tự phát hành.'))return;
    const current=ctx.epoch,bytes=new Uint8Array(await file.arrayBuffer());
    if(bytes[0]!==80||bytes[1]!==75||bytes[2]!==3||bytes[3]!==4)throw Error('Cần tệp nén ZIP.');
    const digest='sha256-'+await hashBytes(bytes);let binary='';
    for(let i=0;i<bytes.length;i+=8192)binary+=String.fromCharCode(...bytes.subarray(i,i+8192));
    if(current!==ctx.epoch)throw Error('Phiên đăng nhập đã thay đổi');
    const input={packageId:$('stage-package').value,version:$('stage-version').value,manifestDigest:$('stage-manifest').value,bytesBase64:btoa(binary)};
    const data=await api('/v1/store/publisher-artifacts/stage','POST',input);
    if(data.digest!==digest)throw Error('Mã kiểm tra tệp không khớp với Cửa hàng');
    $('package-id').value=input.packageId;$('package-version').value=input.version;$('manifest-digest').value=input.manifestDigest;$('artifact-digest').value=data.digest;
    $('stage-file').value='';message('developer-result','Đã tải lên và xác minh. Gửi xét duyệt riêng.');
  });
    $('publish-form').onsubmit=guarded(async()=>{
    const amount=Number($('publish-amount').value);
    if(!Number.isSafeInteger(amount)||amount<0)throw Error('Giá không hợp lệ');
    const offer=amount===0?null:{price:{amountMinor:amount,currency:$('publish-currency').value.toUpperCase()},productId:$('publish-product').value};
    const packageId=$('publish-package').value,version=$('publish-version').value,artifactDigest=$('publish-digest').value;
    if(!confirm('Phát hành '+packageId+' '+version+' lên Cửa hàng công khai? '+(offer?'Gói trả phí: '+amount+' đơn vị nhỏ nhất '+offer.price.currency:'Gói miễn phí')+' · '+artifactDigest))return;
    const data=await api('/v1/store/catalog/publications','POST',{packageId,version,artifactDigest,offer,confirm:true});
    message('publish-result',JSON.stringify(data,null,2));document.dispatchEvent(new Event('tomny-store-invalidated'));
  });
  $('submission-form').onsubmit=guarded(async()=>{if(!confirm('Gửi tệp đã tải lên để xét duyệt?'))return;const data=await api('/v1/store/submissions','POST',{publisherId:$('publisher-id').value,packageId:$('package-id').value,version:$('package-version').value,artifactDigest:$('artifact-digest').value,manifestDigest:$('manifest-digest').value,idempotencyKey:crypto.randomUUID()});message('developer-result',JSON.stringify(data,null,2));});
 },setSession(value,options){ctx.setSession(value,options);$('publish-amount').value='0';}};
}
