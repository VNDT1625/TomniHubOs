// Cloud serves immutable verified objects with a SHA-256 ETag.
export const RANGE_CHUNK=512*1024;
export type RangePort={
  read:()=>Promise<Uint8Array|null>;
  write:(bytes:Uint8Array)=>Promise<void>;
  clear:()=>Promise<void>;
  get:(start:number,end:number,etag:string)=>Promise<{status:number;etag?:string;range?:string;bytes:Uint8Array}>;
  hash:(bytes:Uint8Array)=>Promise<string>;
};
export async function resumeVerifiedDownload(size:number,sha:string,port:RangePort,onProgress?:(bytes:number)=>void){
  const etag='"'+sha+'"';
  let bytes=await port.read()??new Uint8Array(0);
  if(bytes.length>size){await port.clear();bytes=new Uint8Array(0);}
  onProgress?.(bytes.length);
  while(bytes.length<size){
    const start=bytes.length,end=Math.min(size-1,start+RANGE_CHUNK-1);
    const r=await port.get(start,end,etag);
    if(r.status===200){
      // Older endpoint or If-Range mismatch: never append a full response.
      if(r.bytes.length!==size||(r.etag!==undefined&&r.etag!==etag)||await port.hash(r.bytes)!==sha){await port.clear();throw Error('File checksum mismatch');}
      bytes=r.bytes;
    }else if(r.status===206){
      if(r.etag!==etag||r.range!=='bytes '+start+'-'+end+'/'+size||r.bytes.length!==end-start+1)throw Error('Invalid partial download response');
      const next=new Uint8Array(end+1);next.set(bytes);next.set(r.bytes,start);bytes=next;
    }else throw Error('Unexpected download response');
    // Save only validated complete chunks; a failed write stops further network reads.
    await port.write(bytes);onProgress?.(bytes.length);
  }
  if(await port.hash(bytes)!==sha){await port.clear();throw Error('File checksum mismatch; restart download');}
  return bytes;
}
