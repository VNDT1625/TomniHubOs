import {describe,expect,it,vi} from 'vitest';
import {ollamaLocalModelSource} from '@process/system/ollamaLocalModelSource';
import type {LocalModelLibrary} from '@/common/config/localModelLibrary';
const name='tomny-'+'a'.repeat(32);
const record={id:'x',name:'My model',file:'C:/models/my.gguf',bytes:50,source:'file' as const,ollamaModel:name};
const state:LocalModelLibrary={enabled:true,folder:'',models:[record]};
describe('Ollama local model source',()=>{
  it('does not query daemon when disabled or no registered models',async()=>{
    const fetcher=vi.fn();
    const source=ollamaLocalModelSource(async()=>({...state,enabled:false}),vi.fn(),fetcher as typeof fetch);
    expect((await source.listModels()).status).toBe('not-ready');
    expect(fetcher).not.toHaveBeenCalled();
  });
  it('lists only registered local files confirmed by the daemon and selects exact id',async()=>{
    const fetcher=vi.fn(async()=>Response.json({data:[{id:name+':latest'},{id:'external-cloud-model'}]}));
    const select=vi.fn(async()=>{});
    const source=ollamaLocalModelSource(async()=>state,select,fetcher as unknown as typeof fetch);
    const result=await source.listModels();
    expect(result.models).toHaveLength(1);
    expect(result.models[0]).toMatchObject({sourceKind:'local',modelId:name+':latest',displayName:'My model'});
    expect(await source.selectModel('external-cloud-model')).toEqual({ok:false,code:'LOCAL_MODEL_NOT_FOUND'});
    expect(select).not.toHaveBeenCalled();
    expect(await source.selectModel(name+':latest')).toEqual({ok:true});
    expect(select).toHaveBeenCalledWith(name+':latest');
  });
  it('reports daemon failure without fabricating models',async()=>{
    const source=ollamaLocalModelSource(async()=>state,vi.fn(),vi.fn(async()=>{throw Error('offline');}) as unknown as typeof fetch);
    expect(await source.listModels()).toEqual({sourceKind:'local',status:'disconnected',models:[]});
    expect(await source.selectModel(name)).toEqual({ok:false,code:'LOCAL_MODEL_SOURCE_NOT_READY'});
  });
});
