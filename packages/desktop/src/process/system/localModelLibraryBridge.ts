import { dialog } from 'electron';
import { realpath, stat } from 'node:fs/promises';
import { ProcessConfig } from '@process/utils/initStorage';
import { validateHuggingFaceRequest, type LocalModelLibrary, type LocalModelLibraryAction } from '@/common/config/localModelLibrary';
import { downloadGguf, importGguf, lookupHuggingFace, publishToOllama } from './localModelLibraryService';
import { getDecisionModelStatus, handleDecisionModel } from './automaticDecisionModel';
import { ollamaLocalModelSource } from './ollamaLocalModelSource';

const KEY = 'ai.localModelLibrary' as const;
let active: AbortController | undefined;
async function read(): Promise<LocalModelLibrary> {
  const value = await ProcessConfig.get(KEY);
  if (!value) return {enabled:false, folder:'', models:[]};
  if (typeof value.enabled !== 'boolean' || typeof value.folder !== 'string' || !Array.isArray(value.models)) throw Error('INVALID_MODEL_LIBRARY');
  return value;
}
async function snapshot(): Promise<LocalModelLibrary> {
    const value = await read();
    const [decision, localSource] = await Promise.all([getDecisionModelStatus().catch((): undefined => undefined), source.listModels()]);
  return {...value,decision,localSource};
}
async function save(value: LocalModelLibrary): Promise<LocalModelLibrary> {
    await ProcessConfig.set(KEY, {enabled:value.enabled,folder:value.folder,models:value.models,defaultModel:value.defaultModel});
  return snapshot();
}
const source: ReturnType<typeof ollamaLocalModelSource> = ollamaLocalModelSource(
  read,
  async (modelId: string): Promise<void> => {
    await save({ ...await read(), defaultModel: modelId });
  }
);
async function approve(title: string, message: string): Promise<boolean> {
  const result = await dialog.showMessageBox({type:'question', title, message, buttons:['Cancel / Hủy','Continue / Tiếp tục'], defaultId:0, cancelId:0});
  return result.response === 1;
}

export async function handleLocalModelLibrary(input: LocalModelLibraryAction): Promise<LocalModelLibrary> {
    if (input.action === 'get') return snapshot();
  if (input.action === 'cancel') { active?.abort(); return snapshot(); }
  if (input.action === 'decisionInstall') { await handleDecisionModel({action:'install'}); return snapshot(); }
  if (input.action === 'decisionSelect') { await handleDecisionModel({action:'select',model:input.model}); return snapshot(); }
  if (active) throw Error('LOCAL_MODEL_LIBRARY_BUSY');
  const controller = new AbortController();
  active = controller;
  try {
    const value = await read();
    if (input.action === 'enable') {
      if (typeof input.enabled !== 'boolean') throw Error('INVALID_LIBRARY_ENABLE');
      return save({...value, enabled:input.enabled});
    }
        if (!value.enabled) throw Error('LOCAL_MODEL_LIBRARY_DISABLED');
    if (input.action === 'selectLocal') {
      const result=await source.selectModel(input.modelId);
      if (!result.ok) throw Error(result.code);
      return snapshot();
    }
    if (input.action === 'clearLocal') return save({...value,defaultModel:undefined});
    if (input.action === 'chooseFolder') {
      const selected = await dialog.showOpenDialog({properties:['openDirectory','createDirectory']});
            if (selected.canceled || !selected.filePaths[0]) return snapshot();
      const folder = await realpath(selected.filePaths[0]);
      if (!(await stat(folder)).isDirectory()) throw Error('MODEL_FOLDER_INVALID');
      return save({...value,folder});
    }
    if (input.action === 'import') {
      const selected = await dialog.showOpenDialog({properties:['openFile'],filters:[{name:'GGUF model',extensions:['gguf']}]});
            if (selected.canceled || !selected.filePaths[0]) return snapshot();
      const model = await importGguf(selected.filePaths[0]);
            if (value.models.some(item => item.file === model.file)) return snapshot();
      return save({...value,models:[...value.models,model]});
    }
        if (input.action === 'lookup') {
      return {...await snapshot(), huggingFace: await lookupHuggingFace(input.repo,controller.signal)};
    }
    if (input.action === 'download') {
      const request = validateHuggingFaceRequest(input.request);
      if (!value.folder) throw Error('MODEL_FOLDER_REQUIRED');
      if (!await approve('Hugging Face download', request.repo + '\n' + request.filename + '\nRevision: ' + request.revision + '\nSHA-256: ' + request.sha256 + '\nBytes: ' + request.bytes + '\nFolder: ' + value.folder + '\nConfirm model license and available storage before continuing.')) return value;
      const model = await downloadGguf(value.folder,request,controller.signal);
      return save({...value,models:[...value.models,model]});
    }
    if (!('id' in input)) throw Error('INVALID_LIBRARY_ACTION');
    const model = value.models.find(item => item.id === input.id);
    if (!model) throw Error('LOCAL_MODEL_NOT_FOUND');
        if (input.action === 'forget') return save({...value,models:value.models.filter(item => item.id !== input.id),defaultModel: value.defaultModel===model.ollamaModel || value.defaultModel===model.ollamaModel+':latest' ? undefined : value.defaultModel});
    if (input.action === 'rename') {
      if (typeof input.name !== 'string' || !input.name.trim() || input.name.trim().length > 160) throw Error('INVALID_MODEL_NAME');
      return save({...value,models:value.models.map(item => item.id === model.id ? {...item,name:input.name.trim()} : item)});
    }
    if (input.action === 'publish') {
      if (!await approve('Import model into local Ollama', model.file + '\nBytes: ' + model.bytes + '\nOllama must already be running on this computer. It may store another copy.')) return value;
      const ollamaModel = await publishToOllama(model,controller.signal);
      return save({...value,models:value.models.map(item => item.id === model.id ? {...item,ollamaModel} : item)});
    }
    throw Error('INVALID_LIBRARY_ACTION');
  } finally { active = undefined; }
}
