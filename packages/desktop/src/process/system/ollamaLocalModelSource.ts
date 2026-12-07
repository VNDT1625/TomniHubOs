import {createLocalModelSourceAdapter, type ModelSourceListResult} from '@/common/models/modelSourceCatalog';
import type {LocalModelLibrary} from '@/common/config/localModelLibrary';

const BASE='http://127.0.0.1:11434/v1/models';
export function ollamaLocalModelSource(
  read:()=>Promise<LocalModelLibrary>,
  select:(modelId:string)=>Promise<void>,
  fetcher:typeof fetch=fetch,
) {
  async function listModels():Promise<ModelSourceListResult> {
    const state=await read();
    const published=state.models.filter(model=>typeof model.ollamaModel==='string' && /^tomny-[a-f0-9]{32}(?::latest)?$/.test(model.ollamaModel));
    if (!state.enabled || !published.length) return {sourceKind:'local',status:'not-ready',models:[]};
    try {
      const response=await fetcher(BASE,{method:'GET',redirect:'error',signal:AbortSignal.timeout(1500)});
      if (!response.ok) return {sourceKind:'local',status:'disconnected',models:[]};
      const body=await response.json() as {data?:{id?:unknown}[]};
      if (!Array.isArray(body.data)) return {sourceKind:'local',status:'error',models:[]};
      const available=new Set(body.data.flatMap(item=>typeof item.id==='string'?[item.id]:[]));
      const models=published.flatMap(model=>{
        const name=model.ollamaModel!;
        const exact=available.has(name)?name:available.has(name+':latest')?name+':latest':undefined;
        return exact?[{sourceKind:'local' as const,sourceId:'ollama-local',modelId:exact,displayName:model.name,
          capabilities:{thinking:false,vision:false,tools:false},connectionStatus:'connected' as const}]:[];
      });
      return {sourceKind:'local',status:models.length?'connected':'not-ready',models:[...new Map(models.map(model=>[model.modelId,model])).values()]};
    } catch { return {sourceKind:'local',status:'disconnected',models:[]}; }
  }
  return createLocalModelSourceAdapter({
    listModels,
    async selectModel(modelId) {
      const result=await listModels();
      if (result.status!=='connected') return {ok:false,code:'LOCAL_MODEL_SOURCE_NOT_READY'};
      if (!result.models.some(model=>model.modelId===modelId)) return {ok:false,code:'LOCAL_MODEL_NOT_FOUND'};
      await select(modelId);
      return {ok:true};
    },
  });
}
