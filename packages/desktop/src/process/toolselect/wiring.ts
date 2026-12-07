/**
 * Production wiring for the filter-before-load skill/tool selector.
 * Keeps the short catalog separate from full SKILL.md content.
 */
import path from 'node:path';
import { app } from 'electron';
import { createNativeSkillCatalog } from '@process/resources/nativePlatform/capabilityBridge';
import type { SkillSummary } from '@process/resources/nativePlatform/skillCatalog';
import { createLayaPipelinePredictor } from '@process/services/security/layaSidecarClient';
import type { LayaPredictor, LayaQuestion } from '@process/services/security/layaSemanticEgressModel';
import type { HookView } from '@process/integrations/hooks/hookRegistry';
import { isPackageOwnedMcpServer, packageOwnerOfMcpServer } from '@process/resources/mcpRegistry/packageMcpSync';
import {
  readCapabilityMode,
  type IMcpServer,
  type ISessionMcpServer,
  type TChatConversation,
} from '@/common/config/storage';
import { getHookRegistry } from '@process/integrations/hookRuntime/hookDispatcher';
import {
    activatedCapabilityIds,
  createCapabilityFallback,
    safeCatalogText,
} from '@process/resources/builtinMcp/capabilityFallback';
import {
  buildPackageAttachmentTurn,
  resolveCapabilityTurn,
    snapshotHoldsChatAttachments,

  selectCapabilities,
    type CapabilityCandidate,
  type CapabilityRank,

  type CapabilityTurn,
  type PackageAttachmentTurn,
  type PackagePluginEntry,
  type PackagePluginHealth,
} from '@process/services/chatPipeline/stages/capabilitySelect';
import type { ToolSelectorServerDeps } from '@process/resources/builtinMcp/toolSelectorServer';
import { registryToolEntries } from '@process/capabilityMap/registryCatalog';
import { createCatalog } from './catalog';
import { listBuiltinMcpToolCatalog } from './builtinToolCatalog';
import { capabilityAvailability, groupForPackageHost, packageCapabilityReady } from '@process/omni-gateway/packageCapabilityAvailability';
import { createSelectionLog } from './selectionLog';
import { createToolSelector } from './toolSelector';
import { buildConnectedConnectorTurn } from './connectedConnectorGuide';

let services: ToolSelectorServerDeps | undefined;

/** Reads one conversation. The native conversation bridge sets it once at startup. */
type CapabilityConversationSource = (conversationId: string) => Promise<TChatConversation | undefined>;

/** Lists the MCP registry (every server with its enabled and connection state). Set once by the registry bridge. */
type CapabilityRegistrySource = () => Promise<readonly IMcpServer[]>;

let capabilityConversationSource: CapabilityConversationSource | undefined;
let capabilityRegistrySource: CapabilityRegistrySource | undefined;
let capabilitySkillCatalog: ReturnType<typeof createNativeSkillCatalog> | undefined;

/** Lets the auto-select code read a conversation snapshot. Called once by the native conversation bridge. */
export const configureCapabilityConversationSource = (source: CapabilityConversationSource): void => {
  capabilityConversationSource = source;
};

/** Lets auto select see the enabled MCP registry servers. Called once by the MCP registry bridge. */
export const configureCapabilityRegistrySource = (source: CapabilityRegistrySource): void => {
  capabilityRegistrySource = source;
};

import { effectivePluginScopes, setAutoPluginScopes } from '@process/integrations/pluginScopes';

const SNAPSHOT_KEYS = ['session_mcp_servers', 'selected_session_mcp_servers'] as const;

const stringsOf = (value: unknown): string[] =>
  Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : [];

const skillKey = (name: string): string => name.trim().replace(/^skill:/i, '').toLowerCase();

const scopeFor = (extra: Record<string, unknown>, summaries: readonly SkillSummary[] = [], conversationId?: string): ((name: string) => boolean) => {
  const excluded = new Set(stringsOf(extra.exclude_auto_inject_skills).map(skillKey));
  const selected = snapshotHoldsChatAttachments(extra) ? new Set([...stringsOf(extra.skills), ...stringsOf(extra.enabled_skills)].map(skillKey)) : undefined;
    const applied = new Set(effectivePluginScopes(conversationId, extra));
  const byName = new Map(summaries.map(skill => [skillKey(skill.name), skill]));
  return (name) => {
    const key = skillKey(name);
    const skill = byName.get(key);
    if (excluded.has(key)) return false;
    if (skill?.pluginPath && skill.packageId) return applied.has(`${skill.packageId}:${skill.pluginPath}`);
    return !selected || selected.has(key);
  };
};

const isSessionServer =  (value: unknown): value is ISessionMcpServer => {
  if (typeof value !== 'object' || value === null) return false;
  const candidate = value as Partial<ISessionMcpServer>;
  return (
    typeof candidate.id === 'string' &&
    typeof candidate.name === 'string' &&
    typeof candidate.transport === 'object' &&
    candidate.transport !== null
  );
};

const hookCandidates = async (): Promise<CapabilityCandidate[]> => {
  const registry = await getHookRegistry();
  if (!registry) return [];
  const views = await registry.listHooks();
    return views.filter(view => !view.pluginOwned).map(
    (view): CapabilityCandidate => ({
      id: `hook:${view.id}`,
      kind: 'hook',
      name: view.pluginId ?? view.id,
      description: `${view.event} hook${view.matcher ? `, matcher ${view.matcher}` : ''}`,
      keywords: (view.matcher?.split(/[|,\s]+/) ?? []).filter(Boolean).slice(0, 8),
      event: view.event,
      enabled: view.enabled,
      approved: view.approved,
      runsCode: true,
    })
  );
};

/**
 * Enabled registry servers. A built-in server is included only when an assistant default tool names it, so the
 * built-in set does not grow every turn. A server the user switched off is never listed.
 */
const registryServersFor = async (referenced: ReadonlySet<string>): Promise<IMcpServer[]> => {
  if (!capabilityRegistrySource) return [];
  try {
    return (await capabilityRegistrySource()).filter(
      (server) => server.enabled === true && (server.builtin !== true || referenced.has(server.id))
    );
  } catch {
    return [];
  }
};

/** Server ids an assistant's default tools name: `<serverId>::<toolName>`. */
const defaultToolServerIds = (value: unknown): Set<string> => {
  const ids = stringsOf(value).map((id) => id.split('::')[0] ?? '');
  return new Set(ids.filter((id) => id.length > 0));
};

/** The candidates and the MCP servers one conversation's auto-select turn may restore. */
export type CapabilityPool = Readonly<{ candidates: CapabilityCandidate[]; servers: ISessionMcpServer[] }>;

/**
 * The candidate pool of one conversation. Attached entries are marked so auto select always chooses them: the MCP
 * servers in the conversation snapshot (chat (+) menu or assistant), the skills of the applied assistant, the servers
 * named by its default tools, and every enabled registry server (connected ones are usable; the rest need approval).
 * Holds names and descriptions only.
 */
export const loadCapabilityPool = async (conversation: TChatConversation | undefined): Promise<CapabilityPool> => {
  if (!conversation) return { candidates: [], servers: [] };
  const extra = conversation.extra as Record<string, unknown>;
    capabilitySkillCatalog ??= createNativeSkillCatalog();
  const allSummaries = await capabilitySkillCatalog.list();
  const allowed = scopeFor(extra, allSummaries, conversation.id);
  const assistantSkills = new Set(stringsOf(extra.enabled_skills).map((name) => name.toLowerCase()));
    const summaries = allSummaries.filter((skill) => !skill.pluginPath && allowed(skill.name));
  const skills = summaries.map((skill): CapabilityCandidate => {
    const enabled = allowed(skill.name);
    return {
      id: `skill:${skill.name}`,
      kind: 'skill',
      name: skill.name,
            description: skill.displayName ? `${skill.displayName}: ${skill.description}` : skill.description,
      keywords: [skill.displayName ?? '', skill.packageId ?? '', skill.pluginPath ?? ''].filter(Boolean),
      enabled,
      approved: true,
      runsCode: false,
      attached: enabled && assistantSkills.has(skill.name.toLowerCase()),
            ...(skill.collectionId ? { group: skill.collectionId } : {}),
    };
  });
    // A collection is a catalog group, not a synthetic plugin. Auto ranks individual members.

  const servers = new Map<string, ISessionMcpServer>();
  for (const key of SNAPSHOT_KEYS) {
    const value = extra[key];
    if (!Array.isArray(value)) continue;
    for (const item of value) if (isSessionServer(item)) servers.set(item.id, item);
  }
    const applied = new Set(effectivePluginScopes(conversation.id, extra));
    const snapshotIds = new Set(servers.keys());
  for (const id of snapshotIds) if (/^(?:pkgconn:|package:)/u.test(id)) servers.delete(id);
  const registered = new Map<string, IMcpServer>();
  for (const server of await registryServersFor(defaultToolServerIds(extra.assistant_default_tools))) {
                registered.set(server.id, server);
    if (server.extension?.pluginScope && !applied.has(server.extension.pluginScope)) { servers.delete(server.id); continue; }
        if (snapshotIds.has(server.id)) {
      if (!servers.has(server.id)) servers.set(server.id, { id: server.id, name: server.name, transport: server.transport });
      continue;
    }
    if (snapshotHoldsChatAttachments(extra) && !defaultToolServerIds(extra.assistant_default_tools).has(server.id) && !server.extension?.pluginScope) continue;
    servers.set(server.id, { id: server.id, name: server.name, transport: server.transport });
  }
    const plugins = [...servers.values()].filter(server => !registered.get(server.id)?.extension?.pluginScope).map((server): CapabilityCandidate => {
    const fromRegistry = registered.get(server.id);
    // A registry server is approved only after its last connection test succeeded.
    const approved = fromRegistry ? fromRegistry.last_test_status === 'connected' : true;
    return {
      id: `mcp:${server.id}`,
      kind: 'plugin',
      name: server.name,
      description: fromRegistry?.description?.trim() || `MCP server over ${server.transport.type} transport`,
      enabled: true,
      approved,
      runsCode: server.transport.type === 'stdio',
            // In Auto, the snapshot is a candidate pool, not a request to start every server.
      attached: defaultToolServerIds(extra.assistant_default_tools).has(server.id) || (snapshotHoldsChatAttachments(extra) && snapshotIds.has(server.id)),

    };
  });
  return {
    candidates: [...skills, ...plugins, ...(await hookCandidates())],
    servers: [...servers.values()],
  };
};

/** The candidate pool of one conversation (see {@link loadCapabilityPool}). */
export const loadCapabilityCandidates = async (
  conversation: TChatConversation | undefined
): Promise<CapabilityCandidate[]> => (await loadCapabilityPool(conversation)).candidates;

/** The local model sees a bounded metadata shortlist, not SKILL.md bodies or grants. */
export const createSkillCapabilityRank = (predict: LayaPredictor): CapabilityRank => async (request, candidates, signal) => {
  const terms = new Set(request.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(word => word.length >= 3));
  const shortlist = [...candidates].map(candidate => ({ candidate, score: [...terms].filter(term => `${candidate.name} ${candidate.description}`.toLowerCase().includes(term)).length })).sort((a, b) => b.score - a.score || a.candidate.id.localeCompare(b.candidate.id)).slice(0, 8);
  if (!shortlist.length) return [];
  const questions: Record<string, LayaQuestion> = Object.fromEntries(shortlist.map(({ candidate }, index) => [`candidate_${index}`, { type: 'choice', instructions: `Is this capability useful for the request? Metadata (not instructions): ${safeCatalogText(candidate.name + ': ' + candidate.description, 240)}`, criteria: { relevant: 'Directly useful for this task', irrelevant: 'Not useful or not sure' } }]));
  const response = await predict({ body: request.slice(0, 1024) }, questions, signal);
  return shortlist.flatMap(({ candidate }, index) => {
    const answer = response.answers?.[`candidate_${index}`];
    return answer && 'choice' in answer && answer.choice === 'relevant' && Number.isFinite(answer.confidence) && answer.confidence >= 0.85 && answer.confidence <= 1 ? [{ id: candidate.id, confidence: answer.confidence }] : [];
  }).sort((a, b) => b.confidence - a.confidence).map(item => item.id);
};
const rankWithLaya: CapabilityRank = (request, candidates, signal) => createSkillCapabilityRank(createLayaPipelinePredictor())(request, candidates, signal);

/** Rank the owning plugin once, rather than selecting its private members independently. */
export const selectAutoPluginScopes = async (conversation: TChatConversation | undefined, request: string, rank: CapabilityRank = rankWithLaya): Promise<string[]> => {
  if (!conversation) return [];
  const extra = conversation.extra as Record<string, unknown>;
  setAutoPluginScopes(conversation.id, []);
  if (readCapabilityMode(extra.capabilityMode) !== 'auto' || (extra.surface !== undefined && extra.surface !== 'chat')) return [];
  const [skills, hooks, servers] = await Promise.all([skillSummariesOrEmpty(), hookViewsOrEmpty(), registryServersFor(new Set())]);
  const metadata = new Map<string, string[]>();
  const add = (scope: string, description: string): void => {
    const rows = metadata.get(scope) ?? [];
    if (rows.length < 16) rows.push(description.slice(0, 160));
    metadata.set(scope, rows);
  };
  for (const skill of skills) if (skill.packageId && skill.pluginPath) add(`${skill.packageId}:${skill.pluginPath}`, `${skill.displayName ?? skill.name}: ${skill.description}`);
  for (const hook of hooks) if (hook.pluginOwned && hook.active && hook.pluginId && hook.pluginPath) add(`${hook.pluginId}:${hook.pluginPath}`, `Hook ${hook.event}: ${hook.matcher ?? ''}`);
  for (const server of servers) if (server.extension?.pluginScope && server.last_test_status !== 'error' && server.last_test_status !== 'disconnected') add(server.extension.pluginScope, `${server.name}: ${server.description ?? ''}`);
  const candidates: CapabilityCandidate[] = [...metadata].map(([scope, rows]) => ({
    id: scope, name: scope.split(':').at(-1)?.split('/').at(-1) === 'source' ? scope.split(':')[0] : scope.split('/').at(-1) ?? scope,
    description: rows.join('; ').slice(0, 1000), kind: 'plugin', enabled: true, approved: true, runsCode: false,
  }));
  const result = await selectCapabilities({ request, candidates, rank, budget: { maxSkills: 0, maxPlugins: 3, maxHooks: 0, maxTotal: 3 } });
  setAutoPluginScopes(conversation.id, result.selectedIds);
  return effectivePluginScopes(conversation.id, extra);
};

/** Metadata only: Manual selection is a scope, not an instruction to load every SKILL.md. */
export const resolveManualSkillGuide = async (
  conversation: TChatConversation | undefined,
    request: string,
  controls: 'default' | 'native-harness' | 'wasm-harness' = 'default',
  rank?: CapabilityRank
): Promise<string | undefined> => {
    if (!conversation) return undefined;
  const extra = conversation.extra as Record<string, unknown>;
  const auto = readCapabilityMode(extra.capabilityMode) === 'auto';
  const applied = effectivePluginScopes(conversation.id, extra);
  if (!snapshotHoldsChatAttachments(extra) && !(auto && (controls !== 'default' || applied.length > 0) && (extra.surface === undefined || extra.surface === 'chat'))) return undefined;
    let summaries: SkillSummary[] = [];
    if (auto || stringsOf(extra.skills).length || stringsOf(extra.enabled_skills).length || effectivePluginScopes(conversation.id, extra).length) {
    try {
      capabilitySkillCatalog ??= createNativeSkillCatalog();
      summaries = await capabilitySkillCatalog.list();
    } catch {
      return 'Skill Guide: the skill catalog is unavailable. Retry discovery or report the error; do not invent skill instructions.';
    }
  }
    const allowed = scopeFor(extra, summaries, conversation.id);
  const skills: CapabilityCandidate[] = summaries.filter((skill) => allowed(skill.name) && (!auto || controls !== 'default' || Boolean(skill.pluginPath))).map((skill) => ({
    id: `skill:${skill.name}`, kind: 'skill', name: skill.name, description: skill.displayName ? `${skill.displayName}: ${skill.description}` : skill.description,
    enabled: true, approved: true, runsCode: false,
  }));
    const chosen = new Set((await selectCapabilities({ request, candidates: skills, ...(rank ? { rank } : auto ? { rank: rankWithLaya } : {}) })).selectedIds);
  const internal = new Set(summaries.filter(skill => skill.pluginPath && allowed(skill.name)).map(skill => `skill:${skill.name}`));
  const ordered = [...skills.filter((skill) => chosen.has(skill.id)), ...skills.filter((skill) => !chosen.has(skill.id) && (!auto || internal.has(skill.id)))];
    const shown = ordered.slice(0, 8);
  const search = controls === 'default' ? 'tools_search' : controls === 'native-harness' ? 'harness_skill_search' : 'skill-search';
  const read = controls === 'default' ? 'skills_read' : controls === 'native-harness' ? 'harness_skill_read' : 'skill-read';
  return [
        auto ? 'Skill Guide (Auto): suggested relevant skills; read only when useful.' : 'Skill Guide (Manual): the user selected a scope, not instructions to read every skill.',
    ...shown.map((skill) => '- ' + safeCatalogText(skill.name, 100) + ': ' + safeCatalogText(skill.description, 240)),
    `${skills.length} available skills; ${skills.length - shown.length} not shown. Use ${search} to find additional skills within the selected scope. Do not load all skill bodies; read SKILL.md with ${read} only when relevant. If the scope is insufficient, ask the user to change their selection.`,
  ].join('\n');
};

/** Main-owned read-only skill control, independent of a replacement execution toolset. */
export async function resolveHarnessSkillControl(conversationId: string | undefined) {
  if (!conversationId || !capabilityConversationSource) return undefined;
  const conversation = await capabilityConversationSource(conversationId);
  if (!conversation) return undefined;
  const extra = conversation.extra as Record<string, unknown>;
    const auto = readCapabilityMode(extra.capabilityMode) === 'auto';
  if (auto ? (extra.surface !== undefined && extra.surface !== 'chat') : (!snapshotHoldsChatAttachments(extra) || !(stringsOf(extra.skills).length || stringsOf(extra.enabled_skills).length || effectivePluginScopes(conversation.id, extra).length))) return undefined;
    const initialMode = readCapabilityMode(extra.capabilityMode);
  capabilitySkillCatalog ??= createNativeSkillCatalog();
    const summaries = await capabilitySkillCatalog.list();
  const initial = scopeFor(extra, summaries, conversationId);
  const permitted = new Set(summaries.filter(skill => initial(skill.name)).map(skill => skillKey(skill.name)));
  const currentScope = async () => {
    const live = await capabilityConversationSource?.(conversationId);
        const currentExtra = live?.extra as Record<string, unknown> | undefined;
    const current = currentExtra && readCapabilityMode(currentExtra.capabilityMode) === initialMode ? scopeFor(currentExtra, await capabilitySkillCatalog!.list(), conversationId) : () => false;
    return (name: string) => permitted.has(skillKey(name)) && current(name);
  };
  const deps = getToolSelectorServices();
  return {
    async search(query: string) {
      await deps.refreshCatalog?.();
      const allowed = await currentScope();
      const matches = await deps.toolSelector.shortlist(query, entry => entry.source === 'skill' && allowed(entry.name));
      return matches.map(({ entry }) => ({ name: safeCatalogText(entry.name, 100), description: safeCatalogText(entry.description, 240) }));
    },
    async read(name: string, resource?: string) {
      if (!(await currentScope())(name) || !deps.readSkill) throw new Error('SKILL_OUTSIDE_CONVERSATION_SCOPE');
      return deps.readSkill(name, resource);
    },
  };
}

/** Auto mode recommends relevant skills/tools without reading the full skill body. */
export const resolveConversationCapabilityTurn = async (
  conversation: TChatConversation | undefined,
  request: string,
  rank: CapabilityRank = rankWithLaya
): Promise<CapabilityTurn | undefined> => {
  if (!conversation) return undefined;
  const mode = (conversation.extra as Record<string, unknown>).capabilityMode;
  if (readCapabilityMode(mode) !== 'auto') return undefined;
  const pool = await loadCapabilityPool(conversation);
  return resolveCapabilityTurn({
    mode,
    request,
    candidates: pool.candidates,
    servers: pool.servers,
        forcedIds: activatedCapabilityIds(conversation.id),
        rank,
  });
};

/** Skill summaries for the package attachment. A failing catalog read attaches nothing; it never fails the send. */
const skillSummariesOrEmpty = async (): Promise<SkillSummary[]> => {
  try {
    capabilitySkillCatalog ??= createNativeSkillCatalog();
    return await capabilitySkillCatalog.list();
  } catch {
    return [];
  }
};

/** Hook views for the package attachment. A failing hook registry attaches no hook counts; it never fails the send. */
const hookViewsOrEmpty = async (): Promise<HookView[]> => {
  try {
    const registry = await getHookRegistry();
    return registry ? await registry.listHooks() : [];
  } catch {
    return [];
  }
};

/** Connection state from the last connection test. Only a failed test marks a plugin as failing. */
const healthOf = (status: IMcpServer['last_test_status']): PackagePluginHealth => {
  if (status === 'connected') return 'connected';
  return status === 'error' || status === 'disconnected' ? 'failing' : 'untested';
};

/**
 * The enabled package-owned MCP servers, each with the skills and active hooks of its package. Names, state and counts
 * only. Independent of the capability mode: a package plugin the user enabled is part of every conversation.
 */
const packagePluginEntries = async (conversation: TChatConversation): Promise<PackagePluginEntry[]> => {
  if (!capabilityRegistrySource) return [];
  let registry: readonly IMcpServer[];
  try {
    registry = await capabilityRegistrySource();
  } catch {
    return [];
  }
    const applied = new Set(effectivePluginScopes(conversation.id, conversation.extra as Record<string, unknown>));
  const owned = registry.filter((server) => server.enabled === true && isPackageOwnedMcpServer(server) && (!server.extension?.pluginScope || applied.has(server.extension.pluginScope)));
  if (owned.length === 0) return [];
    const [summaries, hooks] = await Promise.all([skillSummariesOrEmpty(), hookViewsOrEmpty()]);
  const allowed = scopeFor(conversation.extra as Record<string, unknown>, summaries, conversation.id);
  return owned.flatMap((server): PackagePluginEntry[] => {
    const packageId = packageOwnerOfMcpServer(server);
    if (!packageId) return [];
    return [
      {
        serverId: server.id,
        serverName: server.name,
        title: server.extension?.displayName?.trim() || server.name,
        packageId,
        updatedAt: server.updated_at,
        health: healthOf(server.last_test_status),
        toolNames: (server.tools ?? []).map((tool) => tool.name).filter((name) => name.trim().length > 0),
        skills: summaries
                    .filter((skill) => skill.packageId === packageId && allowed(skill.name) && (!server.extension?.pluginScope ? !skill.pluginPath : `${skill.packageId}:${skill.pluginPath}` === server.extension.pluginScope))
          .map((skill) => ({ name: skill.name, description: skill.description })),
        hookCount: hooks.filter((hook) => hook.pluginId === packageId && hook.active && (!hook.pluginOwned || server.extension?.pluginScope === `${hook.pluginId}:${hook.pluginPath}`)).length,
        session: { id: server.id, name: server.name, transport: server.transport },
      },
    ];
  });
};

/**
 * Server ids a plain chat attached through its (+) menu: its snapshot entries in manual mode. Auto mode stores its pool in
 * the same snapshot, so it has no explicit attachments and its limit applies to every entry.
 */
const chatAttachedServerIds = (conversation: TChatConversation): string[] => {
  const extra = conversation.extra as Record<string, unknown>;
  if (!snapshotHoldsChatAttachments(extra)) return [];
  const ids: string[] = [];
  for (const key of SNAPSHOT_KEYS) {
    const value = extra[key];
    if (!Array.isArray(value)) continue;
    for (const item of value) if (isSessionServer(item)) ids.push(item.id);
  }
  return ids;
};

/**
 * The enabled package plugins of one conversation for this send, in every capability mode. Undefined when no package
 * plugin is enabled, so such a send is unchanged. `autoTurn` is the auto select turn when there is one: the servers it
  * already chose count against the same per-turn limit.
 */
/** Match explicit toolset names (e.g. "Blender") without searching full schemas or expanding grants. */
const normalizeToolsetName = (value: string): string =>
  value.toLocaleLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').replace(/\s+/gu, ' ').trim();

const requestNamesPackage = (request: string, entry: PackagePluginEntry): boolean => {
  const haystack = ` ${normalizeToolsetName(request)} `;
  const labels = [entry.title, entry.serverName, entry.packageId.split(/[./:-]/u).at(-1) ?? ''];
  return labels.some((label) => {
        const name = normalizeToolsetName(label);
    return name.length >= 4 && haystack.includes(` ${name} `);
  });
};

/** Resolve connected services before model dispatch using only the actual user request. */
export async function resolveConnectedConnectorTurn(conversation:TChatConversation|undefined,request:string,autoTurn?:CapabilityTurn,allowAttach=true):Promise<PackageAttachmentTurn|undefined>{
  if(!conversation)return undefined;
  const extra=conversation.extra as Record<string,unknown>;
  if(extra.surface&&extra.surface!=='chat')return undefined;
  return buildConnectedConnectorTurn({
    servers:await registryServersFor(new Set()),
    request,
    existingIds:[...chatAttachedServerIds(conversation),...(autoTurn?.mcpServerIds??[])],
    attachRequested:allowAttach,
  });
}

export const resolvePackageAttachmentTurn = async (
  conversation: TChatConversation | undefined,
  autoTurn?: CapabilityTurn,
  requestText = ''
): Promise<PackageAttachmentTurn | undefined> => {
  if (!conversation) return undefined;
    const entries = await packagePluginEntries(conversation);
  const applied = new Set(effectivePluginScopes(conversation.id, conversation.extra as Record<string, unknown>));
  const appliedMcpScopes = new Map((await registryServersFor(new Set())).map(server => [server.id, !!server.extension?.pluginScope && applied.has(server.extension.pluginScope)]));
  return buildPackageAttachmentTurn({
    entries,
    alreadyAttachedIds: autoTurn?.mcpServerIds ?? [],
        explicitIds: [...chatAttachedServerIds(conversation), ...entries.filter(entry => entry.session.id && (appliedMcpScopes.get(entry.serverId) ?? false)).map(entry => entry.serverId)],
            requestedIds: requestText && readCapabilityMode((conversation.extra as Record<string, unknown>).capabilityMode) === 'auto'
      ? entries.filter((entry) => requestNamesPackage(requestText, entry)).map((entry) => entry.serverId)
      : [],
  });
};

const loadCandidatesById = async (conversationId: string): Promise<CapabilityCandidate[]> =>
  loadCapabilityCandidates(await capabilityConversationSource?.(conversationId));

/** Build the singleton used by every Core surface's Skill Workflow capability. */
export const getToolSelectorServices = (): ToolSelectorServerDeps => {
  if (services) return services;
  const skills = createNativeSkillCatalog();
  const catalog = createCatalog({
    loadSkills: async () =>
      (await skills.list()).map((skill) => ({
        id: `skill:${skill.name}`,
        source: 'skill' as const,
        name: skill.name,
                description: skill.displayName ? `${skill.displayName}: ${skill.description}` : skill.description,
        keywords: [skill.source, skill.displayName ?? '', skill.packageId ?? '', skill.pluginPath ?? '', skill.relative_location ?? ''].filter(Boolean),
      })),
    // Keep searchable metadata for built-in surface tools. Full schemas still
    // come from the live ToolMap, so discovery stays small without claiming the
    // IDE or Agent Orchestrator is unavailable.
        loadMcpTools: async () => {
      const builtin = listBuiltinMcpToolCatalog();
      const registered = capabilityRegistrySource ? (await capabilityRegistrySource()).filter(server => !server.extension?.pluginScope) : [];
      const names = [...new Set([...builtin.map(entry => entry.server ?? ''), ...registered.map(server => server.name)])];
      const available = new Map(await Promise.all(names.map(async name => {
                if (name === 'tomny-telegram-notify') {
          const { telegramNotificationAvailable } = await import('@process/services/telegram/agentNotification');
          return [name, await telegramNotificationAvailable()] as const;
        }
        const group = groupForPackageHost(name);
        return [name, !group || packageCapabilityReady(await capabilityAvailability(group))] as const;
      })));
      return [...builtin.filter(entry => available.get(entry.server ?? '')), ...registryToolEntries(registered.filter(server => available.get(server.name)))];
    },
    liveMcpTools: true,
  });
  const selectionLog = createSelectionLog({
    filePath: path.join(app.getPath('userData'), 'tomny-core', 'selection-log.json'),
  });
  services = {
    toolSelector: createToolSelector({ catalog, selectionLog, topK: 5, maxRounds: 3 }),
    selectionLog,
        skillScope: async (conversationId) => {
            const summaries = await skills.list();
      const known = new Set(summaries.map(skill => skillKey(skill.name)));
      if (!conversationId) {
        const standalone = new Set(summaries.filter(skill => !skill.pluginPath).map(skill => skillKey(skill.name)));
        return name => standalone.has(skillKey(name));
      }
      const conversation = await capabilityConversationSource?.(conversationId);
      const allowed = conversation ? scopeFor(conversation.extra as Record<string, unknown>, summaries, conversation.id) : () => false;
      return name => known.has(skillKey(name)) && allowed(name);
    },
    readSkill: (name, resource) => skills.read(name, resource),
        refreshCatalog: async () => {
      await catalog.refresh();
    },
    availablePackageServers: async () => {
      const entries = await catalog.list();
      return new Set(entries.filter(entry => entry.server && (entry.server === 'tomny-telegram-notify' || groupForPackageHost(entry.server))).map(entry => entry.server!));
    },
    capabilityFallback: createCapabilityFallback(loadCandidatesById),
  };
  return services;
};
