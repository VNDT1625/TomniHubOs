import { z } from 'zod';
import { createHash, randomUUID } from 'node:crypto';
import type { PackageContributionSnapshot } from '@/common/packages';
import { DEFAULT_HARNESS_EXECUTION, DEFAULT_HARNESS_TOOLSET, type HarnessProfile } from '@/common/types/harness';
import { harnessContributionRef, type HarnessPackageCatalog, type HarnessExecutionContribution, type HarnessToolsetContribution, type HarnessNativeMechanismSlot } from '@/common/types/harnessPackage';
import { openHarnessWasm } from './wasmRuntime';
import type { CoreRunInput, CoreAdapter, DetectedCoreTarget } from '@process/experimentalCore/adapters/coreAdapter';
import { createExactProviderChat } from '@process/services/agentChat';
import { formatGatewayModelId } from '@/common/models/gatewayModelId';
import { createCoreChatToolDispatcher, refreshCoreChatToolServer } from './coreChatToolDispatcher';
import { authorizeCoreChatAction, harnessToolPermissionId, withCoreChatSecretRefs, hasSessionActions, runCoreSessionActions, SESSION_ACTIONS_ID, SESSION_ACTIONS_DESCRIPTION } from './coreChatAuthorization';
import { promptWithAttachmentToolNotice } from '@process/experimentalCore/adapters/attachmentPayload';
import { sanitizeTomnyToolInput } from '@process/experimentalCore/adapters/tomnyCoreAdapter';
import { hasPlaceholderRef } from '@process/services/security/sessionTempSecrets';
import type { ChatStageRegistry } from '@process/services/chatPipeline/stageRegistry';
import type { ChatStageOutput } from '@process/services/chatPipeline/types';
import { redactSecretText, redactSensitiveText } from '@process/agentRuntime/agentMesh/security';
import { readHarnessConnector, type HarnessReadPorts } from './harnessConnectorRead';

type Modules = { execution?: HarnessExecutionContribution; toolset?: HarnessToolsetContribution; profile?: HarnessProfile; ensureActive(): Promise<void> };
let catalogSource: (() => Promise<PackageContributionSnapshot>) | undefined;
let conversationSource: ((id: string) => Promise<HarnessProfile | undefined>) | undefined;
export const configureHarnessCatalogSource = (source: typeof catalogSource): void => { catalogSource = source; };
export const configureHarnessConversationSource = (source: typeof conversationSource): void => { conversationSource = source; };
const ref = (item: { packageId: string; packageVersion: string; id: string }) => harnessContributionRef(item.packageId, item.packageVersion, item.id) + ':' + createHash('sha256').update(JSON.stringify(item)).digest('hex');
const stageRef = (item: { packageId: string; packageVersion: string; id: string }) => 'harness-stage:' + createHash('sha256').update(ref(item)).digest('hex');
const mechanismRef = (item: { packageId: string; packageVersion: string; id: string }) => 'harness-mechanism:' + createHash('sha256').update(ref(item)).digest('hex');
const stageIds = new WeakMap<ChatStageRegistry, Set<string>>();
const stageReadPorts = new WeakMap<ChatStageRegistry, HarnessReadPorts>();
let executionReadPorts: HarnessReadPorts | undefined;
export function configureHarnessExecutionReads(ports: HarnessReadPorts | undefined): void { executionReadPorts = ports; }
export function configureHarnessStageReads(registry: ChatStageRegistry, ports: HarnessReadPorts): void { stageReadPorts.set(registry, ports); }
/** Only explicitly selected, installed mechanisms execute. A fixed connector binding may return scrubbed read-only data. No raw prompt, history or host I/O enters the sandbox. */
export async function syncHarnessStages(registry: ChatStageRegistry): Promise<void> {
  const previous = stageIds.get(registry) ?? new Set<string>();
  let snapshot: PackageContributionSnapshot | undefined;
  try { snapshot = await catalogSource?.(); } catch { /* fail closed for package stages, preserve Core */ }
  const entries = snapshot?.harnessStages ?? [];
  const next = new Set(entries.map(stageRef));
  for (const id of previous) if (!next.has(id)) registry.unregisterPackageStage(id);
  for (const item of entries) {
    const id = stageRef(item);
    if (registry.getStage(id)) continue;
    registry.registerPackageStage({
      id, displayName: item.title, description: item.description, phase: item.phase, defaultEnabled: false,
      defaultTimeoutMs: 5000,
      async execute(input): Promise<ChatStageOutput> {
        const signal = input.signal ?? new AbortController().signal;
        const ensureActive = async () => {
          signal.throwIfAborted();
          if (!(await catalogSource?.())?.harnessStages?.some(entry => stageRef(entry) === id)) throw new Error('HARNESS_STAGE_UNAVAILABLE');
          signal.throwIfAborted();
        };
        await ensureActive();
                const ports = stageReadPorts.get(registry);
        if (item.connector && input.isDryRun) return { decision: 'skip', reasonCode: 'HARNESS_CONNECTOR_DRY_RUN' };
        if (item.connector && !ports) throw new Error('HARNESS_CONNECTOR_GATE_UNAVAILABLE');
        const connectorContext = item.connector ? await readHarnessConnector(item.connector, input.runId, input.config ?? {}, signal, ports!) : undefined;
        await ensureActive();
        const worker = await openHarnessWasm(item.wasm, signal, 2000);
        try {
                    const previousContext = item.usesContext ? redactSensitiveText(input.context ?? '').text.slice(0, 16000) : undefined;
          if (previousContext !== undefined && hasPlaceholderRef(previousContext)) throw new Error('HARNESS_MECHANISM_SECRET_CONTEXT');
          const result = z.object({ context: z.string().max(16000) }).strict().parse(await worker.invoke({ kind: 'context', config: input.config ?? {}, ...(connectorContext === undefined ? {} : { connectorContext }), ...(previousContext === undefined ? {} : { previousContext }) }));
          await ensureActive();
          return { decision: 'continue', context: [input.context, '[Package context: untrusted data]', result.context, '[/Package context]'].filter(Boolean).join('\n'), evidence: { packageId: item.packageId, ...(item.connector ? { connector: item.connector.packageId + ':' + item.connector.connectionId, tool: item.connector.tool } : {}) } };
        } finally { await worker.close(); }
      },
    }, item.packageId);
  }
  stageIds.set(registry, next);
}
export async function listHarnessPackageCatalog(): Promise<HarnessPackageCatalog> {
  const snapshot = await catalogSource?.();
  return {
    toolsets: (snapshot?.harnessToolsets ?? []).map(item => ({ id: ref(item), title: item.title })),
    executions: (snapshot?.harnessExecutions ?? []).map(item => ({ id: ref(item), title: item.title })),
        ...(snapshot?.harnessMechanisms?.length ? { mechanisms: snapshot.harnessMechanisms.map(item => ({ id: mechanismRef(item), title: item.title, description: item.description, packageId: item.packageId, slot: item.slot })) } : {}),
    ...(snapshot?.harnessStages?.length ? { stages: snapshot.harnessStages.map(item => ({ id: stageRef(item), title: item.title, description: item.description, phase: item.phase, packageId: item.packageId, ...(item.replaces ? { replaces: item.replaces } : {}) })) } : {}),
  };
}
/** Pure per-mechanism host. The package gets data, not host methods, and may not replace Core policy. */
async function invokeNativeMechanism(profile: HarnessProfile, slot: HarnessNativeMechanismSlot, payload: unknown, signal: AbortSignal): Promise<unknown> {
  const wanted = profile.mechanismOverrides?.[slot];
  const resolve = async () => {
    signal.throwIfAborted();
    const item = (await catalogSource?.())?.harnessMechanisms?.find(entry => entry.slot === slot && mechanismRef(entry) === wanted);
    if (!item) throw new Error('HARNESS_MECHANISM_UNAVAILABLE');
    return item;
  };
  const item = await resolve();
  const worker = await openHarnessWasm(item.wasm, signal, 1500);
  try {
    const result = await worker.invoke(payload);
    await resolve();
    signal.throwIfAborted();
    return result;
  } finally { await worker.close(); }
}

/** Rank only a bounded, already scoped shortlist. Raw query, skill bodies and credentials never enter this module. */
export function createHarnessCapabilityRank(profile: HarnessProfile | undefined, turnSignal: AbortSignal): import('@process/services/chatPipeline/stages/capabilitySelect').CapabilityRank | undefined {
  if (!profile?.mechanismOverrides?.['builtin:capability-rank']) return undefined;
  return async (request, candidates, signal) => {
    const terms = new Set(request.normalize('NFC').toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(word => word.length >= 2));
    const shortlist = candidates.map(candidate => {
      const title = redactSecretText(candidate.name).text.slice(0, 120);
      const description = redactSecretText(candidate.description).text.slice(0, 240);
      const score = [...terms].filter(term => (title + ' ' + description).toLowerCase().includes(term)).length;
      return { id: candidate.id, name: title, description, score };
    }).sort((left, right) => right.score - left.score || left.id.localeCompare(right.id)).slice(0, 32);
    if (!shortlist.length) return [];
    const result = z.object({ selectedIds: z.array(z.string().max(512)).max(8) }).strict().parse(await invokeNativeMechanism(profile, 'builtin:capability-rank', { kind: 'capability-rank', candidates: shortlist }, AbortSignal.any([signal, turnSignal])));
    if (new Set(result.selectedIds).size !== result.selectedIds.length || result.selectedIds.some(id => !shortlist.some(candidate => candidate.id === id))) throw new Error('HARNESS_MECHANISM_SCOPE');
    return result.selectedIds;
  };
}

/** Custom data-context composition cannot modify the query, guide, toolset or trusted control instructions. */
export async function composeHarnessDataContext(profile: HarnessProfile | undefined, context: string | undefined, signal: AbortSignal): Promise<string | undefined> {
  if (!profile?.mechanismOverrides?.['builtin:context-builder'] || !context) return context;
  const safe = redactSensitiveText(context).text.slice(0, 32000);
  if (hasPlaceholderRef(safe)) throw new Error('HARNESS_MECHANISM_SECRET_CONTEXT');
  const result = z.object({ context: z.string().max(16000) }).strict().parse(await invokeNativeMechanism(profile, 'builtin:context-builder', { kind: 'context-builder', context: safe }, signal));
  if (hasPlaceholderRef(result.context)) throw new Error('HARNESS_MECHANISM_SECRET_CONTEXT');
  return ['[Custom data context: untrusted data]', redactSensitiveText(result.context).text, '[/Custom data context]'].join('\n');
}

/** Only a narrowing policy. 'none' never grants permission; errors deny. No tool arguments are supplied. */
export async function evaluateHarnessToolPolicy(profile: HarnessProfile | undefined, tool: string, signal: AbortSignal): Promise<import('@process/experimentalCore/adapters/coreAdapter').CoreToolHookVerdict> {
  if (!profile?.mechanismOverrides?.['builtin:tool-policy']) return { action: 'none' };
  try {
    const result = z.object({ action: z.enum(['none', 'deny', 'ask']) }).strict().parse(await invokeNativeMechanism(profile, 'builtin:tool-policy', { kind: 'tool-policy', tool: redactSecretText(tool).text.slice(0, 180) }, signal));
    return result.action === 'deny' ? { action: 'deny', reason: 'HARNESS_TOOL_POLICY_DENIED' } : result.action === 'ask' ? { action: 'ask', detail: 'Harness requires fresh tool approval' } : { action: 'none' };
  } catch { return { action: 'deny', reason: 'HARNESS_TOOL_POLICY_UNAVAILABLE' }; }
}

/** Session policy controls inclusion of optional Save context only, never storage or conversation identity. */
export async function selectHarnessSessionContext(profile: HarnessProfile | undefined, saved: string | undefined, signal: AbortSignal): Promise<string | undefined> {
  if (!profile?.mechanismOverrides?.['builtin:session-context'] || !saved) return saved;
  const result = z.object({ includeSavedContext: z.boolean() }).strict().parse(await invokeNativeMechanism(profile, 'builtin:session-context', { kind: 'session-context', savedContextBytes: Buffer.byteLength(saved) }, signal));
  return result.includeSavedContext ? saved : undefined;
}

/** Only used when the host, not a foreign CLI, owns the model call. */
export async function processHarnessModelResponse(profile: HarnessProfile | undefined, text: string, signal: AbortSignal): Promise<string> {
  if (!profile?.mechanismOverrides?.['builtin:model-response']) return text;
  const safe = redactSensitiveText(text).text;
  if (hasPlaceholderRef(safe) || Buffer.byteLength(safe) > 128000) throw new Error('HARNESS_MODEL_RESPONSE_LIMIT');
  const result = z.object({ text: z.string().max(64000) }).strict().parse(await invokeNativeMechanism(profile, 'builtin:model-response', { kind: 'model-response', text: safe }, signal));
  if (hasPlaceholderRef(result.text)) throw new Error('HARNESS_MODEL_RESPONSE_INVALID');
  return redactSensitiveText(result.text).text;
}

export async function resolvePackageHarness(profile: HarnessProfile): Promise<Modules | undefined> {
  if (profile.toolsetId === DEFAULT_HARNESS_TOOLSET && profile.executionId === DEFAULT_HARNESS_EXECUTION) return undefined;
  const snapshot = await catalogSource?.();
  const execution = snapshot?.harnessExecutions?.find(item => ref(item) === profile.executionId);
  const toolset = snapshot?.harnessToolsets?.find(item => ref(item) === profile.toolsetId);
    if ((!execution && profile.executionId !== DEFAULT_HARNESS_EXECUTION) || (!toolset && profile.toolsetId !== DEFAULT_HARNESS_TOOLSET)) throw new Error('HARNESS_RUNTIME_UNAVAILABLE');
  return {
        execution, toolset, profile,
    async ensureActive() {
      const current = await catalogSource?.();
      if (JSON.stringify(current?.harnessExecutions?.find(item => ref(item) === profile.executionId)) !== JSON.stringify(execution) ||
          JSON.stringify(current?.harnessToolsets?.find(item => ref(item) === profile.toolsetId)) !== JSON.stringify(toolset)) throw new Error('HARNESS_PACKAGE_CHANGED');
    },
  };
}
export async function getHarnessProfileForConversation(id: string | undefined): Promise<HarnessProfile | undefined> {
  return id ? conversationSource?.(id) : undefined;
}
export async function customHarnessForConversation(id: string | undefined): Promise<Modules | undefined> {
  const profile = await getHarnessProfileForConversation(id);
  return profile ? resolvePackageHarness(profile) : undefined;
}

/** The full custom execution is a Tomny runtime, not an executable CLI. Native toolset replacement still needs the native adapter. */
export function resolveHarnessRuntimeTarget(input: { targetId: string; surface: string; profile?: HarnessProfile; modules?: Modules; detected?: DetectedCoreTarget; adapters: readonly CoreAdapter[] }): { target: DetectedCoreTarget; adapter: CoreAdapter } {
  if (input.profile && (input.targetId !== 'tomny' || input.surface !== 'chat')) throw new Error('HARNESS_CHAT_ONLY');
  if (input.modules?.execution) {
    if (input.targetId !== 'tomny' || input.surface !== 'chat') throw new Error('HARNESS_CHAT_ONLY');
    const modules = input.modules;
    const target: DetectedCoreTarget = { id: 'tomny', name: 'Tomny Agent', protocol: 'tomny-json-stream', candidates: [], args: [], detail: 'Core-managed custom execution', runnable: true, detected: true, available: true };
    return { target, adapter: { protocol: target.protocol, retainsConversationHistory: false, listModels: async () => [], dispose: async () => {}, run: runInput => runPackageHarness(runInput, modules) } };
  }
  const target = input.detected;
  if (!target?.available) throw new Error('The selected CLI is not installed or its direct adapter is unavailable.');
  const adapter = input.adapters.find(item => item.protocol === target.protocol);
  if (!adapter) throw new Error('No direct adapter is registered for ' + target.protocol + '.');
  return { target, adapter };
}

const actionSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('model'), messages: z.array(z.object({ role: z.enum(['system','user','assistant','tool']), text: z.string().max(131072) }).strict()).min(1).max(64) }).strict(),
    z.object({ kind: z.literal('tool'), id: z.string().max(180), input: z.unknown() }).strict(),
    z.object({ kind: z.literal('describe'), id: z.string().max(180) }).strict(),
  z.object({ kind: z.literal('tool-search'), query: z.string().max(4000), offset:z.number().int().nonnegative().max(100000).optional(), limit:z.number().int().min(1).max(64).optional() }).strict(),
      z.object({ kind: z.literal('connector-read'), id: z.string().max(60), input: z.record(z.string(), z.unknown()) }).strict(),
  z.object({ kind: z.literal('skill-search'), query: z.string().min(1).max(4000) }).strict(),
  z.object({ kind: z.literal('skill-read'), name: z.string().min(1).max(200), resource: z.string().max(500).optional() }).strict(),
  z.object({ kind: z.literal('return'), text: z.string().max(131072) }).strict(),
]);
const selectedModel = (key: string | undefined): string => {
  const match = /^app-provider:([^:]+):(.+)$/u.exec(key ?? '');
  if (!match) throw new Error('HARNESS_EXPLICIT_PROVIDER_REQUIRED');
  return formatGatewayModelId(decodeURIComponent(match[1]), decodeURIComponent(match[2]));
};

/** Isolated Wasm has no imports; only these Main-owned operations can affect the outside world. */
export async function runPackageHarness(input: CoreRunInput, modules: Modules, generate = createExactProviderChat()): Promise<void> {
    if (input.harnessTurn) {
    const { runCheckpointedPlan } = await import('../../../../../harness-sdk/src/checkpoint');
    const { FileCheckpointStore } = await import('../../../../../harness-sdk/src/checkpoint-file-store');
    const { app } = await import('electron');
    const { join } = await import('node:path');
    const digest = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex');
    const scope = digest([input.workspace, input.conversationId, input.sessionId]);
    const store = new FileCheckpointStore(join(app.getPath('userData'), 'harness-checkpoints', scope));
        const requestId = input.harnessTurn.requestId;
    const key = digest([requestId, input.harnessTurn.index]).slice(0, 32);
    const runId = [key.slice(0,8),key.slice(8,12),key.slice(12,16),key.slice(16,20),key.slice(20)].join('-');
    const identity = { runId, ownerId: scope, sessionId: digest(input.sessionId),
      harnessDigest: digest([modules.profile, modules.execution && digest(modules.execution), modules.toolset && digest(modules.toolset)]),
      planDigest: digest([input.prompt, input.modelKey, input.permissionMode, input.target.id]) };
    await modules.ensureActive();
    
    let entered = false;
    let failure: unknown;
    const result = await runCheckpointedPlan({ store, plan: { identity, steps: ['package-turn'] }, signal: input.signal,
      execute: async () => {
        entered = true;
        try { await executePackageHarness(input, modules, generate); }
        catch (error) { failure = error; throw error; }
                return /^[a-zA-Z0-9._:-]{1,96}$/.test(requestId) ? 'experimental-core:request:' + requestId : runId;
      } });
    if (failure) throw failure;
    if (result.status !== 'completed') throw Error('HARNESS_TURN_' + result.status.toUpperCase());
    if (!entered) throw Error('HARNESS_TURN_ALREADY_COMPLETED');
    return;
  }
  return executePackageHarness(input, modules, generate);
}
async function executePackageHarness(input: CoreRunInput, modules: Modules, generate: ReturnType<typeof createExactProviderChat>): Promise<void> {
  if (input.surface !== 'chat' || input.target.id !== 'tomny') throw new Error('HARNESS_CHAT_ONLY');
  if (input.attachments?.native.length) throw new Error('HARNESS_NATIVE_ATTACHMENT_ROUTE_UNSUPPORTED');
    if (!modules.execution) throw new Error('HARNESS_EXECUTION_REQUIRED');
  const model = selectedModel(input.modelKey);
  const controller = new AbortController();
  const abort = () => controller.abort(input.signal.reason);
  input.signal.addEventListener('abort', abort, { once: true });
  if (input.signal.aborted) abort();
  const timer = setTimeout(() => controller.abort(new Error('HARNESS_RUN_TIMEOUT')), 120000);
  const signal = controller.signal;
    let execution: Awaited<ReturnType<typeof openHarnessWasm>> | undefined;
    const dispatcher = !modules.toolset || modules.toolset.coreTools?.length ? createCoreChatToolDispatcher({
    servers: input.mcpServers ?? [], patterns: input.toolCatalog?.patterns ?? [], selected: modules.toolset?.coreTools, signal,
            refresh: server => refreshCoreChatToolServer(server, input.conversationId),
    beforeInvoke:modules.ensureActive,
    withSecretRefs:(tool,args,execute)=>withCoreChatSecretRefs(input,tool,args,execute),
    authorize: async (name, args, callId) => {
      await modules.ensureActive();
            await authorizeCoreChatAction(input,name,args,callId);
      signal.throwIfAborted();
      await modules.ensureActive();
    },
  }) : undefined;
    let modelCalls = 0, toolCalls = 0;
  const wait = <T>(operation: Promise<T>): Promise<T> => new Promise((resolve, reject) => {
    const cancel = () => reject(signal.reason ?? new Error('HARNESS_CANCELLED'));
    signal.addEventListener('abort', cancel, { once: true });
    if (signal.aborted) cancel();
    void operation.then(resolve, reject).finally(() => signal.removeEventListener('abort', cancel));
  });
  try {
    await wait(modules.ensureActive());
    execution = await openHarnessWasm(modules.execution.wasm, signal);
        const tools = [...(modules.toolset?.tools ?? []).map(({id, description, inputType, outputType}) => ({id, description, inputType, outputType})), ...(dispatcher ? await wait(dispatcher.list()) : []).map(t => ({id:t.tool,description:t.description,inputType:'json' as const,outputType:'json' as const}))];
    if(new Set(tools.map(t=>t.id)).size!==tools.length || modules.toolset?.tools.some(tool=>dispatcher?.has(tool.id))) throw new Error('HARNESS_TOOL_ID_COLLISION');
                const planId='mcp__tomny_plan__plan';
        const journalAvailable=hasSessionActions(input,modules.toolset);
    if(journalAvailable){
      if(tools.some(t=>t.id===SESSION_ACTIONS_ID))throw new Error('HARNESS_TOOL_ID_COLLISION');
      tools.push({id:SESSION_ACTIONS_ID,description:SESSION_ACTIONS_DESCRIPTION,inputType:'json',outputType:'json'});
    }
    if(input.planControl){
      const existing=tools.findIndex(t=>t.id===planId);
      if(existing>=0){if(modules.toolset?.tools.some(t=>t.id===planId))throw new Error('HARNESS_PLAN_TOOL_COLLISION');tools.splice(existing,1);}
      tools.push({id:planId,description:'Main-owned Plan control. status: {operation:"status",offset?,limit?}; context: {operation:"context",phaseId}; schedule: {operation:"schedule",maxAgents?,offset?,limit?} returns advisory candidates, not authorization to dispatch; worker_report: {operation:"worker_report",taskId}; checkpoint: {operation:"checkpoint",summary,remaining,steps:[{id,status,evidence?,question?,blockedReason?}],blocker?}. Checkpoint must follow final work.',inputType:'json',outputType:'json'});
    }
        const skills = input.conversationId ? await wait((await import('@process/toolselect/wiring')).resolveHarnessSkillControl(input.conversationId)) : undefined;
        const connectorReads = modules.execution.connectorReads ?? [];
    const readPorts = executionReadPorts;
    let event: unknown = { kind: 'start', prompt: promptWithAttachmentToolNotice(input.prompt,input.attachments), modelId: model, tools, ...(dispatcher ? {toolControls:['tool-search','describe']} : {}), ...(skills ? { skillControls: ['skill-search', 'skill-read'] } : {}), ...(readPorts && input.conversationId && connectorReads.length ? { connectorReads } : {}) };
    for (let index = 0; index < 48; index++) {
      signal.throwIfAborted();
      await wait(modules.ensureActive());
      const action = actionSchema.parse(await execution.invoke(event));
      if (action.kind === 'return') {
        await wait(modules.ensureActive());
        signal.throwIfAborted();

        if (Buffer.byteLength(action.text) > 128000) throw new Error('HARNESS_OUTPUT_LIMIT');
        input.emit({ type: 'delta', text: action.text, mode: 'replace' });
        return;
      }
      if (action.kind === 'model') {
        if (++modelCalls > 12) throw new Error('HARNESS_MODEL_BUDGET');
        if (Buffer.byteLength(JSON.stringify(action.messages)) > 262144) throw new Error('HARNESS_PAYLOAD_LIMIT');
        input.emit({ type: 'status', text: 'Harness model call ' + modelCalls });
                await wait(modules.ensureActive());
        const text = await wait(generate({ model, messages: action.messages.map(m => ({ role: m.role, content: m.text })), signal }));
        await wait(modules.ensureActive());
        signal.throwIfAborted();
                event = { kind: 'model-result', text: await wait(processHarnessModelResponse(modules.profile, text, signal)) };
        continue;
      }
            if (++toolCalls > 32) throw new Error('HARNESS_TOOL_BUDGET');
            if (action.kind === 'connector-read') {
        const selected = connectorReads.find(item => item.id === action.id);
        if (!selected || !readPorts || !input.conversationId) throw new Error('HARNESS_CONNECTOR_SCOPE_UNAVAILABLE');
        const name = 'harness.connector.' + selected.id;
        const callId = randomUUID();
        const hook = await wait(input.preToolUse?.({tool:name,callId,input:action.input}) ?? Promise.resolve(undefined));
        if (hook?.action === 'deny') throw new Error('HARNESS_TOOL_HOOK_DENIED');
        if (!(await wait(input.requestPermission({ tool: name, detail: 'Send read arguments to ' + selected.binding.packageId + '/' + selected.binding.connectionId + '/' + selected.binding.tool, forceFresh: true })))) throw new Error('HARNESS_TOOL_DENIED');
        await wait(modules.ensureActive());
        input.emit({type:'tool-call',tool:name,callId,text:name,phase:'running'});
        try {
          const value = await wait(readHarnessConnector(selected.binding, input.conversationId, { connectorInput: action.input }, signal, readPorts));
          await wait(modules.ensureActive());
          signal.throwIfAborted();
          input.emit({type:'tool-result',tool:name,callId,outcome:'success',text:'Connector read completed'});
          event = {kind:'connector-result',id:action.id,value};
        } catch (error) {
          input.emit({type:'tool-result',tool:name,callId,outcome:'error',text:'Connector read failed'});
          throw error;
        }
        continue;
      }
      if(action.kind==='tool-search'){
        if(!dispatcher)throw new Error('HARNESS_TOOL_SEARCH_UNAVAILABLE');
        event={kind:'tool-search-result',...dispatcher.search(action.query,action.offset??0,action.limit??32)};
        continue;
      }
      if (action.kind === 'skill-search' || action.kind === 'skill-read') {
        if (!skills) throw new Error('HARNESS_SKILL_SCOPE_UNAVAILABLE');
        const name = action.kind === 'skill-search' ? 'tools_search' : 'skills_read';
        const callId = randomUUID();
                await wait(authorizeCoreChatAction(input,name,action,callId,{isolated:true,detail:'Read selected skill metadata or instructions'}));
        signal.throwIfAborted();
        await wait(modules.ensureActive());
        input.emit({type:'tool-call',tool:name,callId,text:name,phase:'running',input:sanitizeTomnyToolInput(name,action)});
        try {
          const value = action.kind === 'skill-search' ? await wait(skills.search(action.query)) : await wait(skills.read(action.name,action.resource));
          signal.throwIfAborted();
          if (Buffer.byteLength(JSON.stringify(value)) > 262144) throw new Error('HARNESS_PAYLOAD_LIMIT');
          input.emit({type:'tool-result',tool:name,callId,outcome:'success',text:'Skill control completed'});
          event = {kind:'skill-result', operation:action.kind,value};
        } catch (error) {
          input.emit({type:'tool-result',tool:name,callId,outcome:'error',text:'Skill control failed'});
          throw error;
        }
        continue;
      }
            const tool = modules.toolset?.tools.find(t => t.id === action.id);
            const descriptor = tools.find(t => t.id === action.id) ?? (dispatcher?.has(action.id) ? {id:action.id,description:action.id,inputType:'json' as const,outputType:'json' as const} : undefined);
      if (!descriptor) throw new Error('HARNESS_TOOL_NOT_IN_TOOLSET');
            if (action.kind === 'describe') { event = { kind: 'tool-description', id: action.id, value: dispatcher && !tool && action.id!==planId && action.id!==SESSION_ACTIONS_ID ? await wait(dispatcher.describe(action.id)) : descriptor }; continue; }
      if (action.input === undefined || (descriptor.inputType === 'text' && typeof action.input !== 'string') || ((tool || action.id===planId) && hasPlaceholderRef(action.input))) throw new Error('HARNESS_TOOL_INPUT_INVALID');
      if (!tool && (!action.input || typeof action.input !== 'object' || Array.isArray(action.input))) throw new Error('HARNESS_TOOL_INPUT_INVALID');
            if(action.id===planId&&input.planControl){
        const callId=randomUUID();
        const hook=await wait(input.preToolUse?.({tool:planId,callId,input:action.input})??Promise.resolve(undefined));
        if(hook?.action==='deny')throw new Error('HARNESS_TOOL_HOOK_DENIED');
        if(hook?.action==='ask'&&!(await wait(input.requestPermission({tool:planId,detail:'Update approved Plan state',forceFresh:true}))))throw new Error('HARNESS_TOOL_DENIED');
        await wait(modules.ensureActive());
        signal.throwIfAborted();
        input.emit({type:'tool-call',tool:planId,callId,text:planId,phase:'running'});
        try{
          const value=await wait(input.planControl(action.input));
          input.emit({type:'tool-result',tool:planId,callId,outcome:'success',text:'Plan operation saved'});
          event={kind:'tool-result',id:planId,value};
        }catch{
          input.emit({type:'tool-result',tool:planId,callId,outcome:'error',text:'Plan operation refused'});
          event={kind:'tool-result',id:planId,value:{error:'PLAN_OPERATION_REFUSED'}};
        }
        continue;
      }
            if(action.id===SESSION_ACTIONS_ID && journalAvailable){
        const callId=randomUUID();
        input.emit({type:'tool-call',tool:SESSION_ACTIONS_ID,callId,text:'Read current session journal',phase:'requested'});
        try {
          const value=await wait(runCoreSessionActions(input,action.input,callId,modules.ensureActive));
          input.emit({type:'tool-result',tool:SESSION_ACTIONS_ID,callId,text:'Journal read',outcome:'success'});
          event={kind:'tool-result',id:action.id,value};
        }catch(error){input.emit({type:'tool-result',tool:SESSION_ACTIONS_ID,callId,text:'Journal read refused',outcome:'error'});throw error;}
        continue;
      }
      const name = tool ? harnessToolPermissionId(modules.toolset!,tool.id) : action.id;
      const callId = randomUUID();
                  if (tool) await wait(authorizeCoreChatAction(input,name,action.input,callId,{isolated:true,detail:'Execute selected isolated tool: '+descriptor.description}));
      signal.throwIfAborted();
      await wait(modules.ensureActive());
      input.emit({ type: 'tool-call', tool: name, callId, text: name, phase: 'running', input: sanitizeTomnyToolInput(name,action.input) });
      let worker: Awaited<ReturnType<typeof openHarnessWasm>> | undefined;
      try {
                if (tool) worker = await openHarnessWasm(tool.wasm, signal);
        const value = worker ? await worker.invoke(action.input) : await wait(dispatcher!.invoke(action.id, action.input as Record<string, unknown>, callId));
        if (Buffer.byteLength(JSON.stringify(value) ?? '') > 262144) throw new Error('HARNESS_PAYLOAD_LIMIT');
        if (descriptor.outputType === 'text' && typeof value !== 'string') throw new Error('HARNESS_TOOL_OUTPUT_INVALID');
                await wait(modules.ensureActive());
        signal.throwIfAborted();
        input.emit({ type: 'tool-result', tool: name, callId, outcome: 'success', text: 'Tool completed' });
        event = { kind: 'tool-result', id: action.id, value };
      } catch (error) {
        input.emit({ type: 'tool-result', tool: name, callId, outcome: 'error', text: 'Tool failed' });
        throw error;
      } finally { await worker?.close(); }
    }
    throw new Error('HARNESS_STEP_BUDGET');
  } finally {
    clearTimeout(timer);
    input.signal.removeEventListener('abort', abort);
        await execution?.close();
    await dispatcher?.close();
  }
}
