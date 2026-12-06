import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe,expect,it } from 'vitest';
import { readSemanticEgressSummary } from '@process/services/security/readSemanticEgressSummary';
describe('redacted egress summary',()=>{
  it('counts only valid complete recent records and exposes no payload, origin or hashes',async()=>{
    const root=await mkdtemp(path.join(tmpdir(),'tomny-audit-summary-'));
    try{
      const file=path.join(root,'audit.jsonl');
      await writeFile(file,Array.from({length:101},()=>JSON.stringify({classification:'low',decision:'allow',origin:'private-origin',contentHash:'private-hash'})).join('\n')+'\n'+JSON.stringify({classification:'high',decision:'block',rawPayload:'private'})+'\ninvalid\n'+JSON.stringify({classification:'gray',decision:'rewrite'}));
      const result=await readSemanticEgressSummary(file);
      expect(result).toEqual({allow:98,rewrite:0,block:1,sampleSize:99,truncated:true});
      expect(JSON.stringify(result)).not.toContain('private');
    }finally{await rm(root,{recursive:true,force:true});}
  });
  it('handles missing logs without creating files and refuses directories',async()=>{
    const root=await mkdtemp(path.join(tmpdir(),'tomny-audit-summary-'));
    try{
      expect(await readSemanticEgressSummary(path.join(root,'missing'))).toEqual({allow:0,rewrite:0,block:0,sampleSize:0,truncated:false});
      await expect(readSemanticEgressSummary(root)).rejects.toThrow();
    }finally{await rm(root,{recursive:true,force:true});}
  });
});
