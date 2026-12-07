import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mkdtemp, readdir, rm, writeFile, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {downloadGguf, importGguf, lookupHuggingFace, publishToOllama} from '@/process/system/localModelLibraryService';
import {huggingFaceModelUrl} from '@/common/config/localModelLibrary';

const payload = Buffer.concat([Buffer.from('GGUF'), Buffer.alloc(32)]);
const sha256 = createHash('sha256').update(payload).digest('hex');
const request = {repo:'example/model', revision:'a'.repeat(40), filename:'model.gguf', bytes:payload.length, sha256};
let root:string;
beforeEach(async()=> {root=await mkdtemp(path.join(tmpdir(),'tomny-local-model-'));});
afterEach(async()=> {await rm(root,{recursive:true,force:true});});
const signal = ()=>new AbortController().signal;
describe('local model library',()=>{
  it('imports a GGUF reference without copying the file',async()=>{
    const file=path.join(root,'model.gguf');await writeFile(file,payload);
    expect(await importGguf(file)).toMatchObject({name:'model',bytes:payload.length,source:'file'});
    expect(await readdir(root)).toEqual(['model.gguf']);
    await writeFile(file,Buffer.alloc(36));
    await expect(importGguf(file)).rejects.toThrow('INVALID_GGUF');
  });
  it('pins HF revision and rejects traversal, mutable revisions and non-GGUF files',()=>{
    expect(huggingFaceModelUrl(request).href).toContain('/resolve/'+request.revision+'/model.gguf');
    for (const invalid of [{filename:'../model.gguf'},{repo:'example/..'},{revision:'main'},{filename:'model.py'},{sha256:'bad'},{bytes:0}]) {
      expect(()=>huggingFaceModelUrl({...request,...invalid})).toThrow();
    }
  });
    it('looks up public GGUF metadata with pinned revision, exact size and license',async()=>{
    const fetcher=vi.fn(async()=>Response.json({sha:request.revision,private:false,gated:false,cardData:{license:'apache-2.0'},siblings:[
      {rfilename:'model.gguf',lfs:{sha256,size:payload.length}},
      {rfilename:'model-00001-of-00002.gguf',lfs:{sha256,size:payload.length}},
      {rfilename:'run.py',lfs:{sha256,size:payload.length}},
      {rfilename:'unverified.gguf',size:payload.length},
    ]}));
    expect(await lookupHuggingFace(request.repo,signal(),fetcher as unknown as typeof fetch)).toEqual({repo:request.repo,license:'apache-2.0',files:[request]});
    expect(fetcher).toHaveBeenCalledWith('https://huggingface.co/api/models/example/model?blobs=true',expect.objectContaining({redirect:'error'}));
  });
  it('downloads and verifies exact bytes before publishing the file',async()=>{
    const fetcher=vi.fn(async()=>new Response(new Uint8Array(payload))) as unknown as typeof fetch;
    const model=await downloadGguf(root,request,signal(),fetcher);
    expect(model).toMatchObject({name:'model',source:'huggingface',sha256,bytes:payload.length});
    expect(await readFile(model.file)).toEqual(payload);
    expect(await readdir(root)).toEqual([path.basename(model.file)]);
  });
  it('rejects wrong hash and removes partial downloads',async()=>{
    const fetcher=vi.fn(async()=>new Response(new Uint8Array(payload))) as unknown as typeof fetch;
    await expect(downloadGguf(root,{...request,sha256:'0'.repeat(64)},signal(),fetcher)).rejects.toThrow('HF_MODEL_VERIFICATION_FAILED');
    expect(await readdir(root)).toEqual([]);
  });
  it('rejects external redirects without contacting the target',async()=>{
    const fetcher=vi.fn(async()=>new Response(null,{status:302,headers:{location:'http://127.0.0.1/private'}}));
    await expect(downloadGguf(root,request,signal(),fetcher as unknown as typeof fetch)).rejects.toThrow('HF_REDIRECT_DENIED');
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(await readdir(root)).toEqual([]);
  });
  it('registers a verified blob with loopback Ollama and confirms the model',async()=>{
    const file=path.join(root,'model.gguf');await writeFile(file,payload);
    const model=await importGguf(file);
    const fetcher=vi.fn(async (url:string,init:RequestInit)=>{
      if(init.method==='HEAD')return new Response(null,{status:200});
      if(url.endsWith('/api/create')) {expect(JSON.parse(String(init.body)).files).toEqual({'model.gguf':'sha256:'+sha256});return Response.json({status:'success'});}
      return Response.json({});
    });
    expect(await publishToOllama(model,signal(),fetcher as unknown as typeof fetch)).toBe('tomny-'+sha256.slice(0,32));
    expect(fetcher.mock.calls.every(([url])=>url.startsWith('http://127.0.0.1:11434/'))).toBe(true);
  });
});
