/**
 * @license
 * Copyright 2025 Tomny (github.com/VNDT1625/OmniAgent)
 * SPDX-License-Identifier: Apache-2.0
 */

import type { ExperimentalCoreModel, ExperimentalPermissionMode } from '../experimentalCoreProtocol';
import type { CliCommandDiscovery } from '@/common/chat/slash/types';

import type { ResolvedAttachmentDelivery } from '@process/services/agentChat/attachments';

export type CoreAdapterProtocol =
  | 'tomny-json-stream'
  | 'codex-app-server'
  | 'acp'
  | 'openclaw-gateway'
  | 'loopback-openai'
  | 'tomny-remote-v1';

export type CoreAdapterDefinition = {
  id: string;
  name: string;
  protocol: CoreAdapterProtocol;
  candidates: string[];
  args: string[];
  detail: string;
  runnable: boolean;
};

export type DetectedCoreTarget = CoreAdapterDefinition & {
  detected: boolean;
  available: boolean;
  command?: string;
  /** A validated destination hostname for a remote target; credentials are never included. */
  networkHost?: string;
};

export type CoreAdapterEvent =
  | { type: 'delta'; text: string; mode?: 'append' | 'replace' }
  | { type: 'status'; text: string }
  /** Housekeeping the person should see, such as a changed model or mode; never part of the model's reasoning. */
  | { type: 'notice'; text: string }
  | { type: 'thinking'; text: string }
  | { type: 'step'; text: string }
  | {
      type: 'tool-call';
      text: string;
      tool: string;
      callId?: string;
      phase?: 'requested' | 'running';
      /** Original arguments supplied to the tool. Kept separate from the human-readable text. */
      input?: unknown;
    }
  | {
      type: 'tool-result';
      text: string;
      tool: string;
      callId?: string;
      outcome: 'success' | 'error';
      /** Arguments echoed by the provider, when the protocol includes them. */
      input?: unknown;
    };

/** Tool-name hints supplied by each MCP toolset, not full schemas or a grant. */
export type CoreMcpToolGuideEntry = Readonly<{ name: string; description?: string }>;

export type CoreMcpServer =
  | {
      name: string;
      transport?: 'sse' | 'http' | 'streamable_http';
      url: string;
      headers?: Array<{ name: string; value: string }>;
                  deferred?: boolean;
      /** Originating registry entry; used to reject stale package snapshots after uninstall. */
      registryId?: string;
      toolGuide?: readonly CoreMcpToolGuideEntry[];
    }
  | {
      name: string;
      transport: 'stdio';
      cwd?: string;
      command: string;
      args?: string[];
      env?: Array<{ name: string; value: string }>;
                  deferred?: boolean;
      /** Originating registry entry; used to reject stale package snapshots after uninstall. */
      registryId?: string;
      toolGuide?: readonly CoreMcpToolGuideEntry[];
    };

export type CoreContextTool = {
  name: string;
  description: string;
  input_schema: Record<string, unknown>;
  deferred: boolean;
};

export type CoreContextSnapshot = {
  system: string;
  tools: CoreContextTool[];
  messages?: Array<Record<string, unknown>>;
  capabilitySummary?: string;
  workingMemory?: unknown;
  toolCache?: CoreContextTool[];
  agentContext?: string;
  personalContext?: string;
  history?: Array<{ role: 'user' | 'assistant'; text: string; timestamp: number }>;
};

export type CoreToolCatalogPolicy = {
  /** Surface mode exposes only the active surface patterns; Super aliases the unified catalog as tomny_*. */
  mode: 'surface' | 'super';
  patterns: string[];
};

/**
 * Keep one MCP server per case-insensitive name. The first source wins so a
 * surface capability cannot be shadowed by a later catalog duplicate.
 */
export const dedupeCoreMcpServers = (servers: readonly CoreMcpServer[]): CoreMcpServer[] => {
  const names = new Set<string>();
  const result: CoreMcpServer[] = [];
  for (const server of servers) {
    const name = server.name.trim();
    if (!name) throw new Error('MCP server name cannot be empty.');
    const key = name.toLowerCase();
    if (names.has(key)) continue;
    names.add(key);
    result.push({ ...server, name });
  }
  return result;
};

export type CoreCapabilityPermissionRequest = {
  tool: string;
  detail?: string;
};

/** One tool request as a PreToolUse hook sees it. `input` is already redacted for display. */
export type CoreToolHookCall = { tool: string; callId?: string; input?: unknown };

/**
 * What PreToolUse hooks decided. There is no `allow` on purpose (design 11.6 item 1): `none` means no opinion,
 * so the permission mode, the grant store and the person still decide. `ask` forces a fresh question.
 */
export type CoreToolHookVerdict =
  | { action: 'none' }
  | { action: 'deny'; reason: string }
  | { action: 'ask'; reason?: string; detail?: string };

/** Immutable parent execution boundary used only while resolving trusted live capability hosts. */
export type CoreCapabilityHostContext = Readonly<{
  /** Exact governed Run that resolved this live host; never renderer-supplied. */
  requestId?: string;
  /** Main-owned conversation identity used for output publication. */
  conversationId?: string;
  sessionId: string;
  workspace: string;
  surface: string;
  permissionMode: Exclude<ExperimentalPermissionMode, 'full-access'>;
  /** Tool-name patterns the conversation's catalog allows; hosts that list tools answer for these only. */
  toolPatterns?: readonly string[];
  requestPermission?: (request: CoreCapabilityPermissionRequest) => Promise<boolean>;
}>;

export type CoreReportedUsage = {totalTokens:number;inputTokens?:number;outputTokens?:number};
export type CoreRunInput = {
  /** Main-owned stable identity for recovery of package harness turns. */
  harnessTurn?: { requestId: string; index: number };
  /** Host-only, provider/CLI-reported terminal usage. Absent is unknown, never zero. */
  onReportedUsage?: (usage:CoreReportedUsage)=>void;
  /** Main-owned scoped Plan control, never provided by package or renderer. */
    planControl?: (input:unknown)=>Promise<unknown>;
  /** Main-owned current session journal; never accepts a session id from a module. */
  sessionActions?: (input:unknown)=>Promise<{session_scoped:true;entries:Array<Record<string,unknown>>}>;
    sessionId: string;
  target: DetectedCoreTarget;
  /** Main-owned opt-in: retain one private provider session per chat conversation, never across chats. */
  persistentSession?: boolean;
  /** Main-owned conversation binding for the placeholder gate (AP-17). Absent: a secret placeholder is refused. */
  conversationId?: string;
    prompt: string;
  /** Main-selected optional conversation context; only the direct local adapter may omit it. */
  localOptionalContext?: string;
  workspace: string;
  modelKey?: string;
  permissionMode: ExperimentalPermissionMode;
  /** Surface selected by the host UI; adapters may use it to resolve a capability harness. */
  surface?: string;
  mcpServers?: CoreMcpServer[];
    toolCatalog?: CoreToolCatalogPolicy;
  /** Main-only exclusive tool broker. No native translation or fallback may bypass it. */
  exclusiveToolCall?: (name: string, input: unknown, callId: string) => Promise<string>;

  /** Integrity-checked, per-run attachment payload; never persisted or exposed through IPC. */
    attachments?: ResolvedAttachmentDelivery;
  /** Main-only shared per-conversation secret reference executor; never exposed to WASM. */
  placeholderGate?: import('@process/services/agentChat/permission/placeholderToolGate').PlaceholderToolGate;
  signal: AbortSignal;
  emit: (event: CoreAdapterEvent) => void;
  /** Main-only: forceFresh requires a question even with an allow grant; allowByMode applies the native automatic approval policy. Neither overrides a denial. */
  requestPermission: (request: { tool: string; detail?: string; forceFresh?: boolean; allowByMode?: boolean }) => Promise<boolean>;
  /**
   * Set only for an adapter that sees every tool request before the tool runs and can refuse it (the native
   * Tomny adapter). Other adapters leave it unused; their hooks run inside `requestPermission`.
   */
  preToolUse?: (call: CoreToolHookCall) => Promise<CoreToolHookVerdict>;
};

export type CoreContextInspectionInput = {
  sessionId: string;
  target: DetectedCoreTarget;
  workspace: string;
  modelKey?: string;
  permissionMode: ExperimentalPermissionMode;
  surface?: string;
  mcpServers?: CoreMcpServer[];
  toolCatalog?: CoreToolCatalogPolicy;
};

export type CoreAdapter = {
  protocol: CoreAdapterProtocol;
  /** False when the host must rehydrate canonical session history on every turn. */
  retainsConversationHistory?: boolean;
    listModels: (target: DetectedCoreTarget, workspace?: string, forceRefresh?: boolean) => Promise<ExperimentalCoreModel[]>;
  /** Optional provider-native command discovery; never execute a prompt to discover commands. */
    listCommands?: (
    target: DetectedCoreTarget,
    workspace: string,
    logicalSessionId?: string,
    onUpdate?: (value: CliCommandDiscovery) => void
  ) => Promise<CliCommandDiscovery>;
  releaseCommands?: (logicalSessionId: string) => void;
  /** Resolve the selected model's credential-bearing destination in Main before a Hub network grant. */
  networkHostForModel?: (modelKey?: string) => Promise<string | undefined>;
  inspectContext?: (input: CoreContextInspectionInput) => Promise<CoreContextSnapshot>;
    run: (input: CoreRunInput) => Promise<void>;
  /** Optional best-effort idle-only reclaim; active work and startup are protected. */
  reclaimIdleResources?: (pressure: 'constrained' | 'critical') => void;
  dispose: () => Promise<void>;
};

export type ExecutableResolver = (candidates: string[]) => Promise<string | null>;

/** Quote only for the diagnostic label; commands are spawned without interpolating prompts. */
export const formatSpawnLabel = (target: DetectedCoreTarget): string =>
  [target.command ?? target.candidates[0], ...target.args].filter(Boolean).join(' ');

export const errorMessage = (error: unknown): string => {
  if (error instanceof Error && error.message.trim()) return error.message;
  return String(error);
};

export const emptyModels = async (): Promise<ExperimentalCoreModel[]> => [];

/** Resolve the explicit workspace selected by the user; never fall back to the app directory. */
export const requireWorkspace = (workspace: string): string => {
  const resolved = workspace.trim();
  if (!resolved) throw new Error('Select a workspace before starting the agent.');
  return resolved;
};

export const throwIfAborted = (signal: AbortSignal): void => {
  if (signal.aborted) throw new Error('The request was cancelled.');
};
