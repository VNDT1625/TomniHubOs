/**
 * @license
 * Copyright 2025 Tomny (github.com/VNDT1625/OmniAgent)
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * The "IDE" profile of the Omni External MCP Gateway.
 *
 * A *profile* is a small interface — same shape every future profile (music,
 * browser, …) will implement — that knows how to build an {@link McpServer}
 * exposing four `omni_*` housekeeping tools plus a curated set of the
 * underlying app's real tools (here: `ide_*` / `team_*` / `db_*` /
 * `ide_memory_*` re-used from {@link createIdeServer}).
 *
 * The profile is INERT until `buildServer(deps)` is called by the host with a
 * fresh per-connection state machine. That gives us per-connection isolation
 * without per-connection allocation of the underlying services (which are
 * shared singletons).
 *
 * Process boundary: Main-process (Node.js / Electron). No DOM APIs.
 */

import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import * as path from 'node:path';
import { z } from 'zod';
import { registerOmniBlenderTools, type OmniBlenderBridge } from './omniBlenderTools';
import { registerOmniStorageTools, type OmniStorageBridge } from './omniStorageTools';
import { registerOmniCapabilityTools, OMNI_CAPABILITY_GROUPS, type OmniCapabilityBridge } from './omniCapabilityTools';
import { STORAGE_CLEANUP_TOOL, storageCleanupExternalAllowed } from '@/common/types/platform/storageCleanupTool';
import { PACKAGE_TOOL_CATALOG, PACKAGE_TOOL_CALL } from '@/common/types/platform/packageToolExposure';

import { createIdeServer, type IdeServerDeps } from '@package-apps/ide/process/mcp/ideServer';
import type { ToolGuard, ToolGuardResult } from '@package-apps/ide/process/mcp/ideServerToolGuard';
import { previewOmniToolInput, previewOmniToolOutput } from './omniToolPreview';
import { createOmniArtifactStore } from '@package-apps/ide/process/mcp/omniArtifactStore';
import { loadProjectRules } from '@package-apps/ide/process/workspace/rulesLoader';
import { buildWorkspacePrimer } from '@package-apps/ide/process/workspace/workspacePrimer';
import { buildOmniBootstrapResult } from './omniBootstrap';
import { runOmniWorkflowSmokeTest } from './omniWorkflowSmokeTest';
import { registerOmniWorkflowTools } from './omniWorkflowBridge';
import { OMNI_IDE_BASE_ALLOWLIST, OMNI_IDE_DANGEROUS_TOOLS, type OmniIdeAllowlistEntry } from './omniIdeAllowlist';
import type { OmniGatewayState } from './omniGatewayState';
import type { OmniRequestMode } from './omniGatewayHost';
import type { OmniToolPermissions } from './auth/authTypes';
import type { IResourceCoordinator } from '@process/resource/resourceCoordinator';
import type { LayaPredictor } from '@process/services/security/layaSemanticEgressModel';
import type { WorkflowLayaReadiness } from '@process/agentRuntime/agentMesh/workflow/workflowLayaDecision';

/** Canonical name advertised in the MCP `initialize` handshake. */
export const OMNI_IDE_SERVER_NAME = 'tomny-omni-ide';

/** Cross-tool guidance returned in the MCP server's `instructions` field. */
export const OMNI_IDE_SERVER_INSTRUCTIONS =
  'This server exposes Tomny IDE tools powered by the Tomny Agentic core. Before calling any tomny_/ide_/team_/db_ tool, ' +
  'call omni_bootstrap_session with clientName and chatName to obtain a sessionId and short usage guide. ' +
  'Pass sessionId with every later tool call. Use MCP tool schemas instead of guessing arguments. ' +
  'Detailed rules are available separately through omni_get_project_context or omni_get_active_guide. ' +
  'Tool permissions are enforced on every call.';

/** Per-connection deps the profile uses to build a server. */
export type OmniIdeProfileDeps = {
  /** Live state machine (shared across connections; sessionId scopes per-host). */
  state: OmniGatewayState;
  /** Workspace root the gateway serves. */
  rootPath: string;
  /** Whether the "dangerous tools" opt-in is currently on. */
  allowDangerous: boolean;
  /** Idle TTL surfaced in bootstrap policy. */
  sessionTtlMs: number;
  /** IDE server deps (already wired with all service singletons). */
    ideDeps: Omit<IdeServerDeps, 'toolGuard'>;
  /** Optional desktop-only adapter; rescue sidecars never bypass the Main connector gate. */
        blenderBridge?: OmniBlenderBridge;
  storageBridge?: OmniStorageBridge;
  capabilityBridge?: OmniCapabilityBridge;
    capabilityAuthenticated?: () => boolean;
  capabilityOAuthClientId?: string;
  getToolPermission?: (tool: string) => boolean | undefined;

  /**
   * Which auth mode authorised this server's transport. `external` connections
   * are restricted to the tighter {@link OMNI_IDE_EXTERNAL_ALLOWLIST_NAMES}
   * regardless of the user's `allowDangerous` flag.
   */
  mode?: OmniRequestMode;
  /**
   * Per-tool permission overrides. A tool mapped to `true` is explicitly
   * allowed (bypasses the dangerous-tools gate); `false` is explicitly denied
   * (even for a base/safe tool); absent falls back to the default policy.
   */
  toolPermissions?: OmniToolPermissions;
  /** Optional injection for controlled MCP integration tests. Production uses the global ResourceCoordinator. */
  workflowCoordinator?: Pick<IResourceCoordinator, 'requestLease' | 'releaseLease'>;
  workflowLayaPredictor?: LayaPredictor;
  workflowLayaPrepare?: (waitMs: number) => Promise<WorkflowLayaReadiness>;
};

export type OmniIdeResolvedAllowlist = {
  baseAllowlist: readonly OmniIdeAllowlistEntry[];
  dangerousTools: readonly OmniIdeAllowlistEntry[];
  baseNames: ReadonlySet<string>;
  dangerousNames: ReadonlySet<string>;
};

const hasOptionalToolDeps = (toolName: string, ideDeps: Omit<IdeServerDeps, 'toolGuard'>): boolean => {
  if (toolName.startsWith('team_') || toolName.startsWith('tomny_team_')) return ideDeps.teamEdit !== undefined;
  if (toolName.startsWith('db_')) return ideDeps.db !== undefined;
  if (toolName.startsWith('ide_memory_')) return ideDeps.memory !== undefined;
  if (toolName.startsWith('ide_secret_context_')) return ideDeps.repoSecrets !== undefined;
  if (toolName === 'ide_quick_test') return ideDeps.quickTest !== undefined;
  if (toolName.startsWith('ide_quick_test_')) return ideDeps.quickTestScenarios !== undefined;
  if (
    toolName === 'import_artifact_text' ||
    toolName === 'apply_artifact_edit' ||
    toolName === 'import_media_asset' ||
    toolName === 'list_artifacts' ||
    toolName === 'delete_artifact'
  ) {
    return ideDeps.artifactStore !== undefined;
  }
  return true;
};

export const resolveOmniIdeAllowlist = (ideDeps: Omit<IdeServerDeps, 'toolGuard'>): OmniIdeResolvedAllowlist => {
  const baseAllowlist = OMNI_IDE_BASE_ALLOWLIST.filter((tool) => hasOptionalToolDeps(tool.name, ideDeps));
  const dangerousTools = OMNI_IDE_DANGEROUS_TOOLS.filter((tool) => hasOptionalToolDeps(tool.name, ideDeps));
  return {
    baseAllowlist,
    dangerousTools,
    baseNames: new Set(baseAllowlist.map((tool) => tool.name)),
    dangerousNames: new Set(dangerousTools.map((tool) => tool.name)),
  };
};

/** Build the IDE-profile {@link McpServer} bound to the supplied deps. */
export const buildOmniIdeServer = (deps: OmniIdeProfileDeps): McpServer => {
  const ideDeps: Omit<IdeServerDeps, 'toolGuard'> = {
    ...deps.ideDeps,
    artifactStore: deps.ideDeps.artifactStore ?? createOmniArtifactStore({ rootPath: deps.rootPath }),
        onToolActivity: (sessionId, tool, args) => {
      const done = deps.state.beginTool(sessionId, tool, previewOmniToolInput(args));
      return done
        ? {
                        done: (failed: boolean, result?: unknown) => {
              if (failed) deps.state.failTool(sessionId);
              done(failed, result === undefined ? undefined : previewOmniToolOutput(result));
            },
          }
        : undefined;
    },
  };
  const effectiveDeps: OmniIdeProfileDeps = { ...deps, ideDeps };
  // The tool-guard is the only thing that makes the underlying ideServer
  // safe to expose externally: it refuses every tool call until the host has
  // bootstrapped + presented a matching sessionId, and refuses dangerous
  // tools when the opt-in flag is off.
  const toolGuard: ToolGuard = (toolName, args) => evaluateExternalTool(toolName, args, effectiveDeps);

  const server = createIdeServer({ ...ideDeps, toolGuard }) as McpServer;
  // The McpServer constructor inside createIdeServer omits `instructions`; we
  // can't retrofit a different one onto the same instance, so the host wraps
  // the SDK constructor below and registers the omni_* tools directly on the
  // already-built server (which is supported).
    registerOmniTools(server, effectiveDeps);
  registerOmniBlenderTools(server, {
    state: deps.state,
    bridge: deps.blenderBridge,
        permissions: deps.toolPermissions,
    getToolPermission: deps.getToolPermission,
  });

    registerOmniStorageTools(server, {
    state: deps.state, bridge: deps.storageBridge,
    authenticated: deps.capabilityAuthenticated,
    getToolPermission: name => deps.getToolPermission ? deps.getToolPermission(name) : deps.toolPermissions?.[name],
  });

    registerOmniCapabilityTools(server, {
    state: deps.state, bridge: deps.capabilityBridge,
    authenticated: deps.capabilityAuthenticated ?? (() => false),
    oauthClientId: deps.capabilityOAuthClientId,
    getToolPermission: name => deps.getToolPermission ? deps.getToolPermission(name) : deps.toolPermissions?.[name],
  });

  registerOmniWorkflowTools({
    server,
    ideDeps,
    state: deps.state,
    rootPath: deps.rootPath,
    mode: deps.mode,
    coordinator: deps.workflowCoordinator,
    layaPredictor: deps.workflowLayaPredictor,
    layaPrepare: deps.workflowLayaPrepare,
    authorizeChild: (tool, args) => evaluateExternalTool(tool, args, effectiveDeps),
  });

  // Registered AFTER createIdeServer patches server.tool with the external
  // session/tool-permission guard; this does not bypass gateway policy.
  server.tool(
    'tomny_workflow_smoke_test',
    'Run a read-only end-to-end Workflow v2 smoke test on the already-bound IDE workspace. It performs parallel MTUI reads, intentionally catches a missing-file error, tests custom JavaScript + DSL conditions, checkpoint, mailbox, resume and compact result delivery. Does not change files, run commands, or accept arbitrary scripts.',
    {
      sessionId: z
        .string()
        .optional()
        .describe(
          'Session ID returned by omni_bootstrap_session. Required to execute; missing values are rejected by the Gateway session guard.'
        ),
    },
    async () => {
      try {
        return jsonResult(await runOmniWorkflowSmokeTest(deps.rootPath, deps.ideDeps.ide));
      } catch (error) {
        return textErr(`Workflow smoke test failed: ${error instanceof Error ? error.message : String(error)}`);
      }
    }
  );
  return server;
};

/** Register the four `omni_*` housekeeping tools onto an existing server. */
const registerOmniTools = (server: McpServer, deps: OmniIdeProfileDeps): void => {
  const allowlist = resolveOmniIdeAllowlist(deps.ideDeps);

  server.tool(
    'omni_bootstrap_session',
    'CALL FIRST with clientName and chatName. Identify the client platform and the current conversation. If the exact title is unavailable use a short descriptive topic label; do not pretend it is the exact title. Sessions remain distinct even if labels match. Returns sessionId, workspace and guide. Pass sessionId on later calls.',
    {
      planningEnabled: z
        .boolean()
        .optional()
                .describe('Legacy compatibility only. Fetch detailed guidance separately.'),
      clientName: z.string().trim().min(1).max(80).describe('REQUIRED client platform, e.g. ChatGPT, Claude or Codex. Use Unknown if not known.'),
      chatName: z.string().trim().min(1).max(120).describe('REQUIRED conversation title if available, otherwise a concise topic label or Untitled Chat. Not a unique identifier.'),
    },
    async ({ clientName, chatName }) =>
      jsonResult(
        buildOmniBootstrapResult({
          rootPath: deps.rootPath,
          allowDangerous: deps.allowDangerous,
                    sessionTtlMs: deps.sessionTtlMs,
          state: deps.state,
                    clientName,
          chatName,
          capabilitiesAvailable: Boolean(deps.capabilityBridge && deps.capabilityAuthenticated?.()),
        })
      )
  );

  server.tool(
    'omni_get_active_guide',
    `Return the workspace primer (Markdown) for an already-bootstrapped session. Useful if the
external client wants to re-read the active guide without re-bootstrapping (the sessionId is
unchanged).`,
    { sessionId: z.string().describe('The sessionId from omni_bootstrap_session.') },
    async ({ sessionId }) => {
      const session = deps.state.getSession(sessionId);
      if (!session) return textErr('Unknown or expired sessionId. Call omni_bootstrap_session again.');
      const rules = await loadProjectRules(session.rootPath).catch(() => [] as string[]);
      const activeGuide = buildWorkspacePrimer({
        rootPath: session.rootPath,
        rules,
        planningEnabled: false,
        sessionMemoryId: sessionId,
      });
      return jsonResult({ sessionId, activeGuide });
    }
  );

  server.tool(
    'omni_get_project_context',
    `Return lightweight project context (rootPath, raw rules array) without rotating the session.`,
    { sessionId: z.string().describe('The sessionId from omni_bootstrap_session.') },
    async ({ sessionId }) => {
      const session = deps.state.getSession(sessionId);
      if (!session) return textErr('Unknown or expired sessionId. Call omni_bootstrap_session again.');
      const rules = await loadProjectRules(session.rootPath).catch(() => [] as string[]);
      return jsonResult({
        rootPath: session.rootPath,
        rules,
        allowDangerous: session.allowDangerous,
        issuedAt: session.issuedAt,
      });
    }
  );

  server.tool(
    'omni_list_tools',
    `List every tool this gateway exposes with its allowance status. Equivalent to the tool list
embedded in omni_bootstrap_session — provided as its own tool so a host can re-check policy
after a settings flip.`,
    {},
    async () => {
      return jsonResult({
        baseAllowlist: allowlist.baseAllowlist,
        dangerousTools: allowlist.dangerousTools.map((t) => ({ ...t, allowed: deps.allowDangerous })),
                ...(deps.capabilityBridge?.listPackageCatalog ? { packageCatalog: { discoveryTool: PACKAGE_TOOL_CATALOG, requiresPerServerOptIn: true, executable: false, ...(deps.capabilityBridge.callPackageTool ? { executionTool: PACKAGE_TOOL_CALL, executionScope: 'signed-local-read-only' } : {}) } } : {}),
        ...(deps.capabilityBridge ? { capabilities: { discoveryTool: 'omni_capability_groups', schemaTool: 'omni_capability_tools', executionTool: 'omni_capability_call', groups: OMNI_CAPABILITY_GROUPS, requiresAuthentication: true, requiresLocalApproval: true } } : {}),
                allowDangerous: deps.allowDangerous,
        ...(deps.storageBridge ? { storageTools: [{ name: STORAGE_CLEANUP_TOOL.name, allowed: deps.capabilityAuthenticated?.() !== false && storageCleanupExternalAllowed(name => deps.getToolPermission ? deps.getToolPermission(name) : deps.toolPermissions?.[name]), requiresNativeApproval: true }] } : {}),
      });
    }
  );
};

const normalizeWorkspaceRoot = (rootPath: string): string => {
  const resolved = path.resolve(rootPath);
  return process.platform === 'win32' ? resolved.toLowerCase() : resolved;
};

/** Per-call guard: refuses tool calls until bootstrap + allowlist hold. */
export const evaluateExternalTool = (toolName: string, args: unknown, deps: OmniIdeProfileDeps): ToolGuardResult => {
    if (toolName === STORAGE_CLEANUP_TOOL.name || toolName === STORAGE_CLEANUP_TOOL.legacyExternalName) {
    const sessionId = args && typeof args === 'object' && 'sessionId' in args ? args.sessionId : undefined;
    const allowed = deps.storageBridge && deps.capabilityAuthenticated?.() !== false && typeof sessionId === 'string' && deps.state.getSession(sessionId) &&
      storageCleanupExternalAllowed(name => deps.getToolPermission ? deps.getToolPermission(name) : deps.toolPermissions?.[name]);
    return allowed ? { allow: true } : { allow: false, reason: 'STORAGE_CLEANUP_PERMISSION_REQUIRED' };
  }
  if (toolName.startsWith('omni_')) return { allow: true };

  // Per-tool explicit DENY takes precedence over everything else (even a base
  // tool the user has turned off). Checked before the allowlist so the user
  // can lock down individual tools regardless of group membership.
    const explicit = deps.getToolPermission ? deps.getToolPermission(toolName) : deps.toolPermissions?.[toolName];
  if (explicit === false) {
    return { allow: false, reason: `Tool "${toolName}" has been disabled for the External MCP Gateway in Settings.` };
  }

  // 1) Tool must be in either the base or dangerous list — everything else is denied.
  const allowlist = resolveOmniIdeAllowlist(deps.ideDeps);
  const isBase = allowlist.baseNames.has(toolName);
  const isDangerous = allowlist.dangerousNames.has(toolName);
  if (!isBase && !isDangerous) {
    return { allow: false, reason: `Tool "${toolName}" is not exposed by the External MCP Gateway.` };
  }

  // 1b) A public tunnel may inspect saved scenarios, but replay controls can
  //     mutate the tested application and therefore stay local-only.
  if (deps.mode === 'external' && (toolName === 'ide_quick_test_run' || toolName === 'ide_quick_test_cancel')) {
    return { allow: false, reason: `Tool ${toolName} is not exposed over the public External MCP tunnel.` };
  }

  // 2) Caller must pass sessionId as an argument (zod has already validated it
  //    if present; here we treat missing/empty as "not bootstrapped").
  const sessionId =
    args &&
    typeof args === 'object' &&
    'sessionId' in args &&
    typeof (args as { sessionId?: unknown }).sessionId === 'string'
      ? (args as { sessionId: string }).sessionId
      : undefined;
  if (!sessionId) {
    return {
      allow: false,
      reason:
        'Missing sessionId. Call omni_bootstrap_session first and pass the returned sessionId on every tool call.',
    };
  }

  const session = deps.state.getSession(sessionId);
  if (!session) {
    return { allow: false, reason: 'Unknown or expired sessionId. Call omni_bootstrap_session again.' };
  }

  const requestedRoot =
    args &&
    typeof args === 'object' &&
    'rootPath' in args &&
    typeof (args as { rootPath?: unknown }).rootPath === 'string'
      ? (args as { rootPath: string }).rootPath.trim()
      : '';
  if (requestedRoot && normalizeWorkspaceRoot(requestedRoot) !== normalizeWorkspaceRoot(session.rootPath)) {
    return {
      allow: false,
      reason: `The requested rootPath does not match the workspace bound to this MCP session. Use rootPath=${session.rootPath} and narrow with glob or a path filter.`,
    };
  }

  // 3) A per-tool explicit ALLOW bypasses the dangerous-tools gate — the user
  //    has opted this specific tool in. Otherwise dangerous tools still require
  //    the global "Allow dangerous tools" opt-in.
  if (explicit !== true && isDangerous && !session.allowDangerous) {
    return {
      allow: false,
      reason: `Tool "${toolName}" is in the dangerous group. Enable "Allow dangerous tools" in Tomny → Settings → External MCP Gateway, or allow it individually.`,
    };
  }

  deps.state.touch(sessionId);
  return { allow: true };
};

// ---------------------------------------------------------------------------
// Local MCP result helpers (mirror ideServer's textResult)
// ---------------------------------------------------------------------------

type McpTextResult = { content: Array<{ type: 'text'; text: string }>; isError?: boolean };

const textErr = (text: string): McpTextResult => ({ content: [{ type: 'text', text }], isError: true });

const jsonResult = (value: unknown): McpTextResult => ({
  content: [{ type: 'text', text: typeof value === 'string' ? value : JSON.stringify(value, null, 2) }],
});
