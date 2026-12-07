import {createScreenContext} from './platform.js';
import {viState,viCancellation,canRequestCloudCancel,requestCloudCancel} from './chat-workspace.js';
export function createScreen(){
 const ctx=createScreenContext("store",["catalog"]),{$,node,link,api,guarded,message}=ctx;
let catalog=[];const checkoutIds=new Map();
function renderCatalog(){
  const filter=$('store-search').value.toLowerCase(),list=$('catalog');list.replaceChildren();
  for(const item of catalog.filter(x=>String(x.package_id).toLowerCase().includes(filter))){
    const card=node('article',undefined,'entry');
    card.append(node('strong',String(item.package_id)),node('p','Phiên bản '+item.version),node('small','Danh mục đã phát hành · phiên bản dữ liệu '+item.revision));
            if(item.offer_json?.price){
      const p=item.offer_json.price;let price=String(p.amountMinor)+' đơn vị nhỏ nhất · '+String(p.currency);
      try{const fmt=new Intl.NumberFormat(undefined,{style:'currency',currency:p.currency});price=fmt.format(p.amountMinor/10**fmt.resolvedOptions().maximumFractionDigits);}catch{}
      card.append(node('p',price));
      if(Number.isSafeInteger(p.amountMinor)&&p.amountMinor>0){
        const b=node('button','Yêu cầu thanh toán'),result=node('div');
        b.onclick=guarded(async()=>{if(!confirm('Tạo thanh toán cho '+item.package_id+' · '+price+'?'))return;
          const key=item.package_id+'@'+item.version;
          if(!checkoutIds.has(key))checkoutIds.set(key,crypto.randomUUID());
          b.disabled=true;try{
            const data=await api('/v1/store/checkout','POST',{packageId:item.package_id,version:item.version,amountMinor:p.amountMinor,currency:p.currency,idempotencyKey:checkoutIds.get(key),confirm:true});
            result.replaceChildren(data.url?link('Tiếp tục thanh toán an toàn',data.url):node('p','Thanh toán đang chờ hoặc chưa khả dụng. Chưa được cấp quyền sử dụng.'));
          }finally{b.disabled=false;}
        });card.append(b,result);
      }
    }
    if(/^sha256-[a-f0-9]{64}$/.test(item.artifact_digest)){
      const b=node('button','Tải gói đã sở hữu');b.onclick=guarded(async()=>{
        const current=ctx.epoch;
        const response=await fetch('/v1/store/download',{method:'POST',headers:{authorization:'Bearer '+ctx.token,'content-type':'application/json'},body:JSON.stringify({digest:item.artifact_digest}),redirect:'error',cache:'no-store',credentials:'omit'});
        if(!response.ok)throw Error('Chưa tải được. Kiểm tra quyền sở hữu gói.');
        const data=await response.arrayBuffer();
        const hash=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',data)),x=>x.toString(16).padStart(2,'0')).join('');
        if(current!==ctx.epoch)throw Error('Phiên đăng nhập đã thay đổi');
        if('sha256-'+hash!==item.artifact_digest)throw Error('Xác minh tệp thất bại');
        const url=URL.createObjectURL(new Blob([data],{type:'application/octet-stream'}));
        const a=node('a','Tải gói đã xác minh');a.href=url;a.download=String(item.package_id).replace(/[^a-zA-Z0-9._-]/g,'_')+'-'+String(item.version).replace(/[^a-zA-Z0-9._-]/g,'_')+'.bin';a.click();setTimeout(()=>URL.revokeObjectURL(url),30000);
      });card.append(b);
    }
    list.append(card);
  }
  if(!list.children.length)list.append(node('p','Không có gói phù hợp.'));
}
async function catalogRefresh(){const data=await api('/v1/store/catalog');catalog=Array.isArray(data.items)?data.items:[];renderCatalog();}
 return {init(){
  $('load-store').onclick=guarded(catalogRefresh);$('store-search').oninput=renderCatalog;
 document.addEventListener('tomny-store-invalidated',()=>{catalog=[];renderCatalog();});
 },setSession(value,options){ctx.setSession(value,options);checkoutIds.clear();catalog=[];}};
}
