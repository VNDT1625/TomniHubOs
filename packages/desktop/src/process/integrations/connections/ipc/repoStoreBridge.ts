/**
 * Restricted native RepoToPackage Store importer. One import at a time, no arbitrary paths
 * from the renderer, no command execution from input, progress bound to its caller.
 */
import type { IpcMain, IpcMainInvokeEvent } from 'electron';
import { z } from 'zod';
import { buildPluginDraftPrompt, parsePluginDraftText, pluginDraftSchema } from '@/common/types/platform/pluginDraft';
import { materializePluginDraft } from './pluginDraftSource';
import { formatGatewayModelId, parseGatewayModelId } from '@/common/models/gatewayModelId';
import { parseHooksConfig } from '@/common/integrations/hooks';
import type { AgentChat } from '@process/services/agentChat/types';
import { parseSource } from '@process/extensions/package-manager/repoPackaging/sourceResolver';
import type { RepoPackagingProgress } from '@process/extensions/package-manager/repoPackaging/types';
import { parseChromeWebStoreInput } from '@process/integrations/repoSources/chromeWebStore';
import {
  REPO_STORE_CHANNELS,
  type RepoStoreCheckError,
  type RepoStoreCheckResult,
  type RepoStoreImportResult,
    type RepoStoreProgress,
  type PluginDraftModel,
  type PluginDraftGenerateResult,
} from '@/common/types/platform/repoStore';

const REQUEST = z
  .object({
    requestId: z.string().uuid(),
        kind: z.enum(['github', 'folder', 'extension-file', 'chrome-web-store', 'plugin-draft']),
    url: z.string().max(2048).optional(),
    draft: pluginDraftSchema.optional(),
  })
  .strict()
  .refine((value) =>
        value.kind === 'plugin-draft' ? value.draft !== undefined && value.url === undefined :
      value.draft === undefined && (value.kind === 'github' || value.kind === 'chrome-web-store'
        ? typeof value.url === 'string' && value.url.length > 0 : value.url === undefined)
  );

const DRAFT_REQUEST = z.object({
  requestId: z.string().uuid(),
  model: z.string().min(1).max(1024).refine(value => parseGatewayModelId(value) !== undefined),
  requirements: z.string().trim().min(1).max(8000),
  current: pluginDraftSchema.optional(),
}).strict();
const CANCEL_DRAFT_REQUEST = z.object({requestId:z.string().uuid()}).strict();

async function listDraftModels(): Promise<PluginDraftModel[]> {
  const {getReadyProviderStore} = await import('@process/services/tomnyProviderBridge');
  const providers = await (await getReadyProviderStore()).list();
  return providers.filter(provider => provider.enabled !== false && Array.isArray(provider.models))
    .flatMap(provider => provider.models.filter(model => provider.model_enabled?.[model] !== false)
      .map(model => ({id:formatGatewayModelId(provider.id,model),label:provider.name+' / '+model})))
    .slice(0,2000);
}

export type RepoStoreBridgeDeps = Readonly<{
  /** Main-only injection for deterministic tests; production uses the account-bound broker. */
  draftChat?: AgentChat;
  draftModels?: () => Promise<PluginDraftModel[]>;
  draftTimeoutMs?: number;
  ipcMain: Pick<IpcMain, 'handle' | 'removeHandler'>;
  verifySender: (event: IpcMainInvokeEvent) => boolean;
  selectFolder: (event: IpcMainInvokeEvent) => Promise<string | undefined>;
  build: (
    source: string,
    workspaceRoot: string | undefined,
    publish: (progress: Readonly<{ text: string; progress: number; completed: boolean }>) => void
  ) => Promise<Readonly<{ ok?: boolean; artifactPath?: string; text: string }>>;
  install: (artifactPath: string) => Promise<Readonly<{ packageId: string; version: string }>>;
  /** Main's file dialog for a .zip or .crx extension (the renderer never names the path). */
  selectExtensionFile: (event: IpcMainInvokeEvent) => Promise<string | undefined>;
  /** Installs a picked extension file as `local-built`; `publish` receives the real packaging stages. */
  installExtensionFile: (
    filePath: string,
    publish: (progress: RepoPackagingProgress) => void
  ) => Promise<Readonly<{ packageId: string; version: string }>>;
  /** Installs from the Chrome Web Store (id or detail URL). Only called when `chromeWebStoreEnabled` is true. */
  installChromeWebStore: (
    input: string,
    publish: (progress: RepoPackagingProgress) => void
  ) => Promise<Readonly<{ packageId: string; version: string }>>;
  /** The caller's `chromeWebStoreSource` switch (D14). Off means the Web Store source refuses every request. */
  chromeWebStoreEnabled: () => boolean;
  /** Read-only: asks the recorded GitHub address whether a newer commit exists. Never builds or installs. */
  checkUpdate: (
    packageId: string
  ) => Promise<
    Readonly<{ status: 'update-available' | 'up-to-date' | 'unknown'; installedCommit?: string; remoteCommit?: string; installedVersion?: string; latestVersion?: string }>
  >;
}>;

const CHECK_REQUEST = z
  .object({
    packageId: z
      .string()
      .min(1)
      .max(128)
      .regex(/^[a-z0-9][a-z0-9._-]*$/u),
  })
  .strict();

const CHECK_ERROR_CODES: ReadonlySet<string> = new Set<RepoStoreCheckError>([
  'NOT_INSTALLED',
  'NOT_LOCAL_BUILT',
  'NO_PROVENANCE',
    'SOURCE_NOT_UPDATABLE',
  'BUSY',
]);

/** Maps a failure to a stable code. Only codes the Store may show pass through; everything else is FAILED. */
const checkErrorCode = (error: unknown): RepoStoreCheckError => {
  const code =
    typeof error === 'object' && error !== null && 'code' in error ? (error as { code: unknown }).code : undefined;
  return typeof code === 'string' && CHECK_ERROR_CODES.has(code) ? (code as RepoStoreCheckError) : 'FAILED';
};

export const registerRepoStoreBridge = (deps: RepoStoreBridgeDeps): (() => void) => {
  let running = false;
    let active = true;
  let draftJob: {requestId:string; sender:IpcMainInvokeEvent['sender']; controller:AbortController} | undefined;
  const trusted = (event: IpcMainInvokeEvent) => active && deps.verifySender(event);
  const report = (event: IpcMainInvokeEvent, progress: RepoStoreProgress): void => {
    if (trusted(event)) event.sender.send(REPO_STORE_CHANNELS.progress, progress);
  };
    deps.ipcMain.handle(REPO_STORE_CHANNELS.draftModels, async (event) => {
    if (!trusted(event)) return {ok:false,error:'DENIED'};
    try {
      const models = await (deps.draftModels ?? listDraftModels)();
      return trusted(event) ? {ok:true,models} : {ok:false,error:'DENIED'};
    } catch { return {ok:false,error:'FAILED'}; }
  });
  deps.ipcMain.handle(REPO_STORE_CHANNELS.cancelDraft, async (event, raw:unknown) => {
    const parsed=CANCEL_DRAFT_REQUEST.safeParse(raw);
    if (!trusted(event) || !parsed.success || !draftJob || draftJob.sender!==event.sender || draftJob.requestId!==parsed.data.requestId) return {ok:false};
    draftJob.controller.abort('CANCELLED');
    return {ok:true};
  });
  deps.ipcMain.handle(REPO_STORE_CHANNELS.generateDraft, async (event,raw:unknown):Promise<PluginDraftGenerateResult> => {
    if (!trusted(event)) return {ok:false,error:'DENIED'};
    const parsed=DRAFT_REQUEST.safeParse(raw);
    if (!parsed.success) return {ok:false,error:'INVALID_REQUEST'};
    if (draftJob) return {ok:false,error:'BUSY'};
    const request=parsed.data;
    const controller=new AbortController();
    draftJob={requestId:request.requestId,sender:event.sender,controller};
    const timer=setTimeout(()=>controller.abort('TIMEOUT'),deps.draftTimeoutMs??90000);
    const closed=()=>controller.abort('CANCELLED');
    event.sender.once?.('destroyed',closed);
    try {
      const models=await (deps.draftModels??listDraftModels)();
      controller.signal.throwIfAborted();
      if (!trusted(event)) return {ok:false,error:'DENIED'};
      if (!models.some(model=>model.id===request.model)) return {ok:false,error:'MODEL_UNAVAILABLE'};
      const chat=deps.draftChat??(await import('@process/services/agentChat')).createExactProviderChat();
      controller.signal.throwIfAborted();
      const output=await chat({model:request.model,messages:[{role:'user',content:buildPluginDraftPrompt(request.requirements,request.current)}],signal:controller.signal});
      controller.signal.throwIfAborted();
      if (!trusted(event)) return {ok:false,error:'DENIED'};
      try {
        const result=parsePluginDraftText(output);
        if (!result.success) return {ok:false,error:'INVALID_DRAFT'};
        for (const component of result.data.components) {
          if (component.kind !== 'hook') continue;
          const hooks=parseHooksConfig(JSON.parse(component.body));
          if (!hooks.handlers.length || hooks.issues.length || hooks.handlers.some(handler=>handler.unsupported)) return {ok:false,error:'INVALID_DRAFT'};
        }
        return {ok:true,draft:result.data};
      } catch { return {ok:false,error:'INVALID_DRAFT'}; }
    } catch {
      return {ok:false,error:controller.signal.aborted ? controller.signal.reason==='TIMEOUT'?'TIMEOUT':'CANCELLED' : 'FAILED'};
    } finally {
      clearTimeout(timer);
      event.sender.removeListener?.('destroyed',closed);
      draftJob=undefined;
    }
  });
  /** Extension sources (.zip, .crx, Chrome Web Store). Progress is the packager's own stages, never a guess. */
  const importExtension = async (
    event: IpcMainInvokeEvent,
    request: Readonly<{ requestId: string; kind: 'extension-file' | 'chrome-web-store'; url?: string }>
  ): Promise<RepoStoreImportResult> => {
    const lines: string[] = [];
    const publish = (stage: RepoPackagingProgress): void => {
      lines.push(stage.detail ?? `${stage.stage} ${stage.status}`);
      report(event, {
        requestId: request.requestId,
        phase: 'building',
        progress: Math.min(95, 10 + lines.length * 8),
        text: lines.join('\n').slice(-12000),
      });
    };
    let installed: Readonly<{ packageId: string; version: string }>;
    if (request.kind === 'chrome-web-store') {
      if (!deps.chromeWebStoreEnabled()) return { ok: false, error: 'DISABLED' };
      try {
        parseChromeWebStoreInput(request.url!);
      } catch {
        return { ok: false, error: 'INVALID_REQUEST' };
      }
      installed = await deps.installChromeWebStore(request.url!, publish);
    } else {
      const file = await deps.selectExtensionFile(event);
      if (!trusted(event)) return { ok: false, error: 'DENIED' };
      if (!file) return { ok: false, error: 'CANCELLED' };
      installed = await deps.installExtensionFile(file, publish);
    }
    report(event, {
      requestId: request.requestId,
      phase: 'finished',
      progress: 100,
      text: lines.join('\n').slice(-12000),
    });
    return {
      ok: true,
      packageId: installed.packageId,
      version: installed.version,
      report: lines.join('\n').slice(-12000),
    };
  };

  deps.ipcMain.handle(REPO_STORE_CHANNELS.import, async (event, raw: unknown): Promise<RepoStoreImportResult> => {
    if (!trusted(event)) return { ok: false, error: 'DENIED' };
    const parsed = REQUEST.safeParse(raw);
    if (!parsed.success) return { ok: false, error: 'INVALID_REQUEST' };
    if (running) return { ok: false, error: 'BUSY' };
    const request = parsed.data;
    if (request.kind === 'github') {
      try {
        if (parseSource(request.url!, ['github.com']).kind !== 'git') return { ok: false, error: 'INVALID_REQUEST' };
      } catch {
        return { ok: false, error: 'INVALID_REQUEST' };
      }
    }
        running = true;
    let draftSource: Awaited<ReturnType<typeof materializePluginDraft>> | undefined;
    try {
      if (request.kind === 'extension-file' || request.kind === 'chrome-web-store') {
        return await importExtension(event, { requestId: request.requestId, kind: request.kind, url: request.url });
      }
            if (request.kind === 'plugin-draft') draftSource = await materializePluginDraft(request.draft);
      const folder = request.kind === 'folder' ? await deps.selectFolder(event) : draftSource?.root;
      if (!trusted(event)) return { ok: false, error: 'DENIED' };
      if (request.kind === 'folder' && !folder) return { ok: false, error: 'CANCELLED' };
      const output = await deps.build(request.kind === 'github' ? request.url! : '.', folder, (update) =>
        report(event, {
          requestId: request.requestId,
          phase: 'building',
          progress: Math.max(0, Math.min(100, update.progress)),
          text: update.text.slice(0, 12000),
        })
      );
      if (!output.ok || !output.artifactPath)
        return { ok: false, error: 'FAILED', report: output.text.slice(0, 12000) };
      if (!trusted(event)) return { ok: false, error: 'DENIED' };
      report(event, {
        requestId: request.requestId,
        phase: 'installing',
        progress: 99,
        text: output.text.slice(0, 12000),
      });
      // This path originates ONLY in the packager's signed result; it is never supplied by the renderer.
      const installed = await deps.install(output.artifactPath);
      report(event, {
        requestId: request.requestId,
        phase: 'finished',
        progress: 100,
        text: output.text.slice(0, 12000),
      });
      return {
        ok: true,
        packageId: installed.packageId,
        version: installed.version,
        report: output.text.slice(0, 12000),
      };
    } catch {
      return { ok: false, error: 'FAILED' };
        } finally {
      try { await draftSource?.dispose(); } finally { running = false; }
    }
  });
  deps.ipcMain.handle(REPO_STORE_CHANNELS.checkUpdate, async (event, raw: unknown): Promise<RepoStoreCheckResult> => {
    if (!trusted(event)) return { ok: false, error: 'DENIED' };
    const parsed = CHECK_REQUEST.safeParse(raw);
    if (!parsed.success) return { ok: false, error: 'INVALID_REQUEST' };
    try {
      const result = await deps.checkUpdate(parsed.data.packageId);
            return trusted(event)?{ok:true,...result}:{ok:false,error:'DENIED'};
    } catch (error) {
      return { ok: false, error: checkErrorCode(error) };
    }
  });
  return () => {
        active = false;
    draftJob?.controller.abort('CANCELLED');
    deps.ipcMain.removeHandler(REPO_STORE_CHANNELS.draftModels);
    deps.ipcMain.removeHandler(REPO_STORE_CHANNELS.generateDraft);
    deps.ipcMain.removeHandler(REPO_STORE_CHANNELS.cancelDraft);
    deps.ipcMain.removeHandler(REPO_STORE_CHANNELS.import);
    deps.ipcMain.removeHandler(REPO_STORE_CHANNELS.checkUpdate);
  };
};
