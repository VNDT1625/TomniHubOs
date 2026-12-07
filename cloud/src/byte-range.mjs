// Single byte range on immutable, fully verified bytes. No unverified slices.
export function byteRange(value,size){
 if(value===undefined)return null;
 if(typeof value!=='string'||value.length>100||!Number.isSafeInteger(size)||size<1)return false;
 const m=/^bytes=(\d{0,16})-(\d{0,16})$/i.exec(value.trim());
 if(!m||(!m[1]&&!m[2]))return false;
 const x=m[1]?Number(m[1]):null,y=m[2]?Number(m[2]):null;
 if((x!==null&&!Number.isSafeInteger(x))||(y!==null&&!Number.isSafeInteger(y)))return false;
 if(x===null){if(y===0)return false;return {start:Math.max(0,size-y),end:size-1};}
 if(x>=size||(y!==null&&y<x))return false;
 return {start:x,end:y===null?size-1:Math.min(y,size-1)};
}
export function sendVerifiedDownload(req,res,bytes,sha256,filename){
 const etag='"'+sha256+'"',size=bytes.length;
 const headers={'content-type':'application/octet-stream','content-disposition':'attachment; filename="'+filename+'"','cache-control':'no-store','x-content-type-options':'nosniff','accept-ranges':'bytes',etag};
 const range=req.headers?.range,ifRange=req.headers?.['if-range'];
 const selected=ifRange!==undefined&&ifRange!==etag?null:byteRange(range,size);
 if(selected===false){res.writeHead(416,{...headers,'content-range':'bytes */'+size,'content-length':0});res.end();return;}
 if(selected){const {start,end}=selected;res.writeHead(206,{...headers,'content-range':'bytes '+start+'-'+end+'/'+size,'content-length':end-start+1});res.end(bytes.subarray(start,end+1));return;}
 res.writeHead(200,{...headers,'content-length':size});res.end(bytes);
}
