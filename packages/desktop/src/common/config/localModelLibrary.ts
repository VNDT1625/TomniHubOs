/** Local model library metadata; never authorizes inference or network access. */
export interface LocalModelRecord {
  id: string;
  name: string;
  file: string;
  bytes: number;
  sha256?: string;
  ollamaModel?: string;
  source: 'file' | 'huggingface';
}
export interface LocalModelLibrary {
  enabled: boolean;
  folder: string;
      models: LocalModelRecord[];
  defaultModel?: string;
  /** Read-only readiness metadata returned by Main, not saved in the library. */
    decision?: import('./decisionModel').DecisionModelStatus;
    huggingFace?: HuggingFaceLookupResult;
  localSource?: import('../models/modelSourceCatalog').ModelSourceListResult;
}
export type LocalModelLibraryAction = {action:'get'|'chooseFolder'|'import'|'cancel'|'decisionInstall'} | {action:'enable';enabled:boolean} | {action:'download';request:HuggingFaceModelRequest} | {action:'publish'|'forget';id:string} | {action:'rename';id:string;name:string} | {action:'decisionSelect';model:import('./decisionModel').DecisionModel} | {action:'lookup';repo:string} | {action:'selectLocal';modelId:string} | {action:'clearLocal'};
export interface HuggingFaceModelRequest {
  repo: string;
  revision: string;
  filename: string;
  sha256: string;
  bytes: number;
}
export interface HuggingFaceLookupResult {repo:string; license:string|null; files:HuggingFaceModelRequest[]}
export function validHuggingFaceRepo(repo:unknown): repo is string {
  return typeof repo === 'string' && repo.length <= 200 && /^[a-zA-Z0-9][a-zA-Z0-9_.-]*\/[a-zA-Z0-9][a-zA-Z0-9_.-]*$/.test(repo);
}
export function validateHuggingFaceRequest(input: HuggingFaceModelRequest): HuggingFaceModelRequest {
  if (!input || !validHuggingFaceRepo(input.repo) ||
      typeof input.revision !== 'string' || !/^[a-f0-9]{40}$/i.test(input.revision) ||
      typeof input.filename !== 'string' || input.filename.length > 180 || !/^[a-zA-Z0-9][a-zA-Z0-9_.-]*\.gguf$/i.test(input.filename) || /-\d{5}-of-\d{5}\.gguf$/i.test(input.filename) ||
      typeof input.sha256 !== 'string' || !/^[a-f0-9]{64}$/i.test(input.sha256) ||
      !Number.isSafeInteger(input.bytes) || input.bytes < 24) throw Error('INVALID_HF_MODEL');
  return {repo: input.repo, revision: input.revision.toLowerCase(), filename: input.filename, sha256: input.sha256.toLowerCase(), bytes: input.bytes};
}
export function huggingFaceModelUrl(input: HuggingFaceModelRequest): URL {
  const r = validateHuggingFaceRequest(input);
  return new URL('https://huggingface.co/' + r.repo + '/resolve/' + r.revision + '/' + encodeURIComponent(r.filename));
}
