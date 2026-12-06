import { open } from 'node:fs/promises';

export type EgressSummary = { allow:number; rewrite:number; block:number; sampleSize:number; truncated:boolean };
/** A bounded, device-local aggregate only. Never return raw records, destinations or hashes. */
export async function readSemanticEgressSummary(filePath:string):Promise<EgressSummary> {
  const result:EgressSummary={allow:0,rewrite:0,block:0,sampleSize:0,truncated:false};
  let handle;
  try { handle=await open(filePath,'r'); }
  catch(error){if((error as NodeJS.ErrnoException).code==='ENOENT')return result;throw error;}
  try {
    const stat=await handle.stat();
    if(!stat.isFile())throw new Error('AUDIT_NOT_FILE');
    const size=Math.min(stat.size,64*1024);
    const buffer=Buffer.alloc(size);
    const {bytesRead}=await handle.read(buffer,0,size,stat.size-size);
    const lines=buffer.subarray(0,bytesRead).toString('utf8').split('\n');
    if(stat.size>size)lines.shift();
    // Ignore incomplete writes and cap the recent sample.
    lines.pop();
    result.truncated=stat.size>size||lines.length>100;
    for(const line of lines.slice(-100)){
      try{
        const data=JSON.parse(line);
        if(!data||!['low','gray','high'].includes(data.classification))continue;
        if(data.decision==='allow'||data.decision==='rewrite'||data.decision==='block'){
          result[data.decision as 'allow'|'rewrite'|'block']++;
          result.sampleSize++;
        }
      }catch{ /* malformed records are never exposed */ }
    }
    return result;
  }finally{await handle.close();}
}
