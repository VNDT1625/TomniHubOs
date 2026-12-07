/**
 * @license
 * Copyright 2025 Tomny (github.com/VNDT1625/OmniAgent)
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * IPC Bridge → HTTP/WS adapter.
 *
 * This file replaces the original IPC bridge calls with HTTP REST and WebSocket
 * calls routed to tomnycore. Electron-native operations (window controls,
 * native dialogs, auto-update, devtools, zoom, CDP, deep links) remain as IPC.
 */

import type { IConfirmation } from '@/common/chat/chatLib';
import type { CliCommandDiscovery, PackageCommandSummary } from '@/common/chat/slash/types';
import type { ConversationPlan } from '@/common/chat/slash/planCommand';
import type { WorkspaceReferenceRequest } from '@/common/chat/workspaceReference';
import { bridge } from '@office-ai/platform';
import './bridgeErrorWrapper';
import type { OpenDialogOptions } from 'electron';
import type {
  CapabilityMode,
  ICssTheme,
  IMcpServer,
  ISessionMcpServer,
  TChatConversation,
  TProviderWithModel,
} from '../config/storage';
import { assistantChannels } from '../types/agent/assistantChannels';
import { agentChannels } from '../types/agent/agentChannels';
import { sessionChannels } from '../types/agent/sessionChannels';
import type {
  ChatPipelineDefinition,
  ChatStageMetadata,
  PipelineRunTrace,
  PipelineSimulationResult,
} from '../types/pipeline';
import type { HarnessDraft, HarnessProfile, HarnessSelection } from '../types/harness';
import type { HarnessPackageCatalog } from '../types/harnessPackage';
import type { PreviewHistoryTarget, PreviewSnapshotInfo } from '../types/office/preview';
import type { PricingRecommendation } from '../pricing/modelPricingAdvisor';
import type {
  LocalTtsConfig,
  LocalTtsEngine,
  LocalTtsStatus,
  LocalTtsSynthesisResult,
  LocalTtsSynthesizeRequest,
} from '../types/provider/localVoice';
import type {
  FederatedCatalogSearchRequest,
  FederatedCatalogSearchResult,
  PackageInstallRequest,
  PackageAsset,
  PackageAssetRequest,
  PackageContributionChangedEvent,
  PackageContributionState,
  PackageListFilter,
  PackageListing,
  PackageSearchRequest,
  PackageStateChangedEvent,
  PackageUninstallRequest,
} from '../packages';

import type { LibraryQueueChangedEvent } from '../packages/libraryContract';
import { providerChannels } from '../types/provider/providerChannels';
import { providerOAuthChannels } from '../types/provider/providerOAuthChannels';
import { modelConsumerChannels } from '../types/provider/modelConsumerChannels';
import type { SpeechToTextRequest, SpeechToTextResult } from '../types/provider/speech';
import type {
  ITeamAgentRemovedEvent,
  ITeamAgentRenamedEvent,
  ITeamAgentSpawnedEvent,
  ITeamAgentStatusEvent,
  ITeamCreatedEvent,
  ITeamListChangedEvent,
  ITeamTeammateMessageEvent,
  ITeamWorkspaceChangedEvent,
  TTeam,
  TeamAgent,
  TeamTaskBindingRole,
  TeamTaskInput,
  TeamWorkspaceGroupInput,
} from '../types/team/teamTypes';
import type { AutoUpdateStatus } from '../update/updateTypes';
import type { ApplicablePreset, ResourceBudget, ResourceMode, ResourceState } from '@process/resource/leaseTypes';
import type { LifecycleHandleRequest, LifecycleHandleSnapshot } from '@process/resource/resourceBridge';
import type { OmniGatewayProgressEvent } from '@process/omni-gateway/omniGatewayProgress';
import type { OmniAuthMode, OmniOAuthClientSummary, OmniToolPermissions } from '@process/omni-gateway/auth/authTypes';
import type { RemoteAccessMode } from '@/common/config/remotePublicUrl';
import type {
  ContextFact,
  PersonalContext,
  PersonalLearningCausalChain,
  PersonalLearningControl,
  PersonalLearningRecord,
  SecretDescriptor,
} from '@process/agentRuntime/contextTypes';

import type { CompanyConfig } from '@process/company/companyConfig';
import type { CompanyStructure } from '@process/company/companyOrchestrator';
import type {
  AcceptDraftsResult,
  CancelConversationRequest,
  CompanyIdRequest,
  CompanyResult,
  ConversationEventEnvelope,
  CreateFromDescriptionRequest,
  ListAgentsResponse,
  ResolvePermissionRequest,
  RunConversationBridgeRequest,
  RunConversationBridgeResult,
  RouteGroupMessageRequest,
  RouteGroupMessageResponse,
  SetAssignmentRequest,
  SetRulesRequest,
  UpdateStructureRequest,
} from '@process/company/companyBridge';
import type {
  LiveSystemMetrics,
    ProcessPriorityLevel,
  ProcessControlRequest,
  ProcessControlResult,
  SetPriorityResult,
  StaticSystemInfo,
  SystemSnapshot,
} from '@process/system/systemInfoTypes';
import { fromApiConversation, fromApiPaginatedConversations, toApiModelOptional } from './apiModelMapper';
import {
  httpDelete,
  httpGet,
  httpPatch,
  httpPost,
  httpPut,
  httpRequest,
  stubProvider,
  withResponseMap,
  wsEmitter,
  wsMappedEmitter,
} from './httpBridge';
import { fromApiSearchResult, type ApiMessageSearchItem } from './searchMapper';
import type { IAddTeamAgentParams, ICreateTeamParams } from './teamMapper';
import type { SecretDestinationId } from '../types/platform/sessionSecrets';

import { absoluteToRelativePath, fromBackendWorkspaceList } from './workspaceMapper';

// ---------------------------------------------------------------------------
// Shell — Electron Main owns native OS integration; no legacy HTTP dependency.
// ---------------------------------------------------------------------------

export const shell = {
  openFile: bridge.buildProvider<void, string>('shell.open-file'),
  showItemInFolder: bridge.buildProvider<void, string>('shell.show-item-in-folder'),
  openExternal: bridge.buildProvider<void, string>('shell.open-external'),
  checkToolInstalled: bridge.buildProvider<boolean, { tool: string }>('shell.check-tool-installed'),
  openFolderWith: bridge.buildProvider<void, { folder_path: string; tool: 'vscode' | 'terminal' | 'explorer' }>(
    'shell.open-folder-with'
  ),
};

// ---------------------------------------------------------------------------
// Assistants — native Tomny catalog
// ---------------------------------------------------------------------------

export const assistants = assistantChannels;

// ---------------------------------------------------------------------------
// Conversation — REST + WS
// ---------------------------------------------------------------------------

export type TomnyAgenticContextMessage = {
  role: 'user' | 'assistant' | 'system' | 'tool';
  content: Array<Record<string, unknown>>;
  timestamp?: string;
};

export type TomnyAgenticContextTool = {
  name: string;
  description: string;
  input_schema: Record<string, unknown>;
  deferred: boolean;
};

export type TomnyAgenticContextBranch = { id: string; title: string; summary: string; content: string };

export type TomnyAgenticContextSnapshot = {
  model: string;
  system: string;
  messages: TomnyAgenticContextMessage[];
  tools: TomnyAgenticContextTool[];
  core_context: {
    agent: string;
    personal: string;
    control_tools: TomnyAgenticContextTool[];
    history: Array<{ role: 'user' | 'assistant'; text: string; timestamp: number }>;
    /** Exact Save block injected into the effective prompt. */
    saved_memory?: string;
  };
  max_tokens: number;
  thinking: unknown;
  reasoning_effort?: string;
  custom_context: string;
  context_branches: TomnyAgenticContextBranch[];
  active_context_branch_ids: string[];
  working_memory: Record<string, unknown>;
  full_message_count: number;
  tool_cache: Record<string, unknown>;
  session_experience: Record<string, unknown>;
  token_estimate: {
    system: number;
    /** Effective summarized/recent conversation payload sent to the model. */
    prompt_messages?: number;
    /** Full persisted UI/search archive; excluded from total. */
    archived_messages?: number;
    /** Exact estimated contribution of the rendered Save block. */
    saved_memory?: number;
    /** Active user-managed context branches. */
    context_branches?: number;
    messages: number;
    tools: number;
    core: number;
    total: number;
  };
};

export type TomnyAgenticContextResult = { ok: true; data: TomnyAgenticContextSnapshot } | { ok: false; error: string };

export type SessionContextTokenEstimate = {
  conversation_context: number;
  saved_memory: number;
  total: number;
};

export type SessionContextBranch = TomnyAgenticContextBranch;

export type SessionContextSnapshot = {
  conversation_id: string;
  model: string;
  target: string;
  app: {
    custom_context: string;
    context_branches: SessionContextBranch[];
    rendered_conversation_context: string;
    saved_memory_context: string;
    token_estimate: SessionContextTokenEstimate;
    minimum_next_turn_tokens: number;
  };
  archive: {
    message_count: number;
    token_estimate: number;
  };
  inspection: { kind: 'app-only'; disclosure: string } | { kind: 'native'; snapshot: TomnyAgenticContextSnapshot };
};

export type SessionContextResult = { ok: true; data: SessionContextSnapshot } | { ok: false; error: string };

export const conversation = {
  create: bridge.buildProvider<TChatConversation, ICreateConversationParams>('conversation.native.create'),
  createWithConversation: bridge.buildProvider<TChatConversation, { conversation: TChatConversation }>(
    'conversation.native.clone'
  ),
    get: bridge.buildProvider<TChatConversation | undefined, { id: string }>('conversation.native.get'),
  fork: bridge.buildProvider<TChatConversation, { id: string }>('conversation.native.fork'),
  getAssociateConversation: withResponseMap(
    httpGet<TChatConversation[], { conversation_id: string }>(
      (p) => `/api/conversations/${p.conversation_id}/associated`
    ),
    (list) => list.map(fromApiConversation)
  ),
  /** Conversations opened by a scheduled task's runs, newest first (served by the in-process scheduler). */
  listByCronJob: bridge.buildProvider<TChatConversation[], { cron_job_id: string }>('cron.list-run-conversations'),
  remove: bridge.buildProvider<boolean, { id: string }>('conversation.native.remove'),
  update: bridge.buildProvider<boolean, { id: string; updates: Partial<TChatConversation>; merge_extra?: boolean }>(
    'conversation.native.update'
  ),
  reset: bridge.buildProvider<void, IResetConversationParams>('conversation.native.reset'),
  warmup: bridge.buildProvider<void, { conversation_id: string }>('conversation.native.warmup'),
  getTomnyAgenticContext: bridge.buildProvider<TomnyAgenticContextResult, { conversation_id: string }>(
    'conversation.native.context.get'
  ),
  updateTomnyAgenticContext: bridge.buildProvider<
    TomnyAgenticContextResult,
    { conversation_id: string; custom_context: string; context_branches: TomnyAgenticContextBranch[] }
  >('conversation.native.context.update'),
  getSessionContext: bridge.buildProvider<SessionContextResult, { conversation_id: string }>(
    'conversation.native.session-context.get'
  ),
  updateSessionContext: bridge.buildProvider<
    SessionContextResult,
    { conversation_id: string; custom_context: string; context_branches: SessionContextBranch[] }
  >('conversation.native.session-context.update'),

  stop: bridge.buildProvider<void, { conversation_id: string }>('conversation.native.cancel'),
  /** Pulls the newest user turn back out of the archive; offered only while it has no answer. */
  recallTurn: bridge.buildProvider<ConversationRecallTurnResult, { conversation_id: string; message_id: string }>(
    'conversation.native.recall-turn'
  ),
  readLiveImageOutput: bridge.buildProvider<
    LiveImageOutputReadResult | null,
    { conversation_id: string; output_id: string; output_ref: string }
  >('conversation.native.live-image.read'),
  activeCount: bridge.buildProvider<{ count: number }, void>('conversation.native.active-count'),
    sendMessage: bridge.buildProvider<ISendMessageResult, ISendMessageParams>('conversation.native.send'),
    getPlan: bridge.buildProvider<ConversationPlan | null, { conversation_id: string }>('conversation.native.plan.get'),
    listProjectPlans: bridge.buildProvider<ConversationPlan[], { conversation_id: string }>('conversation.native.plan.list'),
      manageProjectPlan: bridge.buildProvider<ConversationPlan, {conversation_id:string;revision:number;action:'approve_phase'|'retry'|'review';target:string;note?:string}>('conversation.native.plan.manage'),
  answerPlanningQuestion: bridge.buildProvider<ConversationPlan, { conversation_id:string; task_id:string; question_id:string; answer:string }>('conversation.native.plan.answer'),
  listPlanningStrategies: bridge.buildProvider<import('@/common/chat/slash/planStrategy').PlanningStrategy[], { conversation_id: string }>('conversation.native.plan.strategies.list'),
  savePlanningStrategy: bridge.buildProvider<import('@/common/chat/slash/planStrategy').PlanningStrategy, { conversation_id: string; strategy: import('@/common/chat/slash/planStrategy').PlanningStrategy }>('conversation.native.plan.strategies.save'),
  adoptProjectPlan: bridge.buildProvider<ConversationPlan, { conversation_id: string; plan_id: string }>('conversation.native.plan.adopt'),
  decidePlan: bridge.buildProvider<ConversationPlan, { conversation_id: string; revision: number; approved: boolean }>('conversation.native.plan.decide'),
  resolveNativePermission: bridge.buildProvider<
    boolean,
    { permission_id: string; approved: boolean; lifetime?: 'allow-once' | 'session' | 'persistent' }
  >('conversation.native.resolve-permission'),
  resolveNativeOrchestrationProposal: bridge.buildProvider<boolean, { proposal_id: string; approved: boolean }>(
    'conversation.native.resolve-orchestration-proposal'
  ),
  getPipelineAvailableStages: bridge.buildProvider<ChatStageMetadata[], void>(
    'conversation.native.pipeline.available-stages'
  ),
      listHarnessCatalog: bridge.buildProvider<HarnessPackageCatalog, void>('conversation.native.harness.catalog'),
  testHarnessPackage: bridge.buildProvider<import('@/common/types/harnessPackage').HarnessDevTestResult, import('@/common/types/harnessPackage').HarnessDevTestRequest>('conversation.native.harness.test'),
  listHarnessProfiles: bridge.buildProvider<HarnessProfile[], void>('conversation.native.harness.list'),
  createHarnessProfile: bridge.buildProvider<HarnessProfile, HarnessDraft>('conversation.native.harness.create'),
  updateHarnessProfile: bridge.buildProvider<HarnessProfile, { id: string; revision: number; draft: HarnessDraft }>('conversation.native.harness.update'),
  archiveHarnessProfile: bridge.buildProvider<void, { id: string }>('conversation.native.harness.archive'),
  getPipelineDefinition: bridge.buildProvider<ChatPipelineDefinition, { conversation_id?: string; harness_id?: string }>(
    'conversation.native.pipeline.get'
  ),
  updatePipelineDefinition: bridge.buildProvider<
    boolean,
        { conversation_id?: string; harness_id?: string; harness_revision?: number; definition: ChatPipelineDefinition }
  >('conversation.native.pipeline.update'),

  simulatePipeline: bridge.buildProvider<
    PipelineSimulationResult,
    { definition: ChatPipelineDefinition; probe_query?: string; initial_context?: string }
  >('conversation.native.pipeline.simulate'),
  getPipelineLastRun: bridge.buildProvider<PipelineRunTrace | null, { conversation_id?: string }>(
    'conversation.native.pipeline.last-run'
  ),
  getSlashCommands: httpGet<Array<{ command: string; description: string }>, { conversation_id: string }>(
    (p) => `/api/conversations/${p.conversation_id}/slash-commands`
  ),
    /** Read-only provider-advertised CLI command discovery scoped by Main to this conversation. */
    getCliCommands: bridge.buildProvider<CliCommandDiscovery, { conversation_id: string }>('conversation.native.cli-commands'),
  cliCommandsUpdated: bridge.buildEmitter<{ conversation_id: string; catalog: CliCommandDiscovery }>(
    'conversation.native.cli-commands-updated'
  ),
  /** Prompt commands of enabled packages for the `/` menu. Names and hints only; templates stay in Main. */
  packageCommands: bridge.buildProvider<PackageCommandSummary[], void>('conversation.native.package-commands'),
  askSideQuestion: httpPost<ConversationSideQuestionResult, { conversation_id: string; question: string }>(
    (p) => `/api/conversations/${p.conversation_id}/side-question`,
    (p) => ({ question: p.question })
  ),
  confirmMessage: httpPost<void, IConfirmMessageParams>(
    (p) => `/api/conversations/${p.conversation_id}/confirmations/${encodeURIComponent(p.call_id)}/confirm`,
    (p) => ({ msg_id: p.msg_id, data: p.confirm_key })
  ),
  listArtifacts: httpGet<IConversationArtifact[], { conversation_id: string }>(
    (p) => `/api/conversations/${p.conversation_id}/artifacts`
  ),
  updateArtifact: httpPatch<
    IConversationArtifact,
    { conversation_id: string; artifact_id: string; status: IConversationArtifactStatus }
  >(
    (p) => `/api/conversations/${p.conversation_id}/artifacts/${p.artifact_id}`,
    (p) => ({ status: p.status })
  ),
  responseStream: bridge.buildEmitter<IResponseMessage>('conversation.native.response-stream'),
  artifactStream: wsEmitter<IConversationArtifact>('conversation.artifact'),
  legacyTurnCompleted: wsMappedEmitter<IConversationTurnCompletedEvent>('turn.completed', (raw) => {
    const r = raw as Record<string, unknown>;
    const rawLast = (r.last_message ?? r.lastMessage) as Record<string, unknown> | undefined;
    const last_message: IConversationTurnCompletedEvent['last_message'] = rawLast
      ? {
          id: rawLast.id as string | undefined,
          type: rawLast.type as string | undefined,
          content: rawLast.content ?? null,
          status: rawLast.status as string | null | undefined,
          created_at: (rawLast.created_at ?? rawLast.createdAt ?? Date.now()) as number,
        }
      : {
          content: null,
          created_at: Date.now(),
        };
    const rawRuntime = (r.runtime ?? {}) as Record<string, unknown>;
    const runtime: IConversationTurnCompletedEvent['runtime'] = {
      has_task: (rawRuntime.has_task ?? rawRuntime.hasTask ?? false) as boolean,
      task_status: (rawRuntime.task_status ??
        rawRuntime.taskStatus) as IConversationTurnCompletedEvent['runtime']['task_status'],
      is_processing: (rawRuntime.is_processing ?? rawRuntime.isProcessing ?? false) as boolean,
      pending_confirmations: (rawRuntime.pending_confirmations ?? rawRuntime.pendingConfirmations ?? 0) as number,
      db_status: (rawRuntime.db_status ??
        rawRuntime.dbStatus) as IConversationTurnCompletedEvent['runtime']['db_status'],
    };
    const rawModel = (r.model ?? {}) as Record<string, unknown>;
    const model: IConversationTurnCompletedEvent['model'] = {
      platform: (rawModel.platform ?? '') as string,
      name: (rawModel.name ?? '') as string,
      use_model: (rawModel.use_model ?? rawModel.useModel ?? '') as string,
    };
    return {
      session_id: (r.session_id ?? r.sessionId ?? r.conversation_id ?? '') as string,
      status: (r.status ?? 'finished') as IConversationTurnCompletedEvent['status'],
      state: (r.state ??
        (r.status === 'finished' ? 'ai_waiting_input' : 'unknown')) as IConversationTurnCompletedEvent['state'],
      detail: (r.detail ?? '') as string,
      can_send_message: (r.can_send_message ?? r.canSendMessage ?? r.status === 'finished') as boolean,
      runtime,
      workspace: (r.workspace ?? '') as string,
      model,
      last_message,
    };
  }),
  turnCompleted: bridge.buildEmitter<IConversationTurnCompletedEvent>('conversation.native.turn-completed'),
  listChanged: bridge.buildEmitter<IConversationListChangedEvent>('conversation.native.list-changed'),
  // Uses httpRequest directly (instead of httpGet + withResponseMap) because the
  // response mapper needs `workspace` from params to build fullPath/relativePath,
  // and withResponseMap's map function does not receive the original params.
  getWorkspace: {
    provider: () => {},
    invoke: (async (p: { conversation_id: string; workspace: string; path: string; search?: string }) => {
      const rel = absoluteToRelativePath(p.path, p.workspace);
      const url = `/api/conversations/${p.conversation_id}/workspace?path=${encodeURIComponent(rel)}${p.search ? `&search=${encodeURIComponent(p.search)}` : ''}`;
      const raw = await httpRequest<Array<{ name: string; type: string }>>('GET', url);
      return fromBackendWorkspaceList(raw, p.workspace, rel);
    }) as (p: { conversation_id: string; workspace: string; path: string; search?: string }) => Promise<IDirOrFile[]>,
  },
  responseSearchWorkSpace: stubProvider<void, { file: number; dir: number; match?: IDirOrFile }>(
    'responseSearchWorkSpace',
    undefined as unknown as void
  ),
  confirmation: {
    add: wsEmitter<IConfirmation<unknown> & { conversation_id: string }>('confirmation.add'),
    update: wsEmitter<IConfirmation<unknown> & { conversation_id: string }>('confirmation.update'),
    confirm: httpPost<
      void,
      { conversation_id: string; msg_id: string; data: unknown; call_id: string; always_allow?: boolean }
    >(
      (p) => `/api/conversations/${p.conversation_id}/confirmations/${encodeURIComponent(p.call_id)}/confirm`,
      (p) => ({ msg_id: p.msg_id, data: p.data, always_allow: p.always_allow ?? false })
    ),
    list: httpGet<IConfirmation<unknown>[], { conversation_id: string }>(
      (p) => `/api/conversations/${p.conversation_id}/confirmations`
    ),
    remove: wsEmitter<{ conversation_id: string; id: string }>('confirmation.remove'),
  },
  approval: {
    check: httpGet<{ approved: boolean }, { conversation_id: string; action: string; command_type?: string }>(
      (p) =>
        `/api/conversations/${p.conversation_id}/approvals/check?action=${encodeURIComponent(p.action)}${p.command_type ? `&command_type=${encodeURIComponent(p.command_type)}` : ''}`
    ),
  },
};

// ---------------------------------------------------------------------------
// CDP status / config types (used by application, stays IPC)
// ---------------------------------------------------------------------------

export interface ICdpStatus {
  enabled: boolean;
  port: number | null;
  startupEnabled: boolean;
  instances: Array<{
    pid: number;
    port: number;
    cwd: string;
    startTime: number;
  }>;
  configEnabled: boolean;
  isDevMode: boolean;
}

export interface ICdpConfig {
  enabled?: boolean;
  port?: number;
}

export interface IStartOnBootStatus {
  supported: boolean;
  enabled: boolean;
  isPackaged: boolean;
  platform: string;
}

/** Hardware acceleration / GPU recovery status — see process/utils/gpuRecovery */
export type IGpuOverride = 'force-on' | 'force-off';

export interface IGpuStatus {
  /** User-set override; null means follow auto-recovery */
  userOverride: IGpuOverride | null;
  /** Whether auto-recovery has disabled hardware acceleration after repeated crashes */
  autoDisabled: boolean;
  crashCount: number;
  lastCrashAt: number | null;
}

// ---------------------------------------------------------------------------
// Application — stays IPC (Electron-native)
// ---------------------------------------------------------------------------

export const application = {
  restart: bridge.buildProvider<void, void>('restart-app'),
  openDevTools: bridge.buildProvider<boolean, void>('open-dev-tools'),
  isDevToolsOpened: bridge.buildProvider<boolean, void>('is-dev-tools-opened'),
  systemInfo: bridge.buildProvider<
    { cacheDir: string; workDir: string; logDir: string; platform: string; arch: string },
    void
  >('app.system-info'),

  getPath: bridge.buildProvider<string, { name: 'desktop' | 'home' | 'downloads' }>('app.get-path'),
  // Electron-local: copies cache dir + persists to ProcessEnv, paired with restart.
  // The backend reads TOMNY_*_DIR env vars on boot, so it does not own this config.
  updateSystemInfo: bridge.buildProvider<void, { cacheDir: string; workDir: string }>('update-system-info'),
  getZoomFactor: bridge.buildProvider<number, void>('app.get-zoom-factor'),
  setZoomFactor: bridge.buildProvider<number, { factor: number }>('app.set-zoom-factor'),
  getCdpStatus: bridge.buildProvider<IBridgeResponse<ICdpStatus>, void>('app.get-cdp-status'),
  updateCdpConfig: bridge.buildProvider<IBridgeResponse<ICdpConfig>, Partial<ICdpConfig>>('app.update-cdp-config'),
  getStartOnBootStatus: bridge.buildProvider<IBridgeResponse<IStartOnBootStatus>, void>('app.get-start-on-boot-status'),
  setStartOnBoot: bridge.buildProvider<IBridgeResponse<IStartOnBootStatus>, { enabled: boolean }>(
    'app.set-start-on-boot'
  ),

  getGpuStatus: bridge.buildProvider<IBridgeResponse<IGpuStatus>, void>('app.get-gpu-status'),
  setGpuOverride: bridge.buildProvider<IBridgeResponse<IGpuStatus>, { override: IGpuOverride | null }>(
    'app.set-gpu-override'
  ),
  logStream: bridge.buildEmitter<{ level: 'log' | 'warn' | 'error'; tag: string; message: string; data?: unknown }>(
    'app.log-stream'
  ),
  devToolsStateChanged: bridge.buildEmitter<{ isOpen: boolean }>('app.devtools-state-changed'),
};

// ---------------------------------------------------------------------------
// Update — stays IPC (Electron-native auto-updater)
// ---------------------------------------------------------------------------

export const update = {
  open: bridge.buildEmitter<{ source?: 'menu' | 'about' }>('update.open'),
};

export const autoUpdate = {
  check: bridge.buildProvider<
    IBridgeResponse<{
      currentVersion: string;
      updateInfo?: { version: string; releaseDate?: string; releaseNotes?: string };
    }>,
    { includePrerelease?: boolean }
  >('auto-update.check'),
  download: bridge.buildProvider<IBridgeResponse, void>('auto-update.download'),
  quitAndInstall: bridge.buildProvider<void, void>('auto-update.quit-and-install'),
  status: bridge.buildEmitter<AutoUpdateStatus>('auto-update.status'),
};

// ---------------------------------------------------------------------------
// Star Office — native loopback monitor detection
// ---------------------------------------------------------------------------

export const starOffice = {
  detectUrl: bridge.buildProvider<
    { url: string | null },
    { preferredUrl?: string; force?: boolean; timeoutMs?: number }
  >('star-office.detect'),
};

// ---------------------------------------------------------------------------
// Dialog — stays IPC (native file picker)
// ---------------------------------------------------------------------------

export const dialog = {
  showOpen: bridge.buildProvider<
    string[] | undefined,
    | { defaultPath?: string; properties?: OpenDialogOptions['properties']; filters?: OpenDialogOptions['filters'] }
    | undefined
  >('show-open'),
};

// ---------------------------------------------------------------------------
// File System — routed to /api/fs/* and /api/skills/*
// ---------------------------------------------------------------------------

export const fs = {
  getFilesByDir: bridge.buildProvider<Array<IDirOrFile>, { dir: string; root: string }>('native-fs.get-files-by-dir'),
  listWorkspaceFiles: bridge.buildProvider<IWorkspaceFlatFile[], { root: string }>('native-fs.list-workspace-files'),
  getImageBase64: bridge.buildProvider<string | null, { path: string; workspace?: string }>('native-fs.image-base64'),
  fetchRemoteImage: bridge.buildProvider<string, { url: string }>('native-fs.fetch-remote-image'),
  readFile: bridge.buildProvider<string | null, { path: string; workspace?: string }>('native-fs.read'),
  attachmentQuickView: bridge.buildProvider<
    import('@/common/chat/attachmentQuickView').AttachmentQuickView,
    { attachment_id: string }
  >('native-fs.attachment-quick-view'),
  attachmentSelect: bridge.buildProvider<
    import('@/common/chat/attachmentQuickView').AttachmentQuickViewSelection[],
    Record<string, never>
  >('native-fs.attachment-select'),
  readFileBuffer: bridge.buildProvider<string | null, { path: string; workspace?: string }>('native-fs.read-buffer'),
  createTempFile: bridge.buildProvider<string, { file_name: string }>('native-fs.temp'),
  writeFile: bridge.buildProvider<boolean, { path: string; data: string }>('native-fs.write'),
  createZip: httpPost<
    boolean,
    {
      path: string;
      request_id?: string;
      files: Array<{
        name: string;
        content?: string | Uint8Array;
        source_path?: string;
      }>;
    }
  >('native-fs.zip'),
  cancelZip: bridge.buildProvider<boolean, { request_id: string }>('native-fs.zip-cancel'),
  getFileMetadata: bridge.buildProvider<IFileMetadata, { path: string; workspace?: string }>('native-fs.metadata'),
  copyFilesToWorkspace: bridge.buildProvider<
    { copied_files: string[]; failed_files?: Array<{ path: string; error: string }> },
    { file_paths: string[]; workspace: string; source_root?: string }
  >('native-fs.copy'),
  removeEntry: bridge.buildProvider<void, { path: string }>('native-fs.remove'),
  renameEntry: bridge.buildProvider<{ new_path: string }, { path: string; new_name: string }>('native-fs.rename'),
  readBuiltinRule: httpPost<string, { file_name: string }>('/api/skills/builtin-rule'),
  readBuiltinSkill: httpPost<string, { file_name: string }>('/api/skills/builtin-skill'),
  readAssistantRule: bridge.buildProvider<string, { assistant_id: string; locale?: string }>(
    'assistant-resource.read-rule'
  ),
  writeAssistantRule: bridge.buildProvider<boolean, { assistant_id: string; content: string; locale?: string }>(
    'assistant-resource.write-rule'
  ),
  deleteAssistantRule: bridge.buildProvider<boolean, { assistant_id: string }>('assistant-resource.delete-rule'),
  readAssistantSkill: bridge.buildProvider<string, { assistant_id: string; locale?: string }>(
    'assistant-resource.read-skill'
  ),
  writeAssistantSkill: bridge.buildProvider<boolean, { assistant_id: string; content: string; locale?: string }>(
    'assistant-resource.write-skill'
  ),
  deleteAssistantSkill: bridge.buildProvider<boolean, { assistant_id: string }>('assistant-resource.delete-skill'),
  listAvailableSkills: bridge.buildProvider<
    Array<{
      name: string;
      description: string;
      location: string;
      relative_location?: string;
      is_custom: boolean;
      source: 'builtin' | 'custom' | 'extension' | 'package';
            packageId?: string;
      displayName?: string;
      collectionId?: string;
      pluginPath?: string;
      connectionKey?: string;
    }>,
    void
  >('native-skills.list'),
  listBuiltinAutoSkills: stubProvider('listBuiltinAutoSkills', []),

  materializeSkillsForAgent: bridge.buildProvider<
    { skills: Array<{ name: string; source_path: string }> },
    { conversation_id: string; skills: string[] }
  >('native-skills.materialize'),
  readSkillInfo: bridge.buildProvider<{ name: string; description: string }, { skill_path: string }>(
    'native-skills.info'
  ),
  importSkill: bridge.buildProvider<{ skill_name: string }, { skill_path: string }>('native-skills.import'),
  scanForSkills: bridge.buildProvider<
    Array<{ name: string; description: string; path: string }>,
    { folder_path: string }
  >('native-skills.scan'),
  detectCommonSkillPaths: bridge.buildProvider<Array<{ name: string; path: string }>, void>(
    'native-skills.common-paths'
  ),
  detectAndCountExternalSkills: bridge.buildProvider<
    Array<{
      name: string;
      path: string;
      source: string;
      skills: Array<{ name: string; description: string; path: string }>;
    }>,
    void
  >('native-skills.detect-external'),
  importSkillWithSymlink: bridge.buildProvider<{ skill_name: string }, { skill_path: string }>(
    'native-skills.import-link'
  ),
  deleteSkill: bridge.buildProvider<void, { skill_name: string }>('native-skills.delete'),
  getSkillPaths: bridge.buildProvider<{ user_skills_dir: string; builtin_skills_dir: string }, void>(
    'native-skills.paths'
  ),
  getCustomExternalPaths: bridge.buildProvider<Array<{ name: string; path: string }>, void>(
    'native-skills.external-paths'
  ),
  addCustomExternalPath: bridge.buildProvider<void, { name: string; path: string }>('native-skills.external-add'),
  removeCustomExternalPath: bridge.buildProvider<void, { path: string }>('native-skills.external-remove'),
  enableSkillsMarket: httpPost<void, void>('/api/skills/market/enable'),
  disableSkillsMarket: httpPost<void, void>('/api/skills/market/disable'),
};

// ---------------------------------------------------------------------------
// Speech to Text — routed to backend
// ---------------------------------------------------------------------------

export const speechToText = {
  transcribe: bridge.buildProvider<SpeechToTextResult, SpeechToTextRequest>('speech.transcribe'),
};

// ---------------------------------------------------------------------------
// File Watch — routed to /api/fs/watch/*
// ---------------------------------------------------------------------------

export const fileWatch = {
  startWatch: bridge.buildProvider<void, { file_path: string }>('native-fs.watch-start'),
  stopWatch: bridge.buildProvider<void, { file_path: string }>('native-fs.watch-stop'),
  stopAllWatches: bridge.buildProvider<void, void>('native-fs.watch-stop-all'),
  fileChanged: bridge.buildEmitter<{ file_path: string; event_type: string }>('fileWatch.fileChanged'),
};

// Workspace Office file watch
export const workspaceOfficeWatch = {
  start: bridge.buildProvider<void, { workspace: string }>('native-fs.office-watch-start'),
  stop: bridge.buildProvider<void, { workspace: string }>('native-fs.office-watch-stop'),
  fileAdded: bridge.buildEmitter<{ file_path: string; workspace: string }>('workspaceOfficeWatch.fileAdded'),
};

// File streaming updates (real-time content push when agent writes)
export const fileStream = {
  contentUpdate: wsEmitter<{
    file_path: string;
    content: string;
    workspace: string;
    relative_path: string;
    operation: 'write' | 'delete';
  }>('fileStream.contentUpdate'),
};

// File snapshot providers
export const fileSnapshot = {
  init: bridge.buildProvider<import('@/common/types/platform/fileSnapshot').SnapshotInfo, { workspace: string }>(
    'native-snapshot.init'
  ),
  compare: bridge.buildProvider<import('@/common/types/platform/fileSnapshot').CompareResult, { workspace: string }>(
    'native-snapshot.compare'
  ),
  getBaselineContent: bridge.buildProvider<string | null, { workspace: string; file_path: string }>(
    'native-snapshot.baseline'
  ),
  getInfo: bridge.buildProvider<import('@/common/types/platform/fileSnapshot').SnapshotInfo, { workspace: string }>(
    'native-snapshot.info'
  ),
  dispose: bridge.buildProvider<void, { workspace: string }>('native-snapshot.dispose'),
  stageFile: bridge.buildProvider<void, { workspace: string; file_path: string }>('native-snapshot.stage'),
  stageAll: bridge.buildProvider<void, { workspace: string }>('native-snapshot.stage-all'),
  unstageFile: bridge.buildProvider<void, { workspace: string; file_path: string }>('native-snapshot.unstage'),
  unstageAll: bridge.buildProvider<void, { workspace: string }>('native-snapshot.unstage-all'),
  discardFile: bridge.buildProvider<
    void,
    {
      workspace: string;
      file_path: string;
      operation: import('@/common/types/platform/fileSnapshot').FileChangeOperation;
    }
  >('native-snapshot.discard'),
  resetFile: bridge.buildProvider<
    void,
    {
      workspace: string;
      file_path: string;
      operation: import('@/common/types/platform/fileSnapshot').FileChangeOperation;
    }
  >('native-snapshot.reset'),
  getBranches: bridge.buildProvider<string[], { workspace: string }>('native-snapshot.branches'),
};

// ---------------------------------------------------------------------------
// Google Auth — stubbed (Electron-native OAuth flow)
// ---------------------------------------------------------------------------

export const googleAuth = {
  status: stubProvider<IBridgeResponse<{ account: string }>, { proxy?: string }>('googleAuth.status', {
    success: false,
    msg: 'Google Auth not available in backend mode',
  }),
};

// ---------------------------------------------------------------------------
// Google subscription status (Google OAuth provider path, used by tomnyagentic)
// ---------------------------------------------------------------------------

export const google = {
  subscriptionStatus: httpGet<
    { isSubscriber: boolean; tier?: string; lastChecked: number; message?: string },
    { proxy?: string }
  >('/api/google/subscription-status'),
};

// ---------------------------------------------------------------------------
// Bedrock connection test
// ---------------------------------------------------------------------------

export const bedrock = {
  testConnection: httpPost<
    { msg?: string },
    {
      bedrock_config: {
        auth_method: 'accessKey' | 'profile';
        region: string;
        access_key_id?: string;
        secret_access_key?: string;
        profile?: string;
      };
    }
  >('/api/bedrock/test-connection'),
};

// ---------------------------------------------------------------------------
// Mode (Provider management) — native Tomny provider store
// ---------------------------------------------------------------------------

export const mode = providerChannels;
/** Main-owned provider OAuth controls; tokens never cross this bridge. */
export const providerOAuth = providerOAuthChannels;

/** Account-bound gateway consumer credentials; plaintext is returned only on issue. */
export const modelConsumers = modelConsumerChannels;

// ---------------------------------------------------------------------------
// Personal Context — native Core profile plus opaque multi-variable secret sets
// ---------------------------------------------------------------------------

export type PersonalSecretVariableInput = { name: string; value: string };
export type PersonalSecretSetSaveRequest = {
  handle?: string;
  name: string;
  note?: string;
  /** Exact browser hostnames; required only when `browser` is a destination. Normalized and validated in Main. */
  targets: string[];
  /** Where the app may type this set. Absent keeps the original web-form-plus-firewall binding. */
  destinations?: SecretDestinationId[];
  variables: PersonalSecretVariableInput[];
};

export type PersonalLearningProposeRequest = {
  collection: PersonalLearningRecord['collection'];
  fact: ContextFact;
  explanation: string;
  provenance: string;
  causal: PersonalLearningCausalChain;
};

export type PersonalLearningRecordIdRequest = { recordId: string };

/** Explicit user action only; Main validates the exact one-field request. */
export type PersonalLearningControlRequest = { paused: boolean };

export type PersonalLearningCorrectRequest = PersonalLearningRecordIdRequest & {
  fact: ContextFact;
  explanation: string;
  causal: PersonalLearningCausalChain;
};

export type PersonalLearningOutcomeRequest = PersonalLearningRecordIdRequest & {
  outcome: 'helpful' | 'not_helpful';
};

/** Export intentionally excludes every secret handle and vault reference. */
export type PersonalContextExport = Omit<PersonalContext, 'secretReferences'>;

export const personal = {
  get: bridge.buildProvider<PersonalContext, void>('personal-context.get'),
  save: bridge.buildProvider<PersonalContext, { profile: PersonalContext }>('personal-context.save'),
  setLearningPaused: bridge.buildProvider<PersonalLearningControl, PersonalLearningControlRequest>(
    'personal-context.learning.set-paused'
  ),
  proposeLearning: bridge.buildProvider<PersonalLearningRecord, PersonalLearningProposeRequest>(
    'personal-context.learning.propose'
  ),
  confirmLearning: bridge.buildProvider<boolean, PersonalLearningRecordIdRequest>('personal-context.learning.confirm'),
  rejectLearning: bridge.buildProvider<boolean, PersonalLearningRecordIdRequest>('personal-context.learning.reject'),
  correctLearning: bridge.buildProvider<boolean, PersonalLearningCorrectRequest>('personal-context.learning.correct'),
  recordLearningOutcome: bridge.buildProvider<boolean, PersonalLearningOutcomeRequest>(
    'personal-context.learning.outcome'
  ),
  forgetLearning: bridge.buildProvider<boolean, PersonalLearningRecordIdRequest>('personal-context.learning.forget'),
  deleteLearning: bridge.buildProvider<boolean, PersonalLearningRecordIdRequest>('personal-context.learning.delete'),
  exportLearning: bridge.buildProvider<PersonalContextExport, void>('personal-context.learning.export'),
  listSecrets: bridge.buildProvider<SecretDescriptor[], void>('personal-secrets.list'),
  saveSecretSet: bridge.buildProvider<SecretDescriptor, PersonalSecretSetSaveRequest>('personal-secrets.save'),
  removeSecretSet: bridge.buildProvider<boolean, { handle: string }>('personal-secrets.remove'),
};

// ---------------------------------------------------------------------------
// Core CLI model discovery — Electron Main probes real native ACP sessions.
// Provider-configured API model lists must never be used for a CLI model picker.
// ---------------------------------------------------------------------------

export type CodexNativeAccountView = {
  status: 'unavailable' | 'signed-out' | 'pending' | 'connected' | 'other-account';
  identity?: string;
  plan?: string;
  models?: Array<{key:string; label:string}>;
  windows?: Array<{kind:string; usedPercent:number; minutes?:number}>;
};
export const codexNativeAccount = bridge.buildProvider<CodexNativeAccountView, { action: 'read' | 'connect' | 'cancel' }>('experimental-core.codex-native-account');

export const coreCliModels = {
  listTargets: bridge.buildProvider<Array<{ id: string; available: boolean; kind: string }>, void>(
    'experimental-core.list-targets'
  ),
  listModels: bridge.buildProvider<
    Array<{ key: string; modelId: string; label: string; isDefault: boolean }>,
        { targetId: string; workspace: string; refresh?: boolean }
  >('experimental-core.list-models'),
};

// ---------------------------------------------------------------------------
// ACP Conversation — native Tomny agent catalog and durable session contract
// ---------------------------------------------------------------------------

export const acpConversation = {
  sendMessage: conversation.sendMessage,
  responseStream: conversation.responseStream,
  ...agentChannels,
  ...sessionChannels,
};

// ---------------------------------------------------------------------------
// MCP Service — catalog CRUD is owned by the Electron Main process. Advanced
// discovery/OAuth probes remain adapter operations until their native drivers
// are available.
// ---------------------------------------------------------------------------

export const mcpService = {
  listServers: bridge.buildProvider<IMcpServer[], void>('mcp-registry.list'),
  listExtensionServers: bridge.buildProvider<IMcpServer[], void>('mcp-registry.extension-list'),
  createServer: bridge.buildProvider<
    IMcpServer,
        Pick<IMcpServer, 'name' | 'description' | 'transport' | 'original_json' | 'builtin'> & { enabled?: boolean }
  >('mcp-registry.create'),
  importServers: bridge.buildProvider<
    IMcpServer[],
    { servers: Array<Pick<IMcpServer, 'name' | 'description' | 'transport' | 'original_json' | 'builtin'>> }
  >('mcp-registry.import'),
  updateServer: bridge.buildProvider<
    IMcpServer,
    {
      id: string;
      data: Partial<Pick<IMcpServer, 'name' | 'description' | 'transport' | 'original_json' | 'builtin'>>;
    }
  >('mcp-registry.update'),
  deleteServer: bridge.buildProvider<void, { id: string }>('mcp-registry.remove'),
  toggleServer: bridge.buildProvider<IMcpServer, { id: string }>('mcp-registry.toggle'),
  batchImportServers: bridge.buildProvider<
    IMcpServer[],
    { servers: Array<Partial<IMcpServer> & Pick<IMcpServer, 'name' | 'transport'>> }
  >('mcp-registry.import'),
  getAgentMcpConfigs: bridge.buildProvider<
    Array<{
      source: string;
      servers: Array<
        IMcpServer & {
          importable: boolean;
          import_skip_reason?: string;
        }
      >;
    }>,
    Array<{ agent_type: string; backend?: string; name: string; cli_path?: string }>
  >('native-mcp.agent-configs'),
  testMcpConnection: bridge.buildProvider<
    {
      success: boolean;
      tools?: Array<{
        name: string;
        description?: string;
        input_schema?: unknown;
        _meta?: Record<string, unknown>;
      }>;
      error?: string;
      needsAuth?: boolean;
      authMethod?: 'oauth' | 'basic';
      wwwAuthenticate?: string;
    },
    IMcpServer
  >('native-mcp.test'),
  checkOAuthStatus: bridge.buildProvider<{ authenticated: boolean }, { server_url: string }>('native-mcp.oauth-status'),
  loginMcpOAuth: bridge.buildProvider<{ success: boolean; error?: string }, { server_url: string; googleClient?: import('@/common/integrations/connectorCatalog').GoogleWorkspaceClient; googleAccess?:import('@/common/integrations/connectorCatalog').GoogleWorkspaceAccess }>(
    'native-mcp.oauth-login'
  ),
    cancelMcpOAuth: bridge.buildProvider<{cancelled:boolean}, {server_url:string}>('native-mcp.oauth-cancel'),
  logoutMcpOAuth: bridge.buildProvider<void, { server_url: string }>('native-mcp.oauth-logout'),
  getAuthenticatedServers: bridge.buildProvider<string[], void>('native-mcp.oauth-authenticated'),
};

export const openclawConversation = {
  sendMessage: conversation.sendMessage,
  responseStream: conversation.responseStream,
  getRuntime: sessionChannels.getOpenClawRuntime,
};

// ---------------------------------------------------------------------------
// Remote Agent — routed to /api/remote-agents/*
// ---------------------------------------------------------------------------

export const remoteAgent = {
  list: httpGet<import('@/common/types/agent/remoteAgentTypes').RemoteAgentConfig[], void>('/api/remote-agents'),
  get: httpGet<import('@/common/types/agent/remoteAgentTypes').RemoteAgentConfig | null, { id: string }>(
    (p) => `/api/remote-agents/${p.id}`
  ),
  create: httpPost<
    import('@/common/types/agent/remoteAgentTypes').RemoteAgentConfig,
    import('@/common/types/agent/remoteAgentTypes').RemoteAgentInput
  >('/api/remote-agents'),
  update: httpPut<
    boolean,
    { id: string; updates: Partial<import('@/common/types/agent/remoteAgentTypes').RemoteAgentInput> }
  >(
    (p) => `/api/remote-agents/${p.id}`,
    (p) => p.updates
  ),
  delete: httpDelete<boolean, { id: string }>((p) => `/api/remote-agents/${p.id}`),
  testConnection: httpPost<
    { success: boolean; error?: string },
    { url: string; auth_type: string; auth_token?: string; allow_insecure?: boolean }
  >('/api/remote-agents/test-connection'),
  handshake: httpPost<{ status: 'ok' | 'pending_approval' | 'error'; error?: string }, { id: string }>(
    (p) => `/api/remote-agents/${p.id}/handshake`
  ),
};

// ---------------------------------------------------------------------------
// Database — routed to conversation/message endpoints
// ---------------------------------------------------------------------------

export type PaginatedResult<T> = {
  items: T[];
  total: number;
  has_more: boolean;
};

export const database = {
  getConversationMessages: bridge.buildProvider<
    PaginatedResult<import('@/common/chat/chatLib').TMessage> & { revision?: number; unchanged?: boolean },
    {
      conversation_id: string;
      page?: number;
      page_size?: number;
      order?: string;
      content_mode?: 'compact' | 'full';
      /** Revision the caller already holds; when it matches, the reply is { unchanged: true } with no items. */
      known_revision?: number;
    }
  >('conversation.native.history'),
  getConversationMessage: bridge.buildProvider<
    import('@/common/chat/chatLib').TMessage,
    { conversation_id: string; message_id: string }
  >('conversation.native.message'),
  getUserConversations: bridge.buildProvider<
    PaginatedResult<import('@/common/config/storage').TChatConversation>,
    { cursor?: string; limit?: number }
  >('conversation.native.list'),
  searchConversationMessages: withResponseMap(
    httpGet<PaginatedResult<ApiMessageSearchItem>, { keyword: string; page?: number; page_size?: number }>(
      (p) =>
        `/api/messages/search?keyword=${encodeURIComponent(p.keyword)}&page=${p.page ?? 1}&page_size=${p.page_size ?? 50}`
    ),
    fromApiSearchResult
  ),
};

// ---------------------------------------------------------------------------
// Preview History — Tomny native atomic snapshot store
// ---------------------------------------------------------------------------

export const previewHistory = {
  list: bridge.buildProvider<PreviewSnapshotInfo[], { target: PreviewHistoryTarget }>('preview-history.list'),

  save: bridge.buildProvider<PreviewSnapshotInfo, { target: PreviewHistoryTarget; content: string }>(
    'preview-history.save'
  ),

  getContent: bridge.buildProvider<
    { snapshot: PreviewSnapshotInfo; content: string } | null,
    { target: PreviewHistoryTarget; snapshot_id: string }
  >('preview-history.get-content'),
};

// Preview panel
export const preview = {
  open: wsEmitter<{
    content: string;
    content_type: import('../types/office/preview').PreviewContentType;
    metadata?: {
      title?: string;
      file_name?: string;
    };
  }>('preview.open'),
};

// ---------------------------------------------------------------------------
// Document conversion
// ---------------------------------------------------------------------------

export const document = {
  convert: httpPost<
    import('../types/office/conversion').DocumentConversionResponse,
    import('../types/office/conversion').DocumentConversionRequest
  >('/api/document/convert'),
};

// ---------------------------------------------------------------------------
// Office Previews — routed to /api/*-preview/*
// ---------------------------------------------------------------------------

export const pptPreview = {
  start: httpPost<{ url: string; error?: string }, { file_path: string; workspace?: string }>('/api/ppt-preview/start'),
  stop: httpPost<void, { file_path: string }>('/api/ppt-preview/stop'),
  status: wsEmitter<{ state: 'starting' | 'installing' | 'ready' | 'error'; message?: string }>('ppt-preview.status'),
};

export const wordPreview = {
  start: httpPost<{ url: string; error?: string }, { file_path: string; workspace?: string }>(
    '/api/word-preview/start'
  ),
  stop: httpPost<void, { file_path: string }>('/api/word-preview/stop'),
  status: wsEmitter<{ state: 'starting' | 'installing' | 'ready' | 'error'; message?: string }>('word-preview.status'),
};

export const excelPreview = {
  start: httpPost<{ url: string; error?: string }, { file_path: string; workspace?: string }>(
    '/api/excel-preview/start'
  ),
  stop: httpPost<void, { file_path: string }>('/api/excel-preview/stop'),
  status: wsEmitter<{ state: 'starting' | 'installing' | 'ready' | 'error'; message?: string }>('excel-preview.status'),
};

// ---------------------------------------------------------------------------
// Deep Link — stays IPC (Electron protocol handler)
// ---------------------------------------------------------------------------

export const deepLink = {
  received: bridge.buildEmitter<{
    action: string;
    params: Record<string, string>;
  }>('deep-link.received'),
};

// ---------------------------------------------------------------------------
// Window Controls — stays IPC (Electron-native)
// ---------------------------------------------------------------------------

export const windowControls = {
  minimize: bridge.buildProvider<void, void>('window-controls:minimize'),
  maximize: bridge.buildProvider<void, void>('window-controls:maximize'),
  unmaximize: bridge.buildProvider<void, void>('window-controls:unmaximize'),
  close: bridge.buildProvider<void, void>('window-controls:close'),

  restart: bridge.buildProvider<void, void>('window-controls:restart'),
  isMaximized: bridge.buildProvider<boolean, void>('window-controls:is-maximized'),
  maximizedChanged: bridge.buildEmitter<{ is_maximized: boolean }>('window-controls:maximized-changed'),
};

// ---------------------------------------------------------------------------
// System Settings — typed Electron IPC backed by ProcessConfig
// ---------------------------------------------------------------------------

export type YoutubeVideoPreview = { id: string; title: string; channel: string; duration?: string; thumbnail?: string };
const buildActionProvider = <Result, Action>(key: string) => {
  const channel = bridge.buildProvider<Result, unknown>(key);
  return {
    invoke: (action: Action): Promise<Result> => channel.invoke(action),
    provider: (handler: (action: Action) => Promise<Result>): void =>
      channel.provider((action) => handler(action as Action)),
  };
};
export const systemSettings = {
  searchYoutubeVideos: bridge.buildProvider<YoutubeVideoPreview[], { query: string }>('system-settings:search-youtube-videos'),
            getComponentSetup: bridge.buildProvider<import('@/common/types/platform/componentSetup').ComponentSetupSnapshot, void>('system-settings:get-component-setup'),
  localModelLibrary: buildActionProvider<import('@/common/config/localModelLibrary').LocalModelLibrary, import('@/common/config/localModelLibrary').LocalModelLibraryAction>('system-settings:local-model-library'),
    changeOptionalChromium: bridge.buildProvider<void, { action: 'install' | 'remove' }>('system-settings:change-optional-chromium'),
  startOptionalAiSetup: bridge.buildProvider<void, { component: 'laya' | 'stt' }>('system-settings:start-optional-ai-setup'),
  pullSetupOllamaModel: bridge.buildProvider<void, { model: import('@/common/types/platform/componentSetup').SetupOllamaModel }>('system-settings:pull-setup-ollama-model'),
  cancelSetupOllamaPull: bridge.buildProvider<void, void>('system-settings:cancel-setup-ollama-pull'),

  getBackgroundSleepMetrics: bridge.buildProvider<import('@/common/types/platform/backgroundSleep').BackgroundSleepMetrics, void>('system-settings:get-background-sleep-metrics'),
  getCloseToTray: bridge.buildProvider<boolean, void>('system-settings:get-close-to-tray'),
    appGuideChanged: bridge.buildEmitter<import('@/common/config/settingsGuideRegistry').AppGuide|null>('system-settings:app-guide-changed'),
  /** Main-process App Control writes a vetted config key and broadcasts the new value to renderer caches. */
  appControlSettingsChanged: bridge.buildEmitter<{ key: string; value: unknown; removed?: boolean }>('system-settings:app-control-settings-changed'),
  // buildEmitter's conditional distributes over boolean (emit param collapses to never); pin the real boolean payload type.
  closeToTrayChanged: bridge.buildEmitter<boolean>('system-settings:close-to-tray-changed') as {
    on(callback: (enabled: boolean) => void): () => void;
    emit(enabled: boolean): void;
  },
  appGuideReport: bridge.buildProvider<void,import('@/common/config/settingsGuideRegistry').GuideReport>('system-settings:app-guide-report'),
  setCloseToTray: bridge.buildProvider<void, { enabled: boolean }>('system-settings:set-close-to-tray'),
  getNotificationEnabled: bridge.buildProvider<boolean, void>('system-settings:get-notification-enabled'),
  setNotificationEnabled: bridge.buildProvider<void, { enabled: boolean }>('system-settings:set-notification-enabled'),
  getCronNotificationEnabled: bridge.buildProvider<boolean, void>('system-settings:get-cron-notification-enabled'),
  setCronNotificationEnabled: bridge.buildProvider<void, { enabled: boolean }>(
    'system-settings:set-cron-notification-enabled'
  ),
  getKeepAwake: bridge.buildProvider<boolean, void>('system-settings:get-keep-awake'),
  setKeepAwake: bridge.buildProvider<void, { enabled: boolean }>('system-settings:set-keep-awake'),
  changeLanguage: bridge.buildProvider<void, { language: string }>('system-settings:change-language'),
  languageChanged: bridge.buildEmitter<{ language: string }>('system-settings:language-changed'),
  getSaveUploadToWorkspace: bridge.buildProvider<boolean, void>('system-settings:get-save-upload-to-workspace'),
  setSaveUploadToWorkspace: bridge.buildProvider<void, { enabled: boolean }>(
    'system-settings:set-save-upload-to-workspace'
  ),
  getAutoPreviewOfficeFiles: bridge.buildProvider<boolean, void>('system-settings:get-auto-preview-office-files'),
  setAutoPreviewOfficeFiles: bridge.buildProvider<void, { enabled: boolean }>(
    'system-settings:set-auto-preview-office-files'
  ),
  getPromptTimeout: bridge.buildProvider<number, void>('system-settings:get-prompt-timeout'),
  setPromptTimeout: bridge.buildProvider<void, { seconds: number }>('system-settings:set-prompt-timeout'),
  getAgentIdleTimeout: bridge.buildProvider<number, void>('system-settings:get-agent-idle-timeout'),
  setAgentIdleTimeout: bridge.buildProvider<void, { minutes: number }>('system-settings:set-agent-idle-timeout'),
  getPetEnabled: bridge.buildProvider<boolean, void>('system-settings:get-pet-enabled'),
  setPetEnabled: bridge.buildProvider<void, { enabled: boolean }>('system-settings:set-pet-enabled'),
  getPetSize: bridge.buildProvider<number, void>('system-settings:get-pet-size'),
  setPetSize: bridge.buildProvider<void, { size: number }>('system-settings:set-pet-size'),
  getPetDnd: bridge.buildProvider<boolean, void>('system-settings:get-pet-dnd'),
  setPetDnd: bridge.buildProvider<void, { dnd: boolean }>('system-settings:set-pet-dnd'),
  getPetConfirmEnabled: bridge.buildProvider<boolean, void>('system-settings:get-pet-confirm-enabled'),
  setPetConfirmEnabled: bridge.buildProvider<void, { enabled: boolean }>('system-settings:set-pet-confirm-enabled'),
  getClientConfig: bridge.buildProvider<Record<string, unknown>, void>('system-settings:get-client-config'),
  setClientConfig: bridge.buildProvider<void, { key: string; value: unknown }>('system-settings:set-client-config'),
  removeClientConfig: bridge.buildProvider<void, { key: string }>('system-settings:remove-client-config'),
  setBatchClientConfig: bridge.buildProvider<void, { entries: Record<string, unknown> }>(
    'system-settings:set-batch-client-config'
  ),
  /** Resolved folder for new chats without a chosen workspace (remembered, configured, or built-in). */
  getDefaultWorkspace: bridge.buildProvider<import('@/common/config/storage').DefaultWorkspaceStatus, void>(
    'system-settings:get-default-workspace'
  ),
  /** Sets the Settings default folder; `path: null` returns to the built-in folder. */
  setDefaultWorkspace: bridge.buildProvider<
    import('@/common/config/storage').DefaultWorkspaceStatus,
    { path: string | null }
  >('system-settings:set-default-workspace'),
  /** Records the workspace the user attached for a new chat. Ignored when it is not an existing folder. */
  rememberLastUsedWorkspace: bridge.buildProvider<void, { path: string }>(
    'system-settings:remember-last-used-workspace'
  ),
  /** Forgets the remembered workspace, or only `path` when it matches. */
  forgetRememberedWorkspace: bridge.buildProvider<void, { path?: string }>(
    'system-settings:forget-remembered-workspace'
  ),
  defaultWorkspaceChanged: bridge.buildEmitter<import('@/common/config/storage').DefaultWorkspaceStatus>(
    'system-settings:default-workspace-changed'
  ),
};

// ---------------------------------------------------------------------------
// Local narration voice — typed Electron IPC backed by the on-device worker
// ---------------------------------------------------------------------------

export const localTts = {
  getStatus: bridge.buildProvider<LocalTtsStatus, void>('local-tts:get-status'),
  install: bridge.buildProvider<void, { engine: LocalTtsEngine }>('local-tts:install'),
  cancelInstall: bridge.buildProvider<void, { engine: LocalTtsEngine }>('local-tts:cancel-install'),
  remove: bridge.buildProvider<void, { engine: LocalTtsEngine }>('local-tts:remove'),
  synthesize: bridge.buildProvider<LocalTtsSynthesisResult, LocalTtsSynthesizeRequest>('local-tts:synthesize'),
  setConfig: bridge.buildProvider<LocalTtsConfig, Partial<LocalTtsConfig>>('local-tts:set-config'),
  changed: bridge.buildEmitter<LocalTtsStatus>('local-tts:changed'),
};

// ---------------------------------------------------------------------------
// ---------------------------------------------------------------------------
// Rich block export — native Save dialog + motion capture
// ---------------------------------------------------------------------------

export type RichUiExportRect = { x: number; y: number; width: number; height: number };

export type RichUiExportFrame = { text?: string; durationSec?: number };

export type RichUiExportFinishParams = {
  sessionId: string;
  frames: RichUiExportFrame[];
  language?: string;
  label?: string;
};

export const richUiExport = {
  sceneBegin:bridge.buildProvider<{sessionId:string|null},{settings:import('../scene3d/sceneVideo').SceneVideoSettings;label:string}>('rich-ui-export:scene-begin'),
  sceneFrame:bridge.buildProvider<{frame:number},{sessionId:string;index:number;png:string}>('rich-ui-export:scene-frame'),
  sceneFinish:bridge.buildProvider<{saved:boolean;filePath?:string},{sessionId:string}>('rich-ui-export:scene-finish'),
  sceneCancel:bridge.buildProvider<void,{sessionId:string}>('rich-ui-export:scene-cancel'),
  saveHtml: bridge.buildProvider<{ saved: boolean; filePath?: string }, { html: string; label?: string }>(
    'rich-ui-export:save-html'
  ),
  begin: bridge.buildProvider<{ sessionId: string }, { rect: RichUiExportRect }>('rich-ui-export:begin'),
  frame: bridge.buildProvider<{ frame: number }, { sessionId: string }>('rich-ui-export:frame'),
  finish: bridge.buildProvider<{ saved: boolean; filePath?: string }, RichUiExportFinishParams>('rich-ui-export:finish'),
  cancel: bridge.buildProvider<void, { sessionId: string }>('rich-ui-export:cancel'),
};

// ---------------------------------------------------------------------------
// 3D scene assets — Main-verified pack files over an opaque loopback origin
// ---------------------------------------------------------------------------

export type SceneAssetDownloadProgress = {phase:'loading'|'download'|'verify'|'ready'|'error';loaded:number;total:number|null;completed:number;count:number};
export type SceneAssetResolveResult = {
  assets: Array<{ id: string; url: string; bytes: number; triangles: number;reference?:import('@/common/scene3d/catalog').SceneAssetEntry['reference'] }>;
  error?:string;
};

export type SceneAssetPackStatusDto = {
  id: string;
  version: string;
  title: string;
  bytes: number;
  cached: boolean;
  cachedAssets: number;
};

export type SceneAssetStatusResult = {
  totalBytes: number;
  entryCount: number;
  quotaBytes: number;
  packs: SceneAssetPackStatusDto[];
};

export type SceneAssetPrefetchResult = {
  prefetched: string[];
};

export const sceneAsset = {
  hdriResolve:bridge.buildProvider<import('../scene3d/hdriCatalog').HdriResult,{requestId:string;profile:string;resolution:'1k'|'2k'}>('scene-asset:hdri-resolve'),
  hdriProgress:bridge.buildProvider<import('../scene3d/hdriCatalog').HdriStatus|null,{requestId:string}>('scene-asset:hdri-progress'),
  hdriRelease:bridge.buildProvider<void,{requestId:string}>('scene-asset:hdri-release'),
    resolve: bridge.buildProvider<SceneAssetResolveResult, { assetIds: string[];requestId?:string }>('scene-asset:resolve'),
  progress: bridge.buildProvider<SceneAssetDownloadProgress|null,{requestId:string}>('scene-asset:progress'),
  release: bridge.buildProvider<void,{requestId:string}>('scene-asset:release'),
  status: bridge.buildProvider<SceneAssetStatusResult, void>('scene-asset:status'),
  prefetch: bridge.buildProvider<SceneAssetPrefetchResult, { assetIds: string[] }>('scene-asset:prefetch'),
};
// Notification — stays IPC (Electron-native Notification API)
// ---------------------------------------------------------------------------

export type INotificationOptions = {
  title: string;
  body: string;
  icon?: string;
  conversation_id?: string;
};

export const notification = {
  show: bridge.buildProvider<void, INotificationOptions>('notification.show'),
  clicked: bridge.buildEmitter<{ conversation_id?: string }>('notification.clicked'),
};

// ---------------------------------------------------------------------------
// Omni External MCP Gateway — stays IPC (Electron-native: the gateway is a
// loopback HTTP+SSE server that runs in the main process so external AI hosts
// like Claude Desktop or Cursor can call our IDE tools without leaving the
// machine). The renderer Settings panel uses this surface to toggle enable,
// rotate the bearer token, pick a workspace folder, etc.
// ---------------------------------------------------------------------------

export type OmniGatewayStatusDto = {
  enabled: boolean;
  running: boolean;
  port: number;
  rootPath?: string;
  allowDangerous: boolean;
  /** Loopback SSE URL — local clients only (Cloudflare Quick Tunnel can't proxy SSE). */
  ideSseUrl?: string;
  /** Loopback Streamable HTTP URL — local + tunnel-safe. */
  ideMcpUrl?: string;
  hasToken: boolean;
  tokenCreatedAt?: number;
  tokenLastRotatedAt?: number;
  /** External Test Mode (public tunnel) snapshot. */
  externalMode?: {
    enabled: boolean;
    running: boolean;
    tunnelUrl?: string;
    mcpUrl?: string;
    tokenExpiresAt?: number;
    debugTokenCount: number;
  };
  /** Multi-mode auth snapshot for the Web Access plane. */
  auth?: {
    mode: OmniAuthMode;
    sessionTtlMs: number;
    toolPermissions: OmniToolPermissions;
    oauthClients: OmniOAuthClientSummary[];
    oauthMetadataUrl?: string;
  };
  /**
   * Remote Access (Quick vs Setup) snapshot. `quick*` reflect the live Quick
   * Tunnel (empty until it starts); `stable*` are the user-saved persistent
   * URLs from Setup mode.
   */
  remote?: {
    mode: RemoteAccessMode;
    quickMcpBaseUrl?: string;
    quickWebuiBaseUrl?: string;
    stableMcpBaseUrl?: string;
    stableWebuiBaseUrl?: string;
  };
  lastError?: string;
};

export type OmniGatewayConfigPatch = {
  enabled?: boolean;
  port?: number;
  rootPath?: string;
  allowDangerous?: boolean;
};

export const omniGateway = {
    getStatus: bridge.buildProvider<OmniGatewayStatusDto, void>('omni-gateway.get-status'),
  openMonitor: bridge.buildProvider<void, void>('omni-gateway.open-monitor'),
  applyConfig: bridge.buildProvider<OmniGatewayStatusDto, OmniGatewayConfigPatch>('omni-gateway.apply-config'),
  rotateToken: bridge.buildProvider<{ token: string; status: OmniGatewayStatusDto }, void>('omni-gateway.rotate-token'),
  revealToken: bridge.buildProvider<string | undefined, void>('omni-gateway.reveal-token'),
  enableWebAccess: bridge.buildProvider<{ token?: string; status: OmniGatewayStatusDto }, void>(
    'omni-gateway.enable-web-access'
  ),
  disableWebAccess: bridge.buildProvider<OmniGatewayStatusDto, void>('omni-gateway.disable-web-access'),
  createDebugAccess: bridge.buildProvider<
    {
      token: string;
      expiresAt: number;
      healthUrl: string;
      bootstrapUrl: string;
      status: OmniGatewayStatusDto;
    },
    void
  >('omni-gateway.create-debug-access'),
  revokeDebugAccess: bridge.buildProvider<OmniGatewayStatusDto, void>('omni-gateway.revoke-debug-access'),
  /**
   * Live progress events emitted while Web Access is starting up or shutting
   * down. The Settings panel subscribes to this to replace its opaque spinner
   * with per-phase text (checking cloudflared / installing / waiting URL / …).
   */
  progress: bridge.buildEmitter<OmniGatewayProgressEvent>('omni-gateway.progress'),
  /**
   * Last progress event the Main process emitted, cached so a Settings panel
   * that mounts AFTER a phase fired (e.g. the user navigated away during the
   * slow tunnel startup and came back) can re-seed its strip immediately
   * instead of showing nothing until the next live event. Returns `undefined`
   * when nothing has happened yet.
   */
  getProgress: bridge.buildProvider<OmniGatewayProgressEvent | undefined, void>('omni-gateway.get-progress'),
  /** Set the Web Access auth mode (bearer | oauth | none | mixed). */
  setAuthMode: bridge.buildProvider<OmniGatewayStatusDto, { mode: OmniAuthMode }>('omni-gateway.set-auth-mode'),
  /** Set the idle session TTL (ms). */
  setSessionTtl: bridge.buildProvider<OmniGatewayStatusDto, { ttlMs: number }>('omni-gateway.set-session-ttl'),
  /**
   * Set or clear a per-tool permission override. `allowed: null` removes the
   * override so the tool follows the default policy.
   */
  setToolPermission: bridge.buildProvider<OmniGatewayStatusDto, { toolName: string; allowed: boolean | null }>(
    'omni-gateway.set-tool-permission'
  ),
  /** List registered OAuth clients (secret-free summaries). */
  listOAuthClients: bridge.buildProvider<OmniOAuthClientSummary[], void>('omni-gateway.list-oauth-clients'),
  /** Revoke an OAuth client and all of its tokens. */
  revokeOAuthClient: bridge.buildProvider<OmniGatewayStatusDto, { clientId: string }>(
    'omni-gateway.revoke-oauth-client'
  ),
  /**
   * Patch the Remote Access display preferences (Quick vs Setup mode and the
   * user-provided stable URLs). Display-only: never starts/stops the tunnel.
   */
  setRemoteAccess: bridge.buildProvider<
    OmniGatewayStatusDto,
    { mode?: RemoteAccessMode; stableMcpBaseUrl?: string | null; stableWebuiBaseUrl?: string | null }
  >('omni-gateway.set-remote-access'),
};

export type { OmniAuthMode, OmniOAuthClientSummary, OmniToolPermissions } from '@process/omni-gateway/auth/authTypes';

export type { RemoteAccessMode };

export type { OmniGatewayProgressEvent, OmniGatewayProgressPhase } from '@process/omni-gateway/omniGatewayProgress';

// ---------------------------------------------------------------------------
// Resource Coordinator — stays IPC (Electron-native main-process service that
// gates every heavy task; see process/resource/resourceCoordinator). The
// Dashboard UI reads/writes the budget here and subscribes to live state
// pushes via the `stateChanged` emitter (Requirement 5.2).
// ---------------------------------------------------------------------------

// ---------------------------------------------------------------------------
// Storage Center — Main-owned inventory and cleanup planning. The renderer
// receives only aggregate usage, opaque root IDs, and preview candidates.
// ---------------------------------------------------------------------------

export const storageCenter = {
  analyzeDisk: bridge.buildProvider<import('../types/platform/storageCenter').StorageDiskReport | null,{mount:string}>('storage-center.analyze-disk'),
  measureApp: bridge.buildProvider<import('../types/platform/storageCenter').StorageAppMeasurement | null,{id:string}>('storage-center.measure-app'),
  uninstallApp: bridge.buildProvider<import('../types/platform/storageCenter').StorageActionResult,{id:string}>('storage-center.uninstall-app'),
  emptyRecycleBin: bridge.buildProvider<import('../types/platform/storageCenter').StorageActionResult,{mount:string}>('storage-center.empty-recycle-bin'),
  cleanTemp: bridge.buildProvider<import('../types/platform/storageCenter').StorageActionResult,void>('storage-center.clean-temp'),
  analyzeFolder: bridge.buildProvider<import('../types/platform/storageCenter').StorageAnalysisReport | null, void>('storage-center.analyze-folder'),
  openNativePage: bridge.buildProvider<boolean, { page: import('../types/platform/storageCenter').StorageNativePage }>('storage-center.open-native-page'),
  getSummary: bridge.buildProvider<
    import('../types/platform/storageCenter').StorageCenterSummary,
    void
  >('storage-center.get-summary'),
  getPolicy: bridge.buildProvider<
    import('../types/platform/storageCenter').StorageCenterPolicy,
    void
  >('storage-center.get-policy'),
  updatePolicy: bridge.buildProvider<
    import('../types/platform/storageCenter').StorageCenterPolicy,
    { policy: import('../types/platform/storageCenter').StorageCenterPolicy }
  >('storage-center.update-policy'),
  previewCleanup: bridge.buildProvider<
    import('../types/platform/storageCenter').StorageCenterCleanupPreview,
    void
  >('storage-center.preview-cleanup'),
  runCleanup: bridge.buildProvider<
    import('../types/platform/storageCenter').StorageCenterCleanupResult,
    { planId: string }
  >('storage-center.run-cleanup'),
};

export const resource = {
  getState: bridge.buildProvider<ResourceState, void>('resource.get-state'),
  setMode: bridge.buildProvider<ResourceState, { mode: ResourceMode }>('resource.set-mode'),
  setBudget: bridge.buildProvider<ResourceState, { budget: Partial<ResourceBudget> }>('resource.set-budget'),
  applyPreset: bridge.buildProvider<ResourceState, { preset: ApplicablePreset }>('resource.apply-preset'),
  activateLifecycle: bridge.buildProvider<LifecycleHandleSnapshot, LifecycleHandleRequest>(
    'resource.lifecycle-activate'
  ),
  deactivateLifecycle: bridge.buildProvider<void, LifecycleHandleRequest>('resource.lifecycle-deactivate'),
  getLifecycleResource: bridge.buildProvider<LifecycleHandleSnapshot, LifecycleHandleRequest>('resource.lifecycle-get'),
  // Capability-scoped polling only. Push updates require a future targeted
  // MessagePort/Host SDK; the shared bridge emitter broadcasts to every window.
  stateChanged: bridge.buildEmitter<ResourceState>('resource.state-changed'),
};

// ---------------------------------------------------------------------------
// System Insight (Settings › Quan sát) — Electron-native main-process service
// that observes the whole machine: a static profile (refreshed on demand) plus
// fast-changing live metrics pushed via `metricsChanged`. Also lets the user
// nudge per-process OS scheduling priority. See process/system.
// ---------------------------------------------------------------------------

export const systemInfo = {
  /** Read the cached static host profile (probed at startup / on refresh). */
  getStaticInfo: bridge.buildProvider<StaticSystemInfo | null, void>('system-info.get-static'),
  /** Re-probe the static profile (the "Refresh" button) and return it. */
  refreshStatic: bridge.buildProvider<StaticSystemInfo, void>('system-info.refresh-static'),
  /** Read the latest complete snapshot (static + live + history). */
  getSnapshot: bridge.buildProvider<SystemSnapshot | null, void>('system-info.get-snapshot'),
  /** Apply an OS scheduling priority level to a live process. */
  setProcessPriority: bridge.buildProvider<SetPriorityResult, { pid: number; level: ProcessPriorityLevel }>(
    'system-info.set-process-priority'
  ),
    /** Desktop-only process management, with native confirmation in Main. */
  controlProcess: bridge.buildProvider<ProcessControlResult, ProcessControlRequest>('system-info.control-process'),
  /** Ref-counted: begin fast live streaming while the Quan sát page is mounted. */
  startStream: bridge.buildProvider<void, void>('system-info.start-stream'),
  /** Ref-counted: stop fast live streaming when the page unmounts. */
  stopStream: bridge.buildProvider<void, void>('system-info.stop-stream'),
  /** Main → renderer push of every live sample while streaming. */
  metricsChanged: bridge.buildEmitter<LiveSystemMetrics>('system-info.metrics-changed'),
};

// ---------------------------------------------------------------------------
// Pricing — main-process only, keeps provider keys and benchmark API access out
// of the renderer while returning sanitized model recommendations.
// ---------------------------------------------------------------------------

export type PricingResult<T> = { ok: true; data: T } | { ok: false; error: string };

export const pricing = {
  recommendConfiguredModels: bridge.buildProvider<PricingResult<PricingRecommendation>, void>(
    'pricing.recommend-configured-models'
  ),
};

// ---------------------------------------------------------------------------
// Task management — stubbed (internal process management)
// ---------------------------------------------------------------------------

export const task = {
  stopAll: stubProvider<{ success: boolean; count: number }, void>('task.stopAll', { success: true, count: 0 }),
  getRunningCount: stubProvider<{ success: boolean; count: number }, void>('task.getRunningCount', {
    success: true,
    count: 0,
  }),
};

// ---------------------------------------------------------------------------
// WebUI — mix: start/stop/getStatus/statusChanged stay IPC (Electron-only
// lifecycle owned by the main process, can't run in backend); credential
// operations route to backend /api/webui/* under local-mode.
// ---------------------------------------------------------------------------

export interface IWebUIStatus {
  running: boolean;
  port: number;
  allowRemote: boolean;
  localUrl: string;
  networkUrl?: string;
  lanIP?: string;
  candidateLanIPs?: string[];
  publicUrl?: string;
  tailscaleIP?: string;
  tailscaleUrl?: string;
  adminUsername: string;
  initialPassword?: string;
}

export interface IWebUIStartResult {
  port: number;
  allowRemote: boolean;
  localUrl: string;
  networkUrl?: string;
  lanIP?: string;
  candidateLanIPs?: string[];
  publicUrl?: string;
  tailscaleIP?: string;
  tailscaleUrl?: string;
  initialPassword?: string;
}

export const webui = {
  getStatus: bridge.buildProvider<IWebUIStatus, void>('webui.get-status'),
  start: bridge.buildProvider<IWebUIStartResult, { port?: number; allowRemote?: boolean }>('webui.start'),
  stop: bridge.buildProvider<void, void>('webui.stop'),
  statusChanged: bridge.buildEmitter<{
    running: boolean;
    allowRemote?: boolean;
    port?: number;
    localUrl?: string;
    networkUrl?: string;
    lanIP?: string;
    candidateLanIPs?: string[];
    publicUrl?: string;
    tailscaleIP?: string;
    tailscaleUrl?: string;
    initialPassword?: string;
  }>('webui.status-changed'),
  changePassword: httpPost<void, { newPassword: string }>('/api/webui/change-password', (p) => ({
    new_password: p.newPassword,
  })),
  changeUsername: httpPost<{ username: string }, { newUsername: string }>('/api/webui/change-username', (p) => ({
    new_username: p.newUsername,
  })),
  resetPassword: httpPost<{ new_password: string }, void>('/api/webui/reset-password'),
  generateQRToken: httpPost<{ token: string; expires_at_ms: number }, void>('/api/webui/generate-qr-token'),
};

// ---------------------------------------------------------------------------
// Cron — Electron IPC backed by Tomny Core scheduledTasks
// ---------------------------------------------------------------------------

export const cron = {
  listJobs: bridge.buildProvider<ICronJob[], void>('cron.list-jobs'),
  listJobsByConversation: bridge.buildProvider<ICronJob[], { conversation_id: string }>('cron.list-by-conversation'),
  getJob: bridge.buildProvider<ICronJob | null, { job_id: string }>('cron.get-job'),
  addJob: bridge.buildProvider<ICronJob, ICreateCronJobParams>('cron.add-job'),
  updateJob: bridge.buildProvider<ICronJob, { job_id: string; updates: Partial<ICronJob> }>('cron.update-job'),
  removeJob: bridge.buildProvider<void, { job_id: string }>('cron.remove-job'),
  runNow: bridge.buildProvider<{ conversation_id: string }, { job_id: string }>('cron.run-now'),
  saveSkill: bridge.buildProvider<void, { job_id: string; content: string }>('cron.save-skill'),
  hasSkill: bridge.buildProvider<boolean, { job_id: string }>('cron.has-skill'),
  deleteSkill: bridge.buildProvider<void, { job_id: string }>('cron.delete-skill'),
  onJobCreated: bridge.buildEmitter<ICronJob>('cron.job-created'),
  onJobUpdated: bridge.buildEmitter<ICronJob>('cron.job-updated'),
  onJobRemoved: bridge.buildEmitter<{ job_id: string }>('cron.job-removed'),
  onJobExecuted: bridge.buildEmitter<{
    job_id: string;
    status: 'ok' | 'error' | 'skipped' | 'missed';
    error?: string;
  }>('cron.job-executed'),
};
// ---------------------------------------------------------------------------
// Cron types (re-exported for consumers)
// ---------------------------------------------------------------------------

export type ICronSchedule =
  | { kind: 'at'; atMs: number; description: string }
  | { kind: 'every'; everyMs: number; description: string }
  | { kind: 'cron'; expr: string; tz?: string; description: string };

export interface ICronJob {
  id: string;
  name: string;
  description?: string;
  enabled: boolean;
  schedule: ICronSchedule;
  target: {
    payload: { kind: 'message'; text: string };
    execution_mode?: 'existing' | 'new_conversation';
  };
  metadata: {
    conversation_id: string;
    conversation_title?: string;
    agent_type: string;
    created_by: 'user' | 'agent';
    created_at: number;
    updated_at: number;
    agent_config?: ICronAgentConfig;
  };
  state: {
    next_run_at_ms?: number;
    last_run_at_ms?: number;
    last_status?: 'ok' | 'error' | 'skipped' | 'missed';
    last_error?: string;
    run_count: number;
    retry_count: number;
    max_retries: number;
  };
}

export interface ICronAgentConfig {
  backend: string;
  name: string;
  cli_path?: string;
  is_preset?: boolean;
  custom_agent_id?: string;
  preset_agent_type?: string;
  mode?: string;
  model_id?: string;
  config_options?: Record<string, string>;
  workspace?: string;
}

export interface ICreateCronJobParams {
  name: string;
  description?: string;
  schedule: ICronSchedule;
  prompt?: string;
  message?: string;
  conversation_id: string;
  conversation_title?: string;
  agent_type: string;
  created_by: 'user' | 'agent';
  execution_mode?: 'existing' | 'new_conversation';
  agent_config?: ICronAgentConfig;
}

// ---------------------------------------------------------------------------
// Shared types (re-exported for consumers)
// ---------------------------------------------------------------------------

interface ISendMessageParams {
  input: string;
  /** Ephemeral text used only for the model; the server persists `input`. */
    model_input?: string;
  chat_intelligence?: import('../chat/chatTurnMetadata').ChatIntelligenceRequest;
  conversation_id: string;
  files?: string[];
  /** Workspace-relative file/folder references resolved only by main process. */
  workspace_references?: WorkspaceReferenceRequest[];
  loading_id?: string;
  inject_skills?: string[];
}

// Server-assigned identifier for the newly created user message. Clients must
// use this as the canonical msg_id when rendering an optimistic bubble so the
// local state aligns with DB rows and WebSocket stream events.
export type OutboundInspectionProjection = {
  decision: 'allow' | 'sanitize';
  reasonCode: 'no_sensitive_data' | 'sanitized_secret';
  findingTypes: string[];
};

export interface ISendMessageResult {
  msg_id: string;
  inspection?: OutboundInspectionProjection;
}

export interface IConfirmMessageParams {
  confirm_key: string;
  msg_id: string;
  conversation_id: string;
  call_id: string;
}

export interface ICreateConversationParams {
  /** Ask local Laya to choose one saved harness when starting a Tomny chat. Not persisted. */
  harnessAuto?: true;

  type: 'acp' | 'codex' | 'openclaw-gateway' | 'nanobot' | 'remote' | 'tomnyagentic';
  id?: string;
  name?: string;
  model: TProviderWithModel;
  extra: {
    workspace?: string;
    custom_workspace?: boolean;
    default_files?: string[];
    backend?: string;
    cli_path?: string;
    gateway?: {
      host?: string;
      port?: number;
      token?: string;
      password?: string;
      use_external_gateway?: boolean;
      cli_path?: string;
    };
    web_search_engine?: 'google' | 'default';
    agent_name?: string;
    agent_id?: string;
    custom_agent_id?: string;
    context?: string;
    context_file_name?: string;
    preset_rules?: string;
    /** Transient: preset opt-in skills. Consumed by backend create handler
     *  and stripped before persistence. */
    preset_enabled_skills?: string[];
    /** Transient: auto-inject skills the user opted out of on the Guid page.
     *  Consumed by backend create handler and stripped before persistence. */
    exclude_auto_inject_skills?: string[];
    /** Transient: MCP server ids selected on the Guid page. Consumed by the
     *  backend create handler and snapshotted into conversation.extra. */
    selected_mcp_server_ids?: string[];
    assistant_default_tools?: string[];
    /** Transient: session-scoped MCP server configs that are not stored in the
     *  backend catalog (currently built-in MCP servers). */
    selected_session_mcp_servers?: ISessionMcpServer[];
    /** Skill, plugin and hook choice. Only `auto` is stored; a missing value means manual. */
        capabilityMode?: CapabilityMode;
    applied_plugin_scopes?: string[];
    preset_context?: string;
    preset_assistant_id?: string;
    session_mode?: string;
    codex_model?: string;
    current_model_id?: string;
    cached_config_options?: import('../types/platform/acpTypes').AcpSessionConfigOption[];
    pending_config_options?: Record<string, string>;
    runtime_validation?: {
      expected_workspace?: string;
      expected_backend?: string;
      expected_agent_name?: string;
      expected_cli_path?: string;
      expected_model?: string;
      expected_identity_hash?: string | null;
      switched_at?: number;
    };
    /** Legacy marker for pre-provider-probe health-check conversations. */
    is_health_check?: boolean;
    remote_agent_id?: string;
    extra_skill_paths?: string[];
    team_id?: string;
        /** Main validates and pins the selected version of a chat harness. */
    tomny_harness?: HarnessSelection;
    /** Product surface that owns the conversation (for example Studio IDE). */
    surface?: string;
    /** Schema version for surface-specific conversation metadata. */
    surface_version?: number;
    /** Studio IDE memory shared by every client bound to this conversation. */
    ide_memory_id?: string;
    /** Whether the Studio IDE planning workflow is enabled. */
    ide_planning_enabled?: boolean;
    /** Explicitly enables the Super ToolMap for this conversation. */
        super_mode?: boolean;
    telegram_user_id?: string;
    telegram_user_name?: string;
  };
}

interface IResetConversationParams {
  id?: string;
}

export interface IDirOrFile {
  name: string;
  fullPath: string;
  relativePath: string;
  isDir: boolean;
  isFile: boolean;
  children?: Array<IDirOrFile>;
}

export interface IFileMetadata {
  name: string;
  path: string;
  size: number;
  type: string;
  lastModified: number;
  isDirectory?: boolean;
}

export type IWorkspaceFlatFile = {
  name: string;
  fullPath: string;
  relativePath: string;
};

export type LiveImageOutputReadResult = Readonly<{
  dataUrl: string;
  mimeType: 'image/png';
  width: number;
  height: number;
}>;


export interface IResponseMessage {
  type: string;
  data: unknown;
  msg_id: string;
  conversation_id: string;
  created_at?: number;
  hidden?: boolean;
  /** Replace accumulated text for the same msg_id instead of appending. */
  replace?: boolean;
}

export type IConversationArtifactKind = 'cron_trigger' | 'skill_suggest';
export type IConversationArtifactStatus = 'active' | 'pending' | 'dismissed' | 'saved';

export interface IConversationArtifactBase<
  Kind extends IConversationArtifactKind,
  Payload extends Record<string, unknown>,
> {
  id: string;
  conversation_id: string;
  cron_job_id?: string;
  kind: Kind;
  status: IConversationArtifactStatus;
  payload: Payload;
  created_at: number;
  updated_at: number;
}

export type ICronTriggerArtifact = IConversationArtifactBase<
  'cron_trigger',
  {
    cron_job_id: string;
    cron_job_name: string;
    triggered_at: number;
  }
>;

export type ISkillSuggestArtifact = IConversationArtifactBase<
  'skill_suggest',
  {
    cron_job_id: string;
    name: string;
    description: string;
    skillContent?: string;
    skill_content?: string;
  }
>;

export type IConversationArtifact = ICronTriggerArtifact | ISkillSuggestArtifact;

export interface IConversationTurnCompletedEvent {
  session_id: string;
  status: 'pending' | 'running' | 'finished';
  state:
    | 'ai_generating'
    | 'ai_waiting_input'
    | 'ai_waiting_confirmation'
    | 'initializing'
    | 'stopped'
    | 'error'
    | 'unknown';
  detail: string;
  can_send_message: boolean;
  runtime: {
    has_task: boolean;
    task_status?: 'pending' | 'running' | 'finished';
    is_processing: boolean;
    pending_confirmations: number;
    db_status?: 'pending' | 'running' | 'finished';
  };
  workspace: string;
  model: {
    platform: string;
    name: string;
    use_model: string;
  };
  last_message: {
    id?: string;
    type?: string;
    content: unknown;
    status?: string | null;
    created_at: number;
  };
}

export type ConversationRecallTurnResult =
  | { ok: true; removed_message_ids: string[] }
  | { ok: false; reason: 'not_found' | 'not_last_turn' | 'already_answered' | 'running_other_turn' };

export interface IConversationListChangedEvent {

  conversation_id: string;
  action: 'created' | 'updated' | 'deleted';
  source?: string;
}

export type ConversationSideQuestionResult =
  | { status: 'ok'; answer: string }
  | { status: 'noAnswer' }
  | { status: 'unsupported' }
  | { status: 'invalid'; reason: 'emptyQuestion' }
  | { status: 'toolsRequired' };

interface IBridgeResponse<D = {}> {
  success: boolean;
  data?: D;
  msg?: string;
}

// ---------------------------------------------------------------------------
// Extensions API
// ---------------------------------------------------------------------------

export interface IExtensionInfo {
  name: string;
  display_name: string;
  version: string;
  description?: string;
  source: string;
  enabled: boolean;
}

export interface IExtensionPermissionSummary {
  name: string;
  description: string;
  level: 'safe' | 'moderate' | 'dangerous';
  granted: boolean;
}

export interface IExtensionSettingsTab {
  id: string;
  label: string;
  icon?: string;
  url: string;
  position?: { relativeTo: string; placement: 'before' | 'after' };
  order: number;
  extensionName: string;
}

export interface IExtensionWebuiContribution {
  extensionName: string;
  apiRoutes: Array<{ path: string; auth: boolean }>;
  staticAssets: Array<{ urlPrefix: string; directory: string }>;
}

export type AgentActivityState = 'idle' | 'writing' | 'researching' | 'executing' | 'syncing' | 'error';

export interface IExtensionAgentActivityEvent {
  conversationId: string;
  at: number;
  kind: 'status' | 'tool' | 'message';
  text: string;
}

export interface IExtensionAgentActivityItem {
  id: string;
  backend: string;
  agentName: string;
  state: AgentActivityState;
  runtimeStatus: 'pending' | 'running' | 'finished' | 'unknown';
  conversations: number;
  activeConversations: number;
  lastActiveAt: number;
  lastStatus?: string;
  currentTask?: string;
  recentEvents: IExtensionAgentActivityEvent[];
}

export interface IExtensionAgentActivitySnapshot {
  generatedAt: number;
  totalConversations: number;
  runningConversations: number;
  agents: IExtensionAgentActivityItem[];
}

export const extensions = {
  getThemes: httpGet<ICssTheme[], void>('/api/extensions/themes'),
  getLoadedExtensions: httpGet<IExtensionInfo[], void>('/api/extensions'),
  getAssistants: httpGet<Record<string, unknown>[], void>('/api/extensions/assistants'),
  getAgents: httpGet<Record<string, unknown>[], void>('/api/extensions/agents'),
  getAcpAdapters: httpGet<Record<string, unknown>[], void>('/api/extensions/acp-adapters'),

  getSkills: httpGet<Array<{ name: string; description: string; location: string }>, void>('/api/extensions/skills'),
  getSettingsTabs: stubProvider('getSettingsTabs', []),
  getWebuiContributions: httpGet<IExtensionWebuiContribution[], void>('/api/extensions/webui'),
  getAgentActivitySnapshot: httpGet<IExtensionAgentActivitySnapshot, void>('/api/extensions/agent-activity'),
  getExtI18nForLocale: httpPost<Record<string, unknown>, { locale: string }>('/api/extensions/i18n'),
  enableExtension: httpPost<void, { name: string }>('/api/extensions/enable'),
  disableExtension: httpPost<void, { name: string; reason?: string }>('/api/extensions/disable'),
  getPermissions: httpPost<IExtensionPermissionSummary[], { name: string }>('/api/extensions/permissions'),
  getRiskLevel: httpPost<string, { name: string }>('/api/extensions/risk-level'),
  stateChanged: wsEmitter<{ name: string; enabled: boolean; reason?: string }>('extensions.state-changed'),
};

// ---------------------------------------------------------------------------
// Channel API — routed to /api/channel/*
// ---------------------------------------------------------------------------

import type {
  IChannelPairingRequest,
  IChannelPluginStatus,
  IChannelSession,
  IChannelUser,
} from '@/common/types/channel/channel';

type RawPluginStatus = Record<string, unknown>;
type RawPairing = Record<string, unknown>;
type RawUser = Record<string, unknown>;
type RawSession = Record<string, unknown>;

function toPluginStatus(raw: RawPluginStatus): IChannelPluginStatus {
  return {
    id: (raw.plugin_id ?? raw.id) as string,
    type: (raw.type ?? raw.plugin_type) as string,
    name: raw.name as string,
    enabled: raw.enabled as boolean,
    connected: (raw.connected ?? false) as boolean,
    status: raw.status as string | undefined,
    last_connected: raw.last_connected as number | undefined,
    activeUsers: (raw.active_users ?? 0) as number,
    botUsername: raw.bot_username as string | undefined,
    hasToken: (raw.has_token ?? false) as boolean,
    isExtension: raw.is_extension as boolean | undefined,
    extensionMeta: raw.extension_meta as IChannelPluginStatus['extensionMeta'],
  };
}

function toPairing(raw: RawPairing): IChannelPairingRequest {
  return {
    code: raw.code as string,
    platformUserId: raw.platform_user_id as string,
    platformType: raw.platform_type as string,
    display_name: raw.display_name as string | undefined,
    requestedAt: raw.requested_at as number,
    expiresAt: raw.expires_at as number,
  };
}

function toChannelUser(raw: RawUser): IChannelUser {
  return {
    id: raw.id as string,
    platformUserId: raw.platform_user_id as string,
    platformType: raw.platform_type as string,
    display_name: raw.display_name as string | undefined,
    authorizedAt: raw.authorized_at as number,
    lastActive: raw.last_active as number | undefined,
    session_id: raw.session_id as string | undefined,
  };
}

function toChannelSession(raw: RawSession): IChannelSession {
  return {
    id: raw.id as string,
    user_id: raw.user_id as string,
    agent_type: raw.agent_type as string,
    conversation_id: raw.conversation_id as string | undefined,
    workspace: raw.workspace as string | undefined,
    chatId: raw.chat_id as string | undefined,
    created_at: raw.created_at as number,
    lastActivity: raw.last_activity as number,
  };
}

export const channel = {
  getPluginStatus: withResponseMap(httpGet<RawPluginStatus[], void>('/api/channel/plugins'), (raw) =>
    raw.map(toPluginStatus)
  ),
  enablePlugin: httpPost<void, { plugin_id: string; config: Record<string, unknown> }>('/api/channel/plugins/enable'),
  disablePlugin: httpPost<void, { plugin_id: string }>('/api/channel/plugins/disable'),
  testPlugin: httpPost<
    { success: boolean; bot_username?: string; error?: string },
    { plugin_id: string; token: string; extra_config?: { app_id?: string; app_secret?: string } }
  >('/api/channel/plugins/test'),
  getPendingPairings: withResponseMap(httpGet<RawPairing[], void>('/api/channel/pairings'), (raw) =>
    raw.map(toPairing)
  ),
  approvePairing: httpPost<void, { code: string }>('/api/channel/pairings/approve'),
  rejectPairing: httpPost<void, { code: string }>('/api/channel/pairings/reject'),
  getAuthorizedUsers: withResponseMap(httpGet<RawUser[], void>('/api/channel/users'), (raw) => raw.map(toChannelUser)),
  revokeUser: httpPost<void, { user_id: string }>('/api/channel/users/revoke'),
  getActiveSessions: withResponseMap(httpGet<RawSession[], void>('/api/channel/sessions'), (raw) =>
    raw.map(toChannelSession)
  ),
  syncChannelSettings: httpPost<void, { platform: string }>('/api/channel/settings/sync'),
  pairingRequested: wsMappedEmitter<IChannelPairingRequest>('channel.pairing-requested', (raw) =>
    toPairing(raw as RawPairing)
  ),
  pluginStatusChanged: wsMappedEmitter<{ plugin_id: string; status: IChannelPluginStatus }>(
    'channel.plugin-status-changed',
    (raw) => {
      const r = raw as Record<string, unknown>;
      return {
        plugin_id: r.plugin_id as string,
        status: toPluginStatus(r.status as RawPluginStatus),
      };
    }
  ),
  userAuthorized: wsMappedEmitter<IChannelUser>('channel.user-authorized', (raw) => toChannelUser(raw as RawUser)),
};

// Telegram Bot — Tomny-native main-process service.
export const telegramChannel = {
  getPluginStatus: bridge.buildProvider<IChannelPluginStatus[], void>('telegram.native.status'),
  enablePlugin: bridge.buildProvider<void, { plugin_id: string; config: Record<string, unknown> }>(
    'telegram.native.enable'
  ),
  disablePlugin: bridge.buildProvider<void, { plugin_id: string }>('telegram.native.disable'),
  testPlugin: bridge.buildProvider<
    { success: boolean; bot_username?: string; error?: string },
    { plugin_id: string; token: string }
  >('telegram.native.test'),
    getPendingPairings: bridge.buildProvider<IChannelPairingRequest[], void>('telegram.native.pairings'),
  getPendingVerifications: bridge.buildProvider<import('@/common/types/channel/channel').IChannelPendingVerification[], void>('telegram.native.verifications'),
  revealVerification: bridge.buildProvider<{ verificationCode: string; expiresAt: number }, { platformUserId: string }>('telegram.native.verification.reveal'),
  approvePairing: bridge.buildProvider<{ verificationCode: string; expiresAt: number }, { code: string }>('telegram.native.pairing.approve'),
  rejectPairing: bridge.buildProvider<void, { code: string }>('telegram.native.pairing.reject'),
  getAuthorizedUsers: bridge.buildProvider<IChannelUser[], void>('telegram.native.users'),
  revokeUser: bridge.buildProvider<void, { user_id: string }>('telegram.native.user.revoke'),
  getActiveSessions: bridge.buildProvider<IChannelSession[], void>('telegram.native.sessions'),
  syncChannelSettings: bridge.buildProvider<void, { platform: string }>('telegram.native.settings.sync'),
  pairingRequested: bridge.buildEmitter<IChannelPairingRequest>('telegram.native.pairing-requested'),
  pluginStatusChanged: bridge.buildEmitter<{ plugin_id: string; status: IChannelPluginStatus }>(
    'telegram.native.status-changed'
  ),
  userAuthorized: bridge.buildEmitter<IChannelUser>('telegram.native.user-authorized'),
};

// ---------------------------------------------------------------------------
// Agent Hub API — routed to /api/hub/*
// ---------------------------------------------------------------------------

import type { HubExtensionStatus, IHubAgentItem } from '@/common/types/agent/hub';

export const hub = {
  getExtensionList: httpGet<IHubAgentItem[], void>('/api/hub/extensions'),
  install: httpPost<void, { name: string }>('/api/hub/install'),
  uninstall: httpPost<void, { name: string }>('/api/hub/uninstall'),
  retryInstall: httpPost<void, { name: string }>('/api/hub/retry-install'),
  checkUpdates: httpPost<{ name: string }[], void>('/api/hub/check-updates'),
  update: httpPost<void, { name: string }>('/api/hub/update'),
  onStateChanged: wsEmitter<{ name: string; status: HubExtensionStatus; error?: string }>('hub.state-changed'),
};

// ---------------------------------------------------------------------------
// Package Platform — owner-aware Store/App Registry lifecycle in Electron Main.
// Phase 1 exposes bundled virtual packages; the same contract also supports
// signed downloaded artifacts without granting renderer filesystem access.
// ---------------------------------------------------------------------------

export const packagePlatform = {
  refresh: bridge.buildProvider<PackageListing[], void>('package-platform.refresh'),
  list: bridge.buildProvider<PackageListing[], PackageListFilter | undefined>('package-platform.list'),
  search: bridge.buildProvider<PackageListing[], PackageSearchRequest>('package-platform.search'),

  federatedSearch: bridge.buildProvider<FederatedCatalogSearchResult, FederatedCatalogSearchRequest>(
    'package-platform.catalog.federated-search'
  ),
  status: bridge.buildProvider<PackageListing, { id: string }>('package-platform.status'),
  install: bridge.buildProvider<PackageListing, PackageInstallRequest>('package-platform.install'),
  uninstall: bridge.buildProvider<PackageListing, PackageUninstallRequest>('package-platform.uninstall'),
  contributions: bridge.buildProvider<PackageContributionState, void>('package-platform.contributions'),
  readAsset: bridge.buildProvider<PackageAsset, PackageAssetRequest>('package-platform.read-asset'),
  stateChanged: bridge.buildEmitter<PackageStateChangedEvent>('package-platform.state-changed'),
  contributionsChanged: bridge.buildEmitter<PackageContributionChangedEvent>('package-platform.contributions-changed'),
  /** Main reports whether account-library intents are still queued after a flush (design section 4.6.6). */
  libraryQueueChanged: bridge.buildEmitter<LibraryQueueChangedEvent>('package-platform.library-queue-changed'),
};

// ---------------------------------------------------------------------------
// Team Mode API — Electron IPC backed by Tomny AgentMesh
// ---------------------------------------------------------------------------

export type { IAddTeamAgentParams, ICreateTeamParams } from './teamMapper';

export const team = {
  create: bridge.buildProvider<TTeam, ICreateTeamParams>('team.create'),
  list: bridge.buildProvider<TTeam[], { user_id: string }>('team.list'),
  get: bridge.buildProvider<TTeam | null, { id: string }>('team.get'),
  remove: bridge.buildProvider<void, { id: string }>('team.remove'),
  addAgent: bridge.buildProvider<TeamAgent, IAddTeamAgentParams>('team.add-agent'),
  removeAgent: bridge.buildProvider<void, { team_id: string; slot_id: string }>('team.remove-agent'),
  stop: bridge.buildProvider<void, { team_id: string }>('team.stop'),
  ensureSession: bridge.buildProvider<void, { team_id: string }>('team.ensure-session'),
  renameAgent: bridge.buildProvider<void, { team_id: string; slot_id: string; new_name: string }>('team.rename-agent'),
  renameTeam: bridge.buildProvider<void, { id: string; name: string }>('team.rename'),
  saveGroup: bridge.buildProvider<TTeam, { team_id: string; group: TeamWorkspaceGroupInput }>('team.group.save'),
  removeGroup: bridge.buildProvider<TTeam, { team_id: string; group_id: string }>('team.group.remove'),
  saveTask: bridge.buildProvider<TTeam, { team_id: string; task: TeamTaskInput }>('team.task.save'),
  removeTask: bridge.buildProvider<TTeam, { team_id: string; task_id: string }>('team.task.remove'),
  bindTask: bridge.buildProvider<
    TTeam,
    { team_id: string; task_id: string; slot_id: string; role: TeamTaskBindingRole; is_primary?: boolean }
  >('team.task.bind'),
  unbindTask: bridge.buildProvider<TTeam, { team_id: string; slot_id: string; task_id?: string }>('team.task.unbind'),
  setSessionMode: bridge.buildProvider<void, { team_id: string; session_mode: string }>('team.set-session-mode'),
  agentStatusChanged: bridge.buildEmitter<ITeamAgentStatusEvent>('team.agent.status'),
  agentSpawned: bridge.buildEmitter<ITeamAgentSpawnedEvent>('team.agent.spawned'),
  agentRemoved: bridge.buildEmitter<ITeamAgentRemovedEvent>('team.agent.removed'),
  agentRenamed: bridge.buildEmitter<ITeamAgentRenamedEvent>('team.agent.renamed'),
  listChanged: bridge.buildEmitter<ITeamListChangedEvent>('team.list-changed'),
  created: bridge.buildEmitter<ITeamCreatedEvent>('team.created'),
  teammateMessage: bridge.buildEmitter<ITeamTeammateMessageEvent>('team.teammate.message'),
  workspaceChanged: bridge.buildEmitter<ITeamWorkspaceChangedEvent>('team.workspace.changed'),
};

// ---------------------------------------------------------------------------
// Company — typed Electron IPC backed by Tomny company services
// ---------------------------------------------------------------------------

export const company = {
  createFromDescription: bridge.buildProvider<CompanyResult<CompanyConfig>, CreateFromDescriptionRequest>(
    'company.create-from-description'
  ),
  getStructure: bridge.buildProvider<CompanyResult<CompanyStructure>, CompanyIdRequest>('company.get-structure'),
  getRules: bridge.buildProvider<CompanyResult<string[]>, CompanyIdRequest>('company.get-rules'),
  setRules: bridge.buildProvider<CompanyResult<CompanyConfig>, SetRulesRequest>('company.set-rules'),
  listAgents: bridge.buildProvider<CompanyResult<ListAgentsResponse>, void>('company.list-agents'),
  setAssignment: bridge.buildProvider<CompanyResult<CompanyConfig>, SetAssignmentRequest>('company.set-assignment'),
  acceptDrafts: bridge.buildProvider<CompanyResult<AcceptDraftsResult>, CompanyIdRequest>('company.accept-drafts'),
  updateStructure: bridge.buildProvider<CompanyResult<CompanyConfig>, UpdateStructureRequest>(
    'company.update-structure'
  ),
  deleteCompany: bridge.buildProvider<CompanyResult<{ deleted: boolean }>, CompanyIdRequest>('company.delete-company'),
  runConversation: bridge.buildProvider<CompanyResult<RunConversationBridgeResult>, RunConversationBridgeRequest>(
    'company.run-conversation'
  ),
  resolvePermission: bridge.buildProvider<CompanyResult<{ resolved: boolean }>, ResolvePermissionRequest>(
    'company.resolve-permission'
  ),
  cancelConversation: bridge.buildProvider<CompanyResult<void>, CancelConversationRequest>(
    'company.cancel-conversation'
  ),
  routeGroupMessage: bridge.buildProvider<CompanyResult<RouteGroupMessageResponse>, RouteGroupMessageRequest>(
    'company.route-group-message'
  ),
  conversationEvent: bridge.buildEmitter<ConversationEventEnvelope>('company.conversation-event'),
};

// ---------------------------------------------------------------------------
// Social Hub — typed Electron IPC for Unified Feed, Reels, Messenger, Multi-Account
// ---------------------------------------------------------------------------

import type {
  SocialAccount,
  UnifiedPost,
  UnifiedReel,
  UnifiedConversation,
  UnifiedMessage,
  SocialStorageStats,
  SocialPermissions,
} from '../types/social';
import { socialChannels } from '../types/social/socialChannels';

export const social = {
  listAccounts: bridge.buildProvider<SocialAccount[], void>(socialChannels.LIST_ACCOUNTS),
    addAccount: bridge.buildProvider<SocialAccount, { platform: string; username?: string; displayName?: string; permissions?: Partial<SocialPermissions> }>(socialChannels.ADD_ACCOUNT),
  connectAccount: bridge.buildProvider<SocialAccount, { platform: string }>(socialChannels.CONNECT_ACCOUNT),
  removeAccount: bridge.buildProvider<{ success: boolean }, { accountId: string }>(socialChannels.REMOVE_ACCOUNT),
  updatePermissions: bridge.buildProvider<SocialAccount, { accountId: string; permissions: SocialPermissions }>(socialChannels.UPDATE_PERMISSIONS),
    openLoginWindow: bridge.buildProvider<{ success: boolean }, { accountId: string }>(socialChannels.OPEN_LOGIN_WINDOW),
  showWeb: bridge.buildProvider<void, { accountId: string; section: 'feed' | 'reels' | 'messages'; bounds: { x: number; y: number; width: number; height: number } }>(socialChannels.SHOW_WEB),
    hideWeb: bridge.buildProvider<void, { accountId: string }>(socialChannels.HIDE_WEB),
  reloadWeb: bridge.buildProvider<void, { accountId: string }>(socialChannels.RELOAD_WEB),
  getFeedQueue: bridge.buildProvider<UnifiedPost[], { accountId?: string; platform?: 'facebook' | 'x' | 'reddit' | 'threads'; limit?: number; offset?: number }>(socialChannels.GET_FEED_QUEUE),
  refreshFeed: bridge.buildProvider<{ count: number }, { accountId?: string }>(socialChannels.REFRESH_FEED),
  markPostViewed: bridge.buildProvider<{ success: boolean }, { postId: string }>(socialChannels.MARK_POST_VIEWED),
    getReelsQueue: bridge.buildProvider<UnifiedReel[], { accountId?: string; limit?: number; offset?: number }>(socialChannels.GET_REELS_QUEUE),
  refreshReels: bridge.buildProvider<{ count: number }, { accountId?: string }>(socialChannels.REFRESH_REELS),
  markReelViewed: bridge.buildProvider<{ success: boolean }, { reelId: string }>(socialChannels.MARK_REEL_VIEWED),
    getConversations: bridge.buildProvider<UnifiedConversation[], { accountId?: string }>(socialChannels.GET_CONVERSATIONS),
  refreshConversations: bridge.buildProvider<{ count: number }, { accountId?: string }>(socialChannels.REFRESH_CONVERSATIONS),
    getThread: bridge.buildProvider<UnifiedMessage[], { conversationId: string }>(socialChannels.GET_THREAD),
  refreshThread: bridge.buildProvider<{ count: number }, { conversationId: string }>(socialChannels.REFRESH_THREAD),
  sendMessage: bridge.buildProvider<UnifiedMessage, { conversationId: string; content: string }>(socialChannels.SEND_MESSAGE),
  getStorageStats: bridge.buildProvider<SocialStorageStats, void>(socialChannels.GET_STORAGE_STATS),
  clearCache: bridge.buildProvider<{ freedBytes: number }, void>(socialChannels.CLEAR_CACHE),
};

