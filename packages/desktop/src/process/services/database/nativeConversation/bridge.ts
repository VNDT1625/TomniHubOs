/**
 * @license
 * Copyright 2025 Tomny (github.com/VNDT1625/OmniAgent)
 * SPDX-License-Identifier: Apache-2.0
 */

import path from 'node:path';
import {
  ipcBridge,
  type SessionContextResult,
  type SessionContextSnapshot,
  type TomnyAgenticContextResult,
  type TomnyAgenticContextSnapshot,
} from '@/common';
import { sessionChannels } from '@/common/types/agent/sessionChannels';
import type { ExperimentalCoreEvent } from '@process/experimentalCore/experimentalCoreRuntime';
import { publishTomniRemoteEvent } from '@process/services/remoteGateway/registry';
import {
  createKeyedSecretIndex,
  createLayaPipelinePredictor,
  getSharedLayaSidecarClient,
  executeAfterOutboundInspection,
} from '@process/services/security';
import type { SessionSecretVault } from '@process/agentRuntime/secretVault';
import {
  createSessionPlaceholderStores,
  type SessionPlaceholderStores,
} from '@process/services/agentChat/permission/sessionPlaceholderStores';
import type { SecurityConfirmRequest, SecurityConfirmResult } from '@/common/security/securityConfirmContract';
import { readHeldAsk, traceResultFor, type HeldAsk } from '@process/services/securityConfirm/applyChoice';
import { resumeHeldSend } from '@process/services/securityConfirm/resumeHeld';
import { createSecurityConfirmHolds } from '@process/services/securityConfirm/holds';
import { registerSecurityConfirmIpc } from '@process/services/securityConfirm/ipc';
import { getSessionMemoryStore } from '@process/userUnderstanding/sessionMemoryStore';
import type { UserUnderstandingConsumer } from '@process/userUnderstanding/userUnderstandingConsumer';
import {
  ChatPipelineExecutor,
  DirectActionStage,
  getChatStageRegistry,
  LayaSecurityStage,
  createPredictorCandidateScorer,
  type ChatPipelineDefinition,
  type ChatPipelineStageRef,
  type PipelineExecutionResult,
  ModelRoutingStage,
  OutputSecurityStage,
  RtkKnowledgeStage,
  ToolSchemaStage,
  UnderstandStage,
  buildRunTrace,
  buildOutboundParts,
  LAYA_WARMUP,
  composeSendParams,
  createToolSelectionMemory,
} from '@process/services/chatPipeline';
import type { PipelineRunTrace } from '@/common/types/pipeline';
import { applyModesToModelInput } from '@/common/chat/slash/modes';
import { decideCliSlashCommand, parseSlashCommandName, isNativeClearRequest, NATIVE_CLEAR_RECEIPT_ID } from '@/common/chat/slash/compatibility';
import { addPresentationGuidance, isPresentationContinuationTurn } from '@/common/chat/presentationGuidance';
import { gallerySourceContext } from '@process/services/chatPipeline/gallerySourceSearch';
import {
  applyPackageCommandToModelInput,
  createPackageCommandService,
  type PackageCommandService,
} from '@process/integrations/connections/commands/packageCommandService';
import { clearAutoPluginScopes, effectivePluginScopes } from '@process/integrations/pluginScopes';
import { createPipelineDefinitionStore, sanitizePipelineDefinition, withRequiredStages } from './pipelineDefinitionStore';
import { createHarnessProfileStore, selectHarnessAutomatically, validateHarnessDraft } from './harnessProfileStore';
import { bindAppControlHarness } from '@process/system/desktopAgent/tomnyAppControlEntities';
import { createHash } from 'node:crypto';
import { materializeHarnessPipeline, type HarnessSelection } from '@/common/types/harness';
import { configureHarnessConversationSource, listHarnessPackageCatalog, resolvePackageHarness, syncHarnessStages, configureHarnessStageReads, configureHarnessExecutionReads, createHarnessCapabilityRank, composeHarnessDataContext } from '@process/agentRuntime/harness/packageHarnessRuntime';
import { callHarnessRead } from '@process/agentRuntime/harness/harnessConnectorRead';
import { getConnectorToolGate } from '@process/connectors/gate';
import { testHarnessPackage } from '@process/agentRuntime/harness/harnessDevKit';
import { parseRepoToPackageSlash, startRepoToPackageTurn } from './repoPackagingTurn';
import { NativeConversationRepository } from './repository';
import { readMessagePage } from '@process/services/database/conversationPage/messagePage';
import {
  configureCapabilityConversationSource,
        resolveConversationCapabilityTurn,
      selectAutoPluginScopes,
  resolveManualSkillGuide,
    resolvePackageAttachmentTurn,
  resolveConnectedConnectorTurn,
} from '@process/toolselect/wiring';
import type { LiveImageOutputStore } from '@process/services/liveImageOutputStore';
import { renderAttachedMcpHint } from '@process/services/chatPipeline/stages/capabilitySelect';
import { createProductionTurnNotePolicy } from './turnNotesWiring';
import {
  NativeConversationService,
  manualAttachedServerNames,
  type NativeConversationRuntime,
  type NativeConversationWorkspaceProvisioner,
} from './service';

/** The renderer's send parameters, as the conversation provider receives them. */
type SendParams = Parameters<Parameters<typeof ipcBridge.conversation.sendMessage.provider>[0]>[0];

/** What a held send needs to finish: the send parameters and the pipeline plan it was built from. */
type SendContext = Readonly<{
  params: SendParams;
  activeDefinition: ChatPipelineDefinition;
  outputRefs: ChatPipelineStageRef[];
  outputHasGuard: boolean;
  sendMark: (label: string) => void;
}>;

type HeldSend = SendContext &
  Readonly<{
    conversationId: string;
    ask: HeldAsk;
    grounding: Record<string, unknown> | undefined;
    artifacts: readonly string[] | undefined;
  }>;

let registered = false;
const MAX_TRACKED_CONVERSATIONS = 200;

export const ACCOUNT_EXECUTION_REJECTED = 'ACCOUNT_EXECUTION_REJECTED';

export type RequireAuthenticatedAccount = () => void;

export const guardAccountExecution = <Input, Result>(
  requireAuthenticatedAccount: RequireAuthenticatedAccount | undefined,
  operation: (input: Input) => Result
): ((input: Input) => Result) => {
  return (input) => {
    if (requireAuthenticatedAccount) {
      try {
        requireAuthenticatedAccount();
      } catch {
        throw new Error(ACCOUNT_EXECUTION_REJECTED);
      }
    }
    return operation(input);
  };
};

const settleContextRequest = async (
  operation: () => Promise<TomnyAgenticContextSnapshot>
): Promise<TomnyAgenticContextResult> => {
  try {
    return { ok: true, data: await operation() };
  } catch (error) {
    console.error('[NativeConversation] Context request failed:', error);
    return { ok: false, error: 'context-unavailable' };
  }
};

const settleSessionContextRequest = async (
  operation: () => Promise<SessionContextSnapshot>
): Promise<SessionContextResult> => {
  try {
    return { ok: true, data: await operation() };
  } catch (error) {
    console.error('[NativeConversation] Session context request failed:', error);
    return { ok: false, error: 'context-unavailable' };
  }
};

/** Registers the production IPC contract used by the existing Conversation UI. */
export const registerNativeConversationBridge = (input: {
  filePath: string;
  legacyDatabasePath?: string | readonly string[];
  runtime: NativeConversationRuntime;
    workspaceProvisioner?: NativeConversationWorkspaceProvisioner;
  projectPlans?: import('@process/resources/plan/projectPlanStore').ProjectPlanStore;
  subscribeCore: (listener: (event: ExperimentalCoreEvent) => void) => () => void;
  requireAuthenticatedAccount?: RequireAuthenticatedAccount;
  /** Main-owned account identity for protected live-image reads. */
  accountId?: () => string | undefined;
  liveImageOutputStore?: LiveImageOutputStore;
  /** Prompt commands of enabled packages. Defaults to the application's connection registry. */
  packageCommands?: PackageCommandService;
  userUnderstandingConsumer?: UserUnderstandingConsumer;
  e2eCapture?: ConstructorParameters<typeof NativeConversationService>[6];
  /** Wipes everything scoped to a session (for example temporary secrets) when its conversation ends. */
  onSessionEnded?: (sessionId: string) => void;
  /** Session scope of the secret vault that holds chat placeholders. Required: masking has no store without it. */
  sessionSecretVault: SessionSecretVault;
  /** Per-conversation placeholder stores, shared with the Tomny adapter's gate. Absent: built over the vault. */
  placeholderStores?: SessionPlaceholderStores;
}): NativeConversationService => {
  if (registered) throw new Error('Native conversation bridge is already registered.');
  registered = true;
  const repository = new NativeConversationRepository(input.filePath, input.legacyDatabasePath);
  configureCapabilityConversationSource((conversationId) => repository.getConversation(conversationId));
  // Chains saved in the pipeline editor (per conversation, or the app default from Settings) survive a restart.
  const pipelineStore = createPipelineDefinitionStore(path.join(path.dirname(input.filePath), 'chat-pipelines.json'), {
    defaultDefinition: () => getChatStageRegistry().createDefaultDefinition(),
  });
    const harnessStores = new Map<string, ReturnType<typeof createHarnessProfileStore>>();
  const harnessStore = () => {
    const account = input.accountId?.() ?? 'local';
    const key = createHash('sha256').update(account).digest('hex');
    let store = harnessStores.get(key);
    if (!store) {
      store = createHarnessProfileStore(path.join(path.dirname(input.filePath), 'harnesses', key + '.json'));
      harnessStores.set(key, store);
    }
    return store;
  };
    const resolveHarness = async (selection: HarnessSelection | undefined) => {
    if (!selection) return undefined;
    const profile = harnessStore().resolve(selection, true);
            await resolvePackageHarness(profile);
            await syncHarnessStages(getChatStageRegistry());
    validateHarnessDraft(profile, await listHarnessPackageCatalog(), id => getChatStageRegistry().getStage(id)?.phase);
    return profile;
  };
  configureHarnessConversationSource(async (id) => {
    const conversation = await repository.getConversation(id);
    if (!conversation?.extra.tomny_harness) return undefined;
    input.requireAuthenticatedAccount?.();
    if (conversation.type !== 'tomnyagentic' || (conversation.extra.tomny_core_target_id && conversation.extra.tomny_core_target_id !== 'tomny') || (conversation.extra.surface && conversation.extra.surface !== 'chat')) throw new Error('HARNESS_CHAT_ONLY');
    return harnessStore().resolve(conversation.extra.tomny_harness, true);
  });
  // Session placeholders live in the vault's session scope: one store per conversation, shared with the Tomny gate.
  const placeholders = input.placeholderStores ?? createSessionPlaceholderStores(input.sessionSecretVault);
  const placeholderStoreFor = placeholders.storeFor;
  const securityHolds = createSecurityConfirmHolds();
  const handleSessionEnded = (sessionId: string): void => {
    placeholders.end(sessionId);
    securityHolds.cancel(sessionId);
    input.onSessionEnded?.(sessionId);
  };
  const service = new NativeConversationService(
    repository,
    input.runtime,
    {
      response: (event) => {
        ipcBridge.conversation.responseStream.emit(event);
        publishTomniRemoteEvent({ kind: 'conversation.response', payload: event });
      },
      turnCompleted: (event) => {
        ipcBridge.conversation.turnCompleted.emit(event);
        publishTomniRemoteEvent({ kind: 'conversation.completed', payload: event });
      },
      listChanged: (event) => {
        ipcBridge.conversation.listChanged.emit(event);
        publishTomniRemoteEvent({ kind: 'conversation.list', payload: event });
      },
      commandCatalog: (event) => ipcBridge.conversation.cliCommandsUpdated.emit(event),
    },
    input.workspaceProvisioner,
    getSessionMemoryStore(),
    // Turns worth remembering become session notes; Laya helps judge, a heuristic decides without it.
    createProductionTurnNotePolicy(createLayaPipelinePredictor()),
    input.e2eCapture,
        handleSessionEnded,
    input.projectPlans
  );
  void service.initialize().catch((error) => console.error('[NativeConversation] Initialization failed:', error));
  input.subscribeCore((event) => service.handleCoreEvent(event));

  const authenticated = <Input, Result>(operation: (input: Input) => Result) =>
    guardAccountExecution(input.requireAuthenticatedAccount, operation);

      ipcBridge.conversation.create.provider(authenticated(async (params) => {
    const { harnessAuto, ...createParams } = params;
    let selection = params.extra?.tomny_harness;
    if (harnessAuto !== undefined && harnessAuto !== true) throw new Error('HARNESS_INVALID_SELECTION');
    if (selection || harnessAuto) {
      const target = (params.extra as Record<string, unknown>).tomny_core_target_id;
      if (params.type !== 'tomnyagentic' || (target && target !== 'tomny') || (params.extra.surface && params.extra.surface !== 'chat')) throw new Error('HARNESS_CHAT_ONLY');
      if (selection && harnessAuto) throw new Error('HARNESS_INVALID_SELECTION');
      const account = input.accountId?.();
      if (harnessAuto && typeof params.name === 'string' && await getSharedLayaSidecarClient().whenReady(0)) {
        try {
          await syncHarnessStages(getChatStageRegistry());
          selection = await selectHarnessAutomatically({
            request: params.name,
            profiles: harnessStore().list(),
            catalog: await listHarnessPackageCatalog(),
            predictor: createLayaPipelinePredictor(),
            stageAvailable: id => Boolean(getChatStageRegistry().getStage(id)),
          });
        } catch { /* local Laya or catalog unavailable: use the ordinary default */ }
      }
      input.requireAuthenticatedAccount?.();
      if (input.accountId?.() !== account) throw new Error('HARNESS_ACCOUNT_CHANGED');
      if (selection) {
        const current = harnessStore().get(selection.id);
        try {
          if (!current || current.revision !== selection.revision) throw new Error('HARNESS_REVISION_CONFLICT');
          await resolveHarness(selection);
        } catch (error) {
          if (!harnessAuto) throw error;
          selection = undefined;
        }
      }
      if (input.accountId?.() !== account) throw new Error('HARNESS_ACCOUNT_CHANGED');
    }
    return service.create({ ...createParams, extra: { ...params.extra, ...(selection ? { tomny_harness: selection } : {}) } });
  }));
  ipcBridge.conversation.createWithConversation.provider(
    authenticated(({ conversation }) => service.cloneConversation(conversation))
  );
  ipcBridge.conversation.get.provider(authenticated(({ id }) => service.get(id)));
  ipcBridge.conversation.fork.provider(authenticated(({ id }) => service.forkConversation(id)));
  ipcBridge.conversation.remove.provider(
    authenticated(async ({ id }) => {
      const removed = await service.remove(id);
      pipelineStore.forget(id);
      return removed;
    })
  );
  ipcBridge.conversation.update.provider(
    authenticated(({ id, updates, merge_extra }) => service.update(id, updates, merge_extra))
  );
  ipcBridge.conversation.reset.provider(authenticated(({ id }) => (id ? service.reset(id) : Promise.resolve())));
  ipcBridge.conversation.warmup.provider(authenticated(() => service.initialize()));
  ipcBridge.conversation.getTomnyAgenticContext.provider(
    authenticated(({ conversation_id }) => settleContextRequest(() => service.getTomnyAgenticContext(conversation_id)))
  );
  ipcBridge.conversation.updateTomnyAgenticContext.provider(
    authenticated(({ conversation_id, custom_context, context_branches }) =>
      settleContextRequest(() => service.updateTomnyAgenticContext(conversation_id, custom_context, context_branches))
    )
  );
  ipcBridge.conversation.getSessionContext.provider(
    authenticated(({ conversation_id }) =>
      settleSessionContextRequest(() => service.getSessionContext(conversation_id))
    )
  );
  ipcBridge.conversation.updateSessionContext.provider(
    authenticated(({ conversation_id, custom_context, context_branches }) =>
      settleSessionContextRequest(() => service.updateSessionContext(conversation_id, custom_context, context_branches))
    )
  );

  ipcBridge.conversation.readLiveImageOutput.provider(
    authenticated(({ conversation_id, output_id, output_ref }) => {
      const accountId = input.accountId?.();
      if (!accountId) return Promise.resolve(null);
      return (
        input.liveImageOutputStore?.read({
          accountId,
          conversationId: conversation_id,
          outputId: output_id,
          outputRef: output_ref,
        }) ?? Promise.resolve(null)
      );
    })
  );

  // Prompt commands of enabled packages: listed for the `/` menu here, expanded where a message is sent.
  const packageCommands =
    input.packageCommands ??
    createPackageCommandService(async () => {
      const { getConnectionRegistry } = await import('@process/extensions/package-manager/packageBridge');
      return getConnectionRegistry();
    });
  ipcBridge.conversation.packageCommands.provider(authenticated(() => packageCommands.list()));
  ipcBridge.conversation.getCliCommands.provider(
    authenticated(({ conversation_id }) => service.getCliCommands(conversation_id))
  );

  // Keyed index of secret fingerprints for the chat pipeline. Values never sit here: they are session placeholders.
  const keyedSecretIndex = createKeyedSecretIndex('native-session');
  // A person is waiting on this path, so a model that is still loading answers "not ready" at once.
  getSharedLayaSidecarClient().setWarmup(LAYA_WARMUP.state, LAYA_WARMUP.questions);
  const layaPredictor = createLayaPipelinePredictor();
  void getSharedLayaSidecarClient()
    .start()
    .catch((err) => {
      console.warn('[LayaSidecarClient] Eager warm-up failed:', err);
    });

    const pipelineRegistry = getChatStageRegistry();
    const harnessReads = {
    conversation: (id: string) => repository.getConversation(id),
    servers: async () => { input.requireAuthenticatedAccount?.(); return (await import('@process/resources/mcpRegistry/mcpRegistryBridge')).getMcpRegistry().list(); },
    gate: getConnectorToolGate,
    call: callHarnessRead,
  };
  configureHarnessStageReads(pipelineRegistry, harnessReads);
  configureHarnessExecutionReads(harnessReads);
  if (!pipelineRegistry.getStage('builtin:laya-security')) {
    pipelineRegistry.registerBuiltin(
      new LayaSecurityStage({
        predictor: layaPredictor,
        // Production: placeholders {{secret:N:type}} in the session vault, the shared sidecar and the Laya scorer.
        sidecar: getSharedLayaSidecarClient(),
        candidateScorer: createPredictorCandidateScorer(layaPredictor),
        placeholderStoreFor,
        keyedSecretIndex,
      })
    );
  }
  // Security, understand and tool schema all read the same Laya forward pass (one call per distinct input).
  if (!pipelineRegistry.getStage('builtin:understand')) {
    pipelineRegistry.registerBuiltin(new UnderstandStage(layaPredictor));
  }
  if (!pipelineRegistry.getStage('builtin:direct-action')) {
    pipelineRegistry.registerBuiltin(new DirectActionStage(layaPredictor));
  }
  if (!pipelineRegistry.getStage('builtin:tool-schema')) {
    pipelineRegistry.registerBuiltin(new ToolSchemaStage(layaPredictor));
  }
  // Pipelines saved before the router became the tool-schema stage keep working.
  pipelineRegistry.registerAlias('builtin:tool-router', 'builtin:tool-schema');
  if (!pipelineRegistry.getStage('builtin:rtk-knowledge')) {
    pipelineRegistry.registerBuiltin(new RtkKnowledgeStage(async () => {
      const { getRtkService } = await import('@process/knowledge/rtkWiring');
      return getRtkService();
    }));
  }
  if (!pipelineRegistry.getStage('builtin:model-router')) {
    pipelineRegistry.registerBuiltin(new ModelRoutingStage(layaPredictor));
  }
  if (!pipelineRegistry.getStage('builtin:output-security')) {
    pipelineRegistry.registerBuiltin(new OutputSecurityStage());
  }
  registerSecurityConfirmIpc({
    holds: securityHolds,
    isAuthenticated: () => {
      try {
        input.requireAuthenticatedAccount?.();
        return true;
      } catch {
        return false;
      }
    },
  });
  const lastPipelineRuns = new Map<string, PipelineRunTrace>();
  const remember = <T>(map: Map<string, T>, key: string, value: T): void => {
    map.delete(key);
    map.set(key, value);
    if (map.size > MAX_TRACKED_CONVERSATIONS) map.delete(map.keys().next().value as string);
  };
  const toolSelectionMemory = createToolSelectionMemory(MAX_TRACKED_CONVERSATIONS);
  const pipelineExecutor = new ChatPipelineExecutor(pipelineRegistry, { predictor: layaPredictor });
  // A stop received while Main is resolving or inspecting the prompt must prevent model dispatch.
  const preflightControllers = new Map<string, AbortController>();

  /**
   * The send after the pipeline: outbound inspection, the service send and the observation. A direct send and a resumed
   * held send both end here, so neither can skip the outbound checks.
   */
  const completeSend = async (
    params: SendParams,
    pipelineResult: PipelineExecutionResult,
    activeDefinition: ChatPipelineDefinition,
    outputRefs: ChatPipelineStageRef[],
    outputHasGuard: boolean,
    sendSignal: AbortSignal,
    sendMark: (label: string) => void
  ) => {
    // A pipeline stage may also have recognised the command; the early check above normally wins first.
    if (
      pipelineResult.status === 'direct_action' &&
      pipelineResult.directActionPayload?.actionType === 'repotopackage'
    ) {
      return startRepoToPackageTurn({
        repository,
        conversationId: params.conversation_id,
        input: params.input,
        target: String(pipelineResult.directActionPayload.target || '.'),
      });
    }

    const toolSelection = toolSelectionMemory.next(params.conversation_id, pipelineResult.grounding);
    // A stage's string is only a proposal; Main checks the current target's model catalog.
    const autoAdvisorEnabled = activeDefinition.stages.some(
      (ref) =>
        ref.enabled &&
        ref.stageRegistryId === 'builtin:model-router' &&
        (ref.config?.mode === 'auto' || ref.config?.autoModelSelection === true)
    );
    const candidate = pipelineResult.grounding?.modelRouting;
    const recommendation =
      candidate && typeof candidate === 'object' && !Array.isArray(candidate)
        ? (candidate as Record<string, unknown>).selectedModel
        : undefined;
    const proposedModel =
      autoAdvisorEnabled &&
      pipelineResult.executedStages.some(
        (stage) => stage.stageRegistryId === 'builtin:model-router' && stage.decision === 'continue'
      ) &&
      typeof recommendation === 'string' &&
      recommendation.length <= 160
        ? recommendation
        : undefined;
    const requestId = `conversation:${params.conversation_id}:${crypto.randomUUID()}`;
    // The pipeline's rewrite and the context its stages gathered leave as inspectable parts, so retrieved
    // text is checked at the send step like everything else.
    // Auto select: only a conversation in `auto` mode gets a turn choice, so manual sends are unchanged.
    // The query is the pipeline's redacted one. The hint joins the pipeline context, so it is inspected with it.
    const turnConversation = await repository.getConversation(params.conversation_id);
    const selectedHarness = await resolveHarness(turnConversation?.extra?.tomny_harness);
    const customModules = selectedHarness ? await resolvePackageHarness(selectedHarness) : undefined;
        
    const mechanismRank = createHarnessCapabilityRank(selectedHarness, sendSignal);
    const capabilityTurn = await resolveConversationCapabilityTurn(turnConversation, pipelineResult.finalQuery, mechanismRank);
    const manualSkillGuide = await resolveManualSkillGuide(turnConversation, pipelineResult.finalQuery, customModules?.execution ? 'wasm-harness' : customModules?.toolset ? 'native-harness' : 'default', mechanismRank);
    // Only selected package connectors attach. Their block joins the inspected context.
            const packageTurn = await resolvePackageAttachmentTurn(turnConversation, capabilityTurn, pipelineResult.finalQuery);
    // Explicit service names in the user input can select an existing verified connector for this turn.
    // Custom toolsets retain their own authority; do not broaden them.
    const connectorTurn=await resolveConnectedConnectorTurn(turnConversation,params.input,capabilityTurn,!customModules?.toolset&&!customModules?.execution);
    const packageAttachment=packageTurn||connectorTurn?{
      mcpServers:[...(packageTurn?.mcpServers??[]),...(connectorTurn?.mcpServers??[])],
      attachedServerIds:[...new Set([...(packageTurn?.attachedServerIds??[]),...(connectorTurn?.attachedServerIds??[])])],
            hint: [packageTurn?.hint, connectorTurn?.hint].filter(Boolean).join('\n\n'),
    }:undefined;
    // A manual chat's (+) servers load eagerly, so they get a hint; package servers are already named by their block.
    const attachedHint = customModules?.toolset ? '' : renderAttachedMcpHint(
      manualAttachedServerNames(turnConversation, packageAttachment?.mcpServers.map((server) => server.name) ?? [])
    );
        // Explicit gallery requests get actual, bounded Commons image candidates before model dispatch.
    // No external fetch is performed for ordinary conversation turns.
    const sourcedGallery = await gallerySourceContext(params.input);
    sendSignal.throwIfAborted();
        const dataContext = await composeHarnessDataContext(selectedHarness, pipelineResult.finalContext, sendSignal);
    const parts = buildOutboundParts(
      {
        finalQuery: pipelineResult.finalQuery,
        finalContext: [dataContext, manualSkillGuide, capabilityTurn?.hint, attachedHint, packageAttachment?.hint, sourcedGallery]
          .filter(Boolean)
          .join('\n\n'),
      },
      params
    );
    const result = await executeAfterOutboundInspection(
      {
        schemaVersion: 1,
        requestId,
        runId: params.conversation_id,
        actorId: 'local-user',
        surface: 'chat',
        target: { kind: 'conversation-provider', id: 'native-runtime' },
        parts,
        requestedCapability: 'outbound.text.send',
        sensitivity: 'normal',
      },
      {
        allowSanitize: true,
        requireApprovalForFindings: false,
        policyVersion: 'outbound-text-v1',
      },
      async (safeParts) => {
        sendSignal.throwIfAborted();
        return service.send(
          {
            ...composeSendParams(params, safeParts, toolSelection),
            capabilitySelection: capabilityTurn ?? null,
            packageAttachment: packageAttachment ?? null,
          },
          outputRefs.length
            ? async (text, signal) => {
                const output = await pipelineExecutor.execute({
                  runId: requestId,
                  direction: 'output',
                  origin: 'model_output',
                  query: text,
                  definition: activeDefinition,
                  context: pipelineResult.finalContext,
                  grounding: structuredClone(pipelineResult.grounding),
                  signal,
                });
                if (output.status !== 'completed' || output.executedStages.some((stage) => stage.error)) {
                  throw new Error('CHAT_OUTPUT_PROCESSING_FAILED');
                }
                return output.finalQuery;
              }
            : undefined,
          sendSignal,
          proposedModel,
          outputHasGuard
        );
      }
    );
    sendSignal.throwIfAborted();
    sendMark(`inspection+send(${result.inspection.decision})`);
    if (!result.value) throw new Error(`OUTBOUND_SECURITY_${result.inspection.reasonCode.toUpperCase()}`);

    input.userUnderstandingConsumer?.observe({
      requestId,
      userQuery: params.input,
      surfaceId: 'chat',
      provenance: `conversation:${params.conversation_id}:${requestId}`,
    });

    return {
      ...result.value,
      inspection: {
        decision: result.inspection.decision as 'allow' | 'sanitize',
        reasonCode: result.inspection.reasonCode as 'no_sensitive_data' | 'sanitized_secret',
        findingTypes: result.inspection.findings.map((finding) => finding.type),
      },
    };
  };

  /**
   * Settles a held send with the user's choice. Only the placeholder store and the resumed pipeline run here; the logic
   * is resumeHeldSend (securityConfirm/resumeHeld.ts). The conversation's preflight lock covers the resumed run.
   */
  const settleHeldSend = async (held: HeldSend, choice: SecurityConfirmRequest): Promise<SecurityConfirmResult> => {
    if (preflightControllers.has(held.conversationId)) return { ok: false, error: 'RESUME_FAILED' };
    const preflight = new AbortController();
    preflightControllers.set(held.conversationId, preflight);
    try {
      return await resumeHeldSend(held, choice, {
        placeholders: placeholderStoreFor(held.conversationId),
        signal: preflight.signal,
        runPipeline: (run) =>
          pipelineExecutor.execute({
            runId: held.conversationId,
            origin: 'user',
            query: run.query,
            grounding: run.grounding,
            artifacts: run.artifacts,
            definition: held.activeDefinition,
            signal: run.signal,
            resumeAfterStageId: run.resumeAfterStageId,
          }),
        complete: async (resumed) => {
          remember(lastPipelineRuns, held.conversationId, buildRunTrace(held.conversationId, resumed));
          await completeSend(
            held.params,
            resumed,
            held.activeDefinition,
            held.outputRefs,
            held.outputHasGuard,
            preflight.signal,
            held.sendMark
          );
        },
      });
    } finally {
      if (preflightControllers.get(held.conversationId) === preflight) preflightControllers.delete(held.conversationId);
    }
  };

  /** Holds a send the security stage asked about, until the user answers on the securityConfirm channel. */
  const holdSecurityAsk = (
    conversationId: string,
    ask: HeldAsk,
    pipelineResult: PipelineExecutionResult,
    send: SendContext
  ): void => {
    // A run that carries retrieved context is not held: that context would need its own masking pass first.
    if (pipelineResult.finalContext) return;
    const held: HeldSend = {
      ...send,
      conversationId,
      ask,
      grounding: pipelineResult.grounding,
      artifacts: pipelineResult.artifacts,
    };
    securityHolds.hold(conversationId, {
      runId: conversationId,
      stageId: ask.stageId,
      reason: ask.reason,
      settle: (choice) => settleHeldSend(held, choice),
    });
  };

  ipcBridge.conversation.getPipelineAvailableStages.provider(
    authenticated(async () => { await syncHarnessStages(pipelineRegistry); return [...pipelineRegistry.listMetadata()]; })
  );
    const resolveConversationPipeline = async (conversationId?: string): Promise<ChatPipelineDefinition> => {
    await syncHarnessStages(pipelineRegistry);
    const conversation = conversationId ? await repository.getConversation(conversationId) : undefined;
        const profile = await resolveHarness(conversation?.extra?.tomny_harness);
        if (profile) {
      if (conversation?.type !== 'tomnyagentic' || (conversation.extra.tomny_core_target_id && conversation.extra.tomny_core_target_id !== 'tomny') || (conversation.extra.surface && conversation.extra.surface !== 'chat')) throw new Error('HARNESS_CHAT_ONLY');
      return withRequiredStages(materializeHarnessPipeline(profile, await listHarnessPackageCatalog()), pipelineRegistry.createDefaultDefinition());
    }
    return pipelineStore.resolve(conversationId) ?? pipelineRegistry.createDefaultDefinition();
  };
    ipcBridge.conversation.listHarnessCatalog.provider(authenticated(() => listHarnessPackageCatalog()));
  ipcBridge.conversation.testHarnessPackage.provider(authenticated((request) => testHarnessPackage(request, () => input.requireAuthenticatedAccount?.())));
  ipcBridge.conversation.listHarnessProfiles.provider(authenticated(async () => harnessStore().list()));
    const validateSavedHarness = async (draft: unknown) => {
    const account = input.accountId?.();
    await syncHarnessStages(pipelineRegistry);
    const catalog = await listHarnessPackageCatalog();
    input.requireAuthenticatedAccount?.();
    if (input.accountId?.() !== account) throw new Error('HARNESS_ACCOUNT_CHANGED');
    return validateHarnessDraft(draft, catalog, id => pipelineRegistry.getStage(id)?.phase);
  };
    bindAppControlHarness({
    account:()=>input.accountId?.(),
    requireAccount:()=>{if(!input.requireAuthenticatedAccount)throw new Error('APP_CONTROL_ACCOUNT_UNAVAILABLE');input.requireAuthenticatedAccount();},
    list:()=>harnessStore().list(),get:id=>harnessStore().get(id),
    catalog:()=>listHarnessPackageCatalog(),
    defaultDraft:name=>({name,pipeline:pipelineRegistry.createDefaultDefinition(),toolsetId:'builtin:chat-default',executionId:'builtin:tomny'}),
    create:async draft=>{const store=harnessStore();return store.create(await validateSavedHarness(draft));},
    update:async(id,revision,draft)=>{const store=harnessStore();return store.update(id,revision,await validateSavedHarness(draft));},
    archive:(id,revision)=>{const store=harnessStore();if(store.get(id)?.revision!==revision)throw new Error('APP_CONTROL_ENTITY_REVISION_CONFLICT');store.archive(id);}
  });
  ipcBridge.conversation.createHarnessProfile.provider(authenticated(async (draft) => {
    const store = harnessStore();
    return store.create(await validateSavedHarness(draft));
  }));
  ipcBridge.conversation.updateHarnessProfile.provider(authenticated(async ({ id, revision, draft }) => {
    const store = harnessStore();
    return store.update(id, revision, await validateSavedHarness(draft));
  }));
  ipcBridge.conversation.archiveHarnessProfile.provider(authenticated(async ({ id }) => harnessStore().archive(id)));
  ipcBridge.conversation.getPipelineDefinition.provider(authenticated(async ({ conversation_id, harness_id }) => {
    if (!harness_id) return resolveConversationPipeline(conversation_id);
    const profile = harnessStore().get(harness_id);
    if (!profile) throw new Error('HARNESS_NOT_FOUND');
    return withRequiredStages(profile.pipeline, pipelineRegistry.createDefaultDefinition());
  }));
  ipcBridge.conversation.updatePipelineDefinition.provider(
        authenticated(async ({ conversation_id, harness_id, definition }) => {
      const sanitized = sanitizePipelineDefinition(definition);
      if (!sanitized) return false;
            // Named profiles must be committed atomically through updateHarnessProfile.
      if (harness_id) return false;
      // Harness revisions are immutable within an existing conversation; edit them in Settings instead.
      if (conversation_id && (await repository.getConversation(conversation_id))?.extra?.tomny_harness) return false;
      pipelineStore.save(conversation_id, sanitized);
      return true;
    })
  );

  ipcBridge.conversation.simulatePipeline.provider(
    authenticated(async ({ definition, probe_query, initial_context }) => {
      await syncHarnessStages(pipelineRegistry);
      return pipelineExecutor.simulate({
        definition,
        probeQuery: probe_query,
        initialContext: initial_context,
      });
    })
  );

  ipcBridge.conversation.getPipelineLastRun.provider(
    authenticated(async ({ conversation_id }) =>
      conversation_id ? (lastPipelineRuns.get(conversation_id) ?? null) : null
    )
  );

  ipcBridge.conversation.stop.provider(
    authenticated(async ({ conversation_id }) => {
      preflightControllers.get(conversation_id)?.abort(new Error('CHAT_PIPELINE_CANCELLED'));
      securityHolds.cancel(conversation_id);
      await service.cancel(conversation_id);
    })
  );
  ipcBridge.conversation.recallTurn.provider(
    authenticated(async ({ conversation_id, message_id }) => {
      // Recall aborts any preflight pipeline first, then retracts the turn from the archive.
      preflightControllers.get(conversation_id)?.abort(new Error('CHAT_PIPELINE_CANCELLED'));
      securityHolds.cancel(conversation_id);
      if (typeof message_id !== 'string' || message_id.trim().length === 0) {
        return { ok: false, reason: 'not_found' } as const;
      }
      return service.recallTurn(conversation_id, message_id.trim());
    })
  );


    ipcBridge.conversation.activeCount.provider(authenticated(() => Promise.resolve({ count: service.activeCount() })));
    ipcBridge.conversation.getPlan.provider(authenticated(({ conversation_id }) => service.getPlan(conversation_id)));
    ipcBridge.conversation.listProjectPlans.provider(authenticated(({ conversation_id }) => service.listProjectPlans(conversation_id)));
    ipcBridge.conversation.answerPlanningQuestion.provider(authenticated(({conversation_id,task_id,question_id,answer})=>{
    if (preflightControllers.has(conversation_id)) throw new Error('PLAN_TURN_RUNNING');
    return service.answerPlanningQuestion(conversation_id,task_id,question_id,answer);
  }));
    ipcBridge.conversation.manageProjectPlan.provider(authenticated(({conversation_id,revision,action,target,note})=>{
    if(preflightControllers.has(conversation_id))throw new Error('PLAN_TURN_RUNNING');
    return service.manageProjectPlan(conversation_id,revision,action,target,note);
  }));
  ipcBridge.conversation.listPlanningStrategies.provider(authenticated(({ conversation_id }) => service.listPlanningStrategies(conversation_id)));
  ipcBridge.conversation.savePlanningStrategy.provider(authenticated(({ conversation_id, strategy }) => service.savePlanningStrategy(conversation_id,strategy)));
  ipcBridge.conversation.adoptProjectPlan.provider(authenticated(({ conversation_id, plan_id }) => service.adoptProjectPlan(conversation_id, plan_id)));
  ipcBridge.conversation.decidePlan.provider(authenticated(({ conversation_id, revision, approved }) => service.decidePlan(conversation_id, revision, approved)));
  ipcBridge.conversation.sendMessage.provider(
    authenticated(async (params) => {
      const conversationId = params.conversation_id;
      if (securityHolds.isHeld(conversationId)) throw new Error('CHAT_SECURITY_CONFIRMATION_PENDING');
      if (preflightControllers.has(conversationId)) throw new Error('CHAT_PIPELINE_ALREADY_RUNNING');
      const preflight = new AbortController();
      preflightControllers.set(conversationId, preflight);
      try {
        preflight.signal.throwIfAborted();
        // Provider-advertised commands MUST reach ACP as the exact one-block prompt.
        // Unknown commands are refused instead of silently becoming an ordinary model question.
                const conversation = await repository.getConversation(conversationId);
        if (conversation?.status !== 'running') await selectAutoPluginScopes(conversation, params.input);
        preflight.signal.throwIfAborted();
                if (conversation?.type === 'acp' && parseSlashCommandName(params.input) && !['plan', 'plan-run'].includes(parseSlashCommandName(params.input) ?? '')) {
          // /clear is a Tomni-owned host action; it works even while CLI discovery/auth is unavailable.
          // It is never forwarded as a natural-language or shell command.
          if (parseSlashCommandName(params.input) === 'clear') {
                        if (!isNativeClearRequest(
              params.input, params.files?.length ?? 0, params.workspace_references?.length ?? 0
            )) {
              throw new Error('CLI_CLEAR_NO_ARGUMENTS_OR_ATTACHMENTS');
            }
            preflight.signal.throwIfAborted();
            await service.reset(conversationId);
            return { msg_id: NATIVE_CLEAR_RECEIPT_ID };
          }
          const catalog = await service.getCliCommands(conversationId);
          preflight.signal.throwIfAborted();
          const decision = decideCliSlashCommand(params.input, catalog);
                    if (decision.kind === 'native') {
            if ((params.files?.length ?? 0) > 0 || (params.workspace_references?.length ?? 0) > 0) {
              throw new Error('CLI_COMMAND_ATTACHMENTS_UNSUPPORTED');
            }
                        const requestId = `conversation:cli:${conversationId}:${crypto.randomUUID()}`;
            const definition = structuredClone(
              pipelineStore.resolve(conversationId) ?? pipelineRegistry.createDefaultDefinition()
            );
            const outputRefs = definition.enabled
              ? definition.stages.filter((ref) => ref.enabled && ref.phase === 'post_model')
              : [];
            const outputGuard = outputRefs.some(
              (ref) => pipelineRegistry.getStage(ref.stageRegistryId)?.role === 'guard'
            );
            if (outputGuard) {
              const metadata = pipelineRegistry.listMetadata();
              if (outputRefs.some((ref) => {
                const stage = pipelineRegistry.getStage(ref.stageRegistryId);
                return stage?.role === 'guard' &&
                  !metadata.some((entry) => entry.id === stage.id && entry.authorizedGuard === true);
              })) throw new Error('CHAT_OUTPUT_GUARD_NOT_AUTHORIZED');
            }
            const guarded = await executeAfterOutboundInspection(
              {
                schemaVersion: 1,
                requestId,
                runId: conversationId,
                actorId: 'local-user',
                surface: 'chat',
                target: { kind: 'conversation-provider', id: 'native-runtime' },
                parts: [{ id: 'input', text: params.input, role: 'user', source: 'user' }],
                requestedCapability: 'outbound.text.send',
                sensitivity: 'normal',
              },
              { allowSanitize: true, requireApprovalForFindings: false, policyVersion: 'outbound-text-v1' },
              async (safeParts) => {
                const safe = safeParts.find((part) => part.id === 'input')?.text;
                if (safe !== params.input) throw new Error('CLI_COMMAND_INSPECTION_CHANGED_INPUT');
                preflight.signal.throwIfAborted();
                                                return service.send(
                  { ...params, input: safe, model_input: safe },
                  outputRefs.length
                    ? async (text, signal) => {
                        const result = await pipelineExecutor.execute({
                          runId: requestId,
                          origin: 'model_output',
                          direction: 'output',
                          query: text,
                          definition,
                          signal,
                        });
                        if (result.status !== 'completed' || result.executedStages.some((stage) => stage.error)) {
                          throw new Error('CHAT_OUTPUT_PROCESSING_FAILED');
                        }
                        return result.finalQuery;
                      }
                    : undefined,
                  preflight.signal, undefined, outputGuard, true
                );
              }
            );
            if (!guarded.value) throw new Error(`OUTBOUND_SECURITY_${guarded.inspection.reasonCode.toUpperCase()}`);
            return guarded.value;
          }
                    if (decision.kind === 'unsupported') {
            // A known native command lacking session/UI support must not fall through to a package with the same name.
            if (decision.reason === 'requires-session' || decision.reason === 'requires-ui') {
              throw new Error(`CLI_COMMAND_UNSUPPORTED:${decision.name}:${decision.reason}`);
            }
            const packageMatch = await packageCommands.expand(params.input, effectivePluginScopes(conversationId, (conversation?.extra ?? {}) as Record<string, unknown>));
            if (packageMatch === undefined) {
              throw new Error(`CLI_COMMAND_UNSUPPORTED:${decision.name}:${decision.reason}`);
            }
          }
        }
        // /repotopackage is a command, not a question: it never goes through the pipeline or an agent.
        const repoToPackageTarget = parseRepoToPackageSlash(params.input);
        if (repoToPackageTarget !== undefined && params.conversation_id) {
          return startRepoToPackageTurn({
            repository,
            conversationId: params.conversation_id,
            input: params.input,
            target: repoToPackageTarget,
          });
        }

        // A command of an enabled package (/name args): the bubble keeps the typed line, the agent gets the filled
        // template. Shell syntax in the template is never run (see common/integrations/commands/commandTemplate.ts).
        const packageCommand = await packageCommands.expand(params.input, effectivePluginScopes(conversationId, (conversation?.extra ?? {}) as Record<string, unknown>));
        preflight.signal.throwIfAborted();
        if (packageCommand !== undefined) {
          params = {
            ...params,
            model_input: applyPackageCommandToModelInput(params.input, params.model_input, packageCommand.modelInput),
          };
        }

        // A mode at the start (/boost, /mermaid, ...) is explained to the model without changing what the bubble shows.
        const modeModelInput = applyModesToModelInput(params.input, params.model_input);
        if (modeModelInput !== undefined) params = { ...params, model_input: modeModelInput };
                // A short "làm đi" or "video/motion đâu?" must retain the preceding
        // native renderer acceptance contract, not revert to generic prose.
        // Read only recent USER prompts and only for explicit continuation turns.
        const previousPresentationPrompts = isPresentationContinuationTurn(params.input)
          ? await repository.pageMessages(params.conversation_id, 0, 12, true)
            .then((page) => page.items
              .filter((message) => message.position === 'right' && message.type === 'text')
              .map((message) => 'content' in message.content ? message.content.content : undefined)
              .filter((content): content is string => typeof content === 'string'))
            .catch((): string[] => [])
          : [];
        const presentationInput = addPresentationGuidance(params.input, params.model_input, previousPresentationPrompts);
        if (presentationInput !== undefined) params = { ...params, model_input: presentationInput };

        const sendStartedAt = performance.now();
        const sendMark = (label: string): void =>
          console.info(`[Tomny:send] ${label} +${Math.round(performance.now() - sendStartedAt)}ms`);
        preflight.signal.throwIfAborted();
        const activeDefinition = structuredClone(
                    await resolveConversationPipeline(params.conversation_id)
        );
        const outputRefs = activeDefinition.enabled
          ? activeDefinition.stages.filter((ref) => ref.enabled && ref.phase === 'post_model')
          : [];
        // Reject stale or phase-mismatched references before any assistant output can be published.
        if (
          outputRefs.some((ref) => {
            const stage = pipelineRegistry.getStage(ref.stageRegistryId);
            return !stage || stage.phase !== 'post_model';
          })
        ) {
          throw new Error('CHAT_OUTPUT_STAGE_UNAVAILABLE');
        }
        // A guard must be Main-authorized. Any guard forces completed-text buffering before publish/persist.
        const metadata = pipelineRegistry.listMetadata();
        const outputHasGuard = outputRefs.some(
          (ref) => pipelineRegistry.getStage(ref.stageRegistryId)?.role === 'guard'
        );
        if (
          outputHasGuard &&
          outputRefs.some((ref) => {
            const stage = pipelineRegistry.getStage(ref.stageRegistryId);
            return (
              stage?.role === 'guard' &&
              !metadata.some((entry) => entry.id === stage.id && entry.authorizedGuard === true)
            );
          })
        ) {
          throw new Error('CHAT_OUTPUT_GUARD_NOT_AUTHORIZED');
        }

        const pipelineResult = await pipelineExecutor.execute({
          runId: params.conversation_id,
          origin: 'user',
          query: params.input,
          definition: activeDefinition,
          signal: preflight.signal,
        });
        preflight.signal.throwIfAborted();
        if (pipelineResult.status === 'aborted') throw new Error('CHAT_PIPELINE_CANCELLED');
        sendMark(
          `pipeline(${pipelineResult.status}${pipelineResult.analysisDegraded ? ', analysis-degraded' : ''}, laya=${getSharedLayaSidecarClient().ready ? 'ready' : 'loading'})`
        );
        if (params.conversation_id) {
          remember(
            lastPipelineRuns,
            params.conversation_id,
            buildRunTrace(params.conversation_id, traceResultFor(pipelineResult))
          );
        }
        const askToHold = readHeldAsk(pipelineResult);
        if (askToHold) {
          holdSecurityAsk(params.conversation_id, askToHold, pipelineResult, {
            params,
            activeDefinition,
            outputRefs,
            outputHasGuard,
            sendMark,
          });
        }

        if (pipelineResult.status === 'blocked') {
          throw new Error(`CHAT_PIPELINE_BLOCKED_${pipelineResult.blockedReasonCode ?? 'REJECTED'}`);
        }

                return await completeSend(
          params,
          pipelineResult,
          activeDefinition,
          outputRefs,
          outputHasGuard,
          preflight.signal,
          sendMark
        );
      } finally {
                if (preflightControllers.get(conversationId) === preflight) preflightControllers.delete(conversationId);
        const live = await repository.getConversation(conversationId).catch((): undefined => undefined);
        if (live?.status !== 'running' && !securityHolds.isHeld(conversationId)) clearAutoPluginScopes(conversationId);
      }
    })
  );
  ipcBridge.conversation.resolveNativePermission.provider(
    authenticated(({ permission_id, approved, lifetime }) =>
      service.resolvePermission(permission_id, approved, lifetime)
    )
  );
  ipcBridge.conversation.resolveNativeOrchestrationProposal.provider(
    authenticated(({ proposal_id, approved }) => service.resolveOrchestrationProposal(proposal_id, approved))
  );
  sessionChannels.getMode.provider(authenticated(({ conversation_id }) => service.getSessionMode(conversation_id)));
  sessionChannels.setMode.provider(
    authenticated(({ conversation_id, mode }) => service.setSessionMode(conversation_id, mode))
  );
  sessionChannels.getModel.provider(authenticated(({ conversation_id }) => service.getSessionModel(conversation_id)));
  sessionChannels.setModel.provider(
    authenticated(({ conversation_id, model_id }) => service.setSessionModel(conversation_id, model_id))
  );
  sessionChannels.getOpenClawRuntime.provider(
    authenticated(({ conversation_id }) => service.getOpenClawRuntime(conversation_id))
  );

  ipcBridge.database.getUserConversations.provider(authenticated(({ cursor, limit }) => service.list(cursor, limit)));
  ipcBridge.database.getConversationMessages.provider(
    authenticated(({ conversation_id, page, page_size, order, content_mode, known_revision }) =>
      readMessagePage(repository, {
        conversationId: conversation_id,
        page,
        pageSize: page_size,
        order,
        contentMode: content_mode,
        knownRevision: known_revision,
      })
    )
  );
  ipcBridge.database.getConversationMessage.provider(
    authenticated(({ conversation_id, message_id }) => service.message(conversation_id, message_id))
  );
  return service;
};
