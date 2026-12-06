/**
 * Main-owned, user-initiated Store import. The renderer may submit a GitHub URL,
 * never a local path, an output path, a signing key or an executable command.
 */
import type { PluginDraft } from './pluginDraft';

export const REPO_STORE_CHANNELS = {
  import: 'core.repo-store.import',
  progress: 'core.repo-store.progress',
    checkUpdate: 'core.repo-store.check-update',
  draftModels: 'core.repo-store.draft-models',
  generateDraft: 'core.repo-store.generate-draft',
  cancelDraft: 'core.repo-store.cancel-draft',
} as const;

export type RepoStoreImportRequest = {
  requestId: string;
  /** `extension-file` opens Main's file dialog (.zip or .crx); `chrome-web-store` takes an id or detail URL in `url`. */
    kind: 'github' | 'folder' | 'extension-file' | 'chrome-web-store' | 'plugin-draft';
  url?: string;
  draft?: PluginDraft;
};
export type RepoStoreProgress = {
  requestId: string;
  progress: number;
  phase: 'building' | 'installing' | 'finished';
  text: string;
};
export type RepoStoreImportResult =
  | { ok: true; packageId: string; version: string; report: string }
  | {
      ok: false;
      error: 'CANCELLED' | 'BUSY' | 'INVALID_REQUEST' | 'DENIED' | 'FAILED' | 'DISABLED';
      report?: string;
    };

/** Read-only check of a locally built package against its recorded GitHub address (no install, no build). */
export type RepoStoreCheckError =
  | 'NOT_INSTALLED'
  | 'NOT_LOCAL_BUILT'
  | 'NO_PROVENANCE'
  | 'SOURCE_NOT_UPDATABLE'
  | 'BUSY'
  | 'INVALID_REQUEST'
  | 'DENIED'
  | 'FAILED';
export type RepoStoreCheckResult =
  | {
      ok: true;
      status: 'update-available' | 'up-to-date' | 'unknown';
      installedCommit?: string;
            remoteCommit?: string;
      installedVersion?: string;
      latestVersion?: string;
    }
  | { ok: false; error: RepoStoreCheckError };

export type PluginDraftModel = Readonly<{ id: string; label: string }>;
export type PluginDraftGenerateRequest = Readonly<{ requestId: string; model: string; requirements: string; current?: PluginDraft }>;
export type PluginDraftGenerateResult =
  | { ok: true; draft: PluginDraft }
  | { ok: false; error: 'DENIED' | 'INVALID_REQUEST' | 'BUSY' | 'CANCELLED' | 'TIMEOUT' | 'MODEL_UNAVAILABLE' | 'INVALID_DRAFT' | 'FAILED' };
export type RepoStoreNativeAPI = {
  draftModels: () => Promise<{ok:true; models: PluginDraftModel[]} | {ok:false; error:'DENIED'|'FAILED'}>;
  generateDraft: (request: PluginDraftGenerateRequest) => Promise<PluginDraftGenerateResult>;
  cancelDraft: (request: {requestId:string}) => Promise<{ok:boolean}>;
  import: (request: RepoStoreImportRequest) => Promise<RepoStoreImportResult>;
  onProgress: (listener: (event: RepoStoreProgress) => void) => () => void;
  checkUpdate: (request: { packageId: string }) => Promise<RepoStoreCheckResult>;
};
