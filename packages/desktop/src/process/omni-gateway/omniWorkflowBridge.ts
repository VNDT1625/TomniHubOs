/**
 * Exposes the actual Workflow v2 MCP server to the Omni external connection.
 * Each child invocation goes through a fresh guarded IDE MCP server and the
 * same resource/permission gates as a direct IDE tool call. No shadow executor.
 */
import * as path from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';

import { createIdeServer, type IdeServerDeps } from '@package-apps/ide/process/mcp/ideServer';
import type { ToolGuardResult } from '@package-apps/ide/process/mcp/ideServerToolGuard';
import { createWorkflowMcpServer, workflowStepSchema, workflowResultGetSchema } from '@process/agentRuntime/agentMesh/workflow/server';
import { createWorkflowResultStore } from '@process/agentRuntime/agentMesh/workflow/resultDelivery';
import { createWorkflowMailbox } from '@process/agentRuntime/agentMesh/workflow/mailbox';
import {
  createResourceCoordinator,
  getResourceCoordinator,
  type IResourceCoordinator,
} from '@process/resource/resourceCoordinator';

import { OMNI_IDE_EXTERNAL_ALLOWLIST_NAMES } from './omniIdeAllowlist';
import { sharedToolRequiresInteractiveApproval } from '@/common/types/platform/sharedToolCatalog';
import type { OmniGatewayState } from './omniGatewayState';
import type { OmniRequestMode } from './omniGatewayHost';
import type { LayaPredictor } from '@process/services/security/layaSemanticEgressModel';
import type { WorkflowLayaReadiness } from '@process/agentRuntime/agentMesh/workflow/workflowLayaDecision';

const SESSION_LIMIT = 12;
const IDLE_TTL_MS = 10 * 60_000;
const DENIED_CHILD = /^(?:workflow_|omni_)/u;

/**
 * The external rescue Sidecar is plain Node, not Electron. It must never use
 * the Electron-owned singleton (whose default state store calls app.getPath).
 * Share one separate coordinator per workspace so all external MCP sessions
 * still compete for the same resource budget and leases.
 */
const standaloneCoordinators = new Map<string, IResourceCoordinator>();
const workflowCoordinatorForHost = (rootPath: string): IResourceCoordinator => {
  if (process.versions.electron) return getResourceCoordinator();
  const workspace = path.resolve(rootPath);
  const key = process.platform === 'win32' ? workspace.toLowerCase() : workspace;
  let shared = standaloneCoordinators.get(key);
  if (!shared) {
    shared = createResourceCoordinator({ store: { dir: path.join(workspace, '.omni-sidecar', 'resource') } });
    standaloneCoordinators.set(key, shared);
  }
  return shared;
};

type WorkflowBridgeDeps = Readonly<{
  server: McpServer;
  ideDeps: Omit<IdeServerDeps, 'toolGuard'>;
  state: OmniGatewayState;
  rootPath: string;
  mode?: OmniRequestMode;
  coordinator?: Pick<IResourceCoordinator, 'requestLease' | 'releaseLease'>;
  layaPredictor?: LayaPredictor;
  layaPrepare?: (waitMs: number) => Promise<WorkflowLayaReadiness>;
  authorizeChild: (tool: string, args: Record<string, unknown>) => ToolGuardResult;
}>;

type WorkflowSession = {
  client: Client;
  child: Client;
  workflowServer: McpServer;
  childServer: McpServer;
  controller: AbortController;
  lastUsed: number;
  active: number;
  close: () => Promise<void>;
};

/** Transport instances can change between ChatGPT tool calls. The bootstrapped
 * session belongs to the Gateway process, not to one StreamableHTTP transport.
 * Key by GatewayState so no other Gateway instance can read these results. */
const registries = new WeakMap<OmniGatewayState, Map<string, Promise<WorkflowSession>>>();
const contextsForState = (state: OmniGatewayState): Map<string, Promise<WorkflowSession>> => {
  let contexts = registries.get(state);
  if (!contexts) {
    contexts = new Map();
    registries.set(state, contexts);
  }
  return contexts;
};

/** Called on actual Gateway shutdown, never when one MCP transport disconnects. */
export const closeOmniWorkflowContexts = async (state: OmniGatewayState): Promise<void> => {
  const contexts = registries.get(state);
  if (!contexts) return;
  registries.delete(state);
  await Promise.allSettled([...contexts.values()].map(async (pending) => (await pending).close()));
  contexts.clear();
};

const asError = (error: unknown): string => (error instanceof Error ? error.message : String(error)).slice(0, 1_000);
const errorResult = (error: unknown) => ({
  content: [{ type: 'text' as const, text: asError(error) }],
  isError: true,
});

/**
 * Shared host policy is consulted once before scheduling and again at invocation.
 * A previous permission check never authorizes a later write by itself.
 */
export const registerOmniWorkflowTools = ({
  server,
  ideDeps,
  state,
  rootPath,
  mode,
  coordinator,
  layaPredictor,
  layaPrepare,
  authorizeChild,
}: WorkflowBridgeDeps): void => {
  const contexts = contextsForState(state);
  let shuttingDown = false;

  const childDecision = (tool: string, input: Record<string, unknown>): ToolGuardResult => {
            if (sharedToolRequiresInteractiveApproval(tool, input)) return { allow: false, reason: 'SHARED_TOOL_REQUIRES_INTERACTIVE_APPROVAL' };
    if (DENIED_CHILD.test(tool) || tool === 'tomny_workflow_smoke_test') {
      return { allow: false, reason: 'WORKFLOW_CHILD_RECURSION_FORBIDDEN' };
    }
    if (mode === 'external') {
      if (!OMNI_IDE_EXTERNAL_ALLOWLIST_NAMES.has(tool)) {
        return { allow: false, reason: 'WORKFLOW_CHILD_NOT_PUBLICLY_GRANTED' };
      }
      const workspace = path.resolve(rootPath);
      const allowedRoot = process.platform === 'win32' ? workspace.toLowerCase() : workspace;
      for (const name of ['filePath', 'dir', 'cwd', 'targetPath']) {
        const value = input[name];
        if (typeof value !== 'string' || !value) continue;
        if (!path.isAbsolute(value)) return { allow: false, reason: 'WORKFLOW_CHILD_PATH_NOT_ABSOLUTE' };
        const candidate = path.resolve(value);
        const normalized = process.platform === 'win32' ? candidate.toLowerCase() : candidate;
        if (normalized !== allowedRoot && !normalized.startsWith(`${allowedRoot}${path.sep}`)) {
          return { allow: false, reason: 'WORKFLOW_CHILD_PATH_OUTSIDE_WORKSPACE' };
        }
      }
    }
    return authorizeChild(tool, input);
  };

  const makeContext = async (sessionId: string): Promise<WorkflowSession> => {
    const controller = new AbortController();
    const childServer = createIdeServer({
      ...ideDeps,
      toolGuard: (tool, args) =>
        childDecision(tool, (args && typeof args === 'object' ? args : {}) as Record<string, unknown>),
    });
    const [childClientTransport, childServerTransport] = InMemoryTransport.createLinkedPair();
    const child = new Client({ name: 'omni-workflow-ide-child', version: '1.0.0' });
    await Promise.all([childServer.connect(childServerTransport), child.connect(childClientTransport)]);
    const resultStore = createWorkflowResultStore();
    const mailbox = createWorkflowMailbox(resultStore);

    const authorize = async (tool: string, input: Record<string, unknown>): Promise<boolean> =>
      Boolean(state.getSession(sessionId)) && childDecision(tool, { ...input, sessionId }).allow;

    const nodeCoordinator =
      !coordinator && !process.versions.electron ? workflowCoordinatorForHost(rootPath) : undefined;
    // Init errors must propagate through the MCP request rather than become
    // an unhandled background rejection that terminates the Node Sidecar.
    if (nodeCoordinator) await nodeCoordinator.init();
    const workflowCoordinator = coordinator ?? nodeCoordinator ?? getResourceCoordinator();
    const workflowServer = createWorkflowMcpServer({
      coordinator: workflowCoordinator,
      owner: { processKind: 'main', serviceId: 'omni-workflow', taskId: sessionId },
      resultStore,
      mailbox,
      layaPredictor,
      layaPrepare,
      signal: controller.signal,
      authorize,
      explainDenial: (tool, input) => {
        const decision = childDecision(tool, { ...input, sessionId });
        return decision.allow === false ? decision.reason.slice(0, 400) : undefined;
      },
      describe: async (tool) => {
        if (!(await authorize(tool, {}))) {
          const why = childDecision(tool, { sessionId });
          throw new Error(
            why.allow === false
              ? `WORKFLOW_CHILD_PERMISSION_DENIED: ${why.reason.slice(0, 400)}`
              : 'WORKFLOW_CHILD_PERMISSION_DENIED'
          );
        }
        const listed = await child.listTools();
        const found = listed.tools.find((entry) => entry.name === tool);
        if (!found) throw new Error('WORKFLOW_CHILD_NOT_AVAILABLE');
        return {
          tool: found.name,
          description: (found.description ?? '').slice(0, 600),
          inputSchema: found.inputSchema,
          ...(found.outputSchema ? { outputSchema: found.outputSchema } : {}),
          outputAdapters: { raw: 'MCP content array', mcpText: 'One text block', mcpJson: 'JSON from one text block' },
        };
      },
      invoke: async (tool, input, signal) => {
        const args = { ...input, sessionId };
        const decision = childDecision(tool, args);
        if (decision.allow === false) throw new Error(decision.reason);
        if (!state.getSession(sessionId)) throw new Error('WORKFLOW_SESSION_EXPIRED');
        if (signal.aborted) throw new Error('WORKFLOW_CANCELLED');
        const result = await child.callTool({ name: tool, arguments: args }, undefined, { signal });
        const textContent = Array.isArray(result.content)
          ? result.content.filter((part): part is { type: 'text'; text: string } =>
              Boolean(part && typeof part === 'object' && part.type === 'text' && typeof part.text === 'string')
            )
          : [];
        if (result.isError) {
          const message = textContent.map((part) => part.text).join('\n');
          throw new Error(message.slice(0, 2_000) || 'WORKFLOW_CHILD_TOOL_FAILED');
        }
        // Preserve non-text MCP blocks as structured output. The workflow engine
        // applies its bounded JSON limits; unsupported binary content is not silently lost.
        return Array.isArray(result.content) ? result.content : [];
      },
    });
    const [wfClientTransport, wfServerTransport] = InMemoryTransport.createLinkedPair();
    const client = new Client({ name: 'omni-external-workflow-bridge', version: '1.0.0' });
    await Promise.all([workflowServer.connect(wfServerTransport), client.connect(wfClientTransport)]);
    return {
      client,
      child,
      workflowServer,
      childServer,
      controller,
      lastUsed: Date.now(),
      active: 0,
      close: async () => {
        controller.abort();
        await Promise.allSettled([client.close(), workflowServer.close(), child.close(), childServer.close()]);
        resultStore.clear();
        mailbox.clear();
      },
    };
  };

  const getContext = async (sessionId: string): Promise<WorkflowSession> => {
    if (shuttingDown || !state.getSession(sessionId)) throw new Error('WORKFLOW_SESSION_EXPIRED');
    const existing = await Promise.all([...contexts].map(async ([id, promise]) => ({ id, context: await promise })));
    await Promise.all(
      existing
        .filter(
          ({ id, context }) =>
            context.active === 0 && (Date.now() - context.lastUsed > IDLE_TTL_MS || !state.getSession(id))
        )
        .map(async ({ id, context }) => {
          contexts.delete(id);
          await context.close();
        })
    );
    let pending = contexts.get(sessionId);
    if (!pending) {
      if (contexts.size >= SESSION_LIMIT) throw new Error('WORKFLOW_SESSION_CAPACITY');
      pending = makeContext(sessionId);
      contexts.set(sessionId, pending);
      void pending.catch(() => {
        if (contexts.get(sessionId) === pending) contexts.delete(sessionId);
      });
    }
    const result = await pending;
    result.lastUsed = Date.now();
    return result;
  };

  const forward = async (sessionId: string, tool: string, input: Record<string, unknown>) => {
    let context: WorkflowSession | undefined;
    try {
      context = await getContext(sessionId);
      context.active += 1;
      const response = await context.client.callTool({ name: tool, arguments: input });
      const content = Array.isArray(response.content)
        ? response.content.filter((part): part is { type: 'text'; text: string } =>
            Boolean(part && typeof part === 'object' && part.type === 'text' && typeof part.text === 'string')
          )
        : [];
      return { content, ...(response.isError ? { isError: true } : {}) };
    } catch (error) {
      return errorResult(error);
    } finally {
      if (context) {
        context.active -= 1;
        context.lastUsed = Date.now();
      }
    }
  };

  const session = z.string().min(1).describe('sessionId from omni_bootstrap_session.');
  server.tool(
    'workflow_setup',
    'Optional session-scoped Laya model preflight. With waitMs=0, start warm-up immediately; with waitMs>0, wait for readiness up to 30s. workflow_run starts Laya automatically. No extra tool permissions are granted.',
    { sessionId: session, laya: z.boolean().optional(), waitMs: z.number().int().min(0).max(30_000).optional() },
    async ({ sessionId, laya, waitMs }) =>
      forward(sessionId, 'workflow_setup', {
        ...(laya === undefined ? {} : { laya }),
        ...(waitMs === undefined ? {} : { waitMs }),
      })
  );
  server.tool(
    'workflow_run',
    'Run 2+ independent or dependent read-only IDE calls (read, search, glob, context) in ONE call instead of separate tool calls; every child is still individually authorized and paths must be absolute inside the workspace. Read all files in a folder: steps [{id:"find",tool:"tomny_glob",input:{dir:ABS_DIR,pattern:"**/*.md",maxResults:33}},{id:"all",tool:"tomny_read",input:{maxBytes:24000},dependsOn:["find"],foreach:{stepId:"find",source:"files",maxItems:32}}] (foreach reads only tomny_read after tomny_glob; over 32 files fails, never skips). One known file name: tomny_read with when:[{stepId:"find",status:"succeeded",fileCount:1}] and inputFrom:{filePath:{stepId:"find",select:"singleFile"}} (needs exactly 1 match, no decode/path). Search steps need rootPath equal to the session workspace; narrow with glob. For a decision step use type:decision, decision:{question,choices,contextFrom, minConfidence}, tool defaults to laya_decision. Low-confidence decisions require Agent intervention; decisions never grant IDE tool permissions. All ordinary IDE tools remain individually authorized. Use workflow_status for progress.',
    {
      sessionId: session,
      steps: z.array(workflowStepSchema).min(1).max(64),
            checkpointOnError: z.boolean().optional(),
      showAll: z.boolean().optional().describe('Alias for delivery.mode=full; subject to maxChars.'),
      errorPolicy: z.object({ retry: z.number().int().min(0).max(2).default(0) }).strict().optional().describe('Bounded transient-error retries for safe read-only tools only.'),
      background: z.boolean().optional(),
      returnOnNotify: z.boolean().optional(),
      resumeWorkflowId: z.string().uuid().optional(),
      delivery: z
        .object({
          mode: z.enum(['smart', 'full', 'selected', 'errorsOnly']).optional(),
                    maxChars: z.number().int().min(8_000).max(64_000).optional(),
          preview: z.boolean().optional().describe('Set false when all omitted results will be retrieved.'),
          select: z
            .array(z.object({ stepId: z.string(), path: z.array(z.string()) }))
            .max(32)
            .optional(),
        })
        .strict()
        .optional(),
    },
    async ({ sessionId, steps, checkpointOnError, showAll, errorPolicy, background, returnOnNotify, resumeWorkflowId, delivery }) => {
      if (mode === 'external' && steps.some((step) => step.whenScript)) {
        return errorResult('WORKFLOW_JAVASCRIPT_NOT_PUBLICLY_GRANTED: use whenExpr for untrusted external sessions.');
      }
      if (JSON.stringify(steps).length > 16_384) return errorResult('WORKFLOW_INPUT_TOO_LARGE');
      return forward(sessionId, 'workflow_run', {
        steps,
        ...(checkpointOnError === undefined ? {} : { checkpointOnError }),
        ...(background === undefined ? {} : { background }),
        ...(returnOnNotify === undefined ? {} : { returnOnNotify }),
        ...(resumeWorkflowId ? { resumeWorkflowId } : {}),
                ...(delivery || showAll ? { delivery: { ...delivery, ...(showAll ? { mode: 'full' } : {}) } } : {}),
        ...(errorPolicy ? { errorPolicy } : {}),
      });
    }
  );
  server.tool(
    'workflow_status',
    'Read current step-by-step Workflow progress without acknowledging Mailbox events. Omit workflowId to list all jobs in this Gateway session.',
    { sessionId: session, workflowId: z.string().uuid().optional() },
    async ({ sessionId, workflowId }) => forward(sessionId, 'workflow_status', workflowId ? { workflowId } : {})
  );
  server.tool(
    'workflow_result_get',
        'Read one resultRef, legacy resultRefs (even split), or requests:[{resultRef,offset}] (adaptive shared budget, up to 8 unique refs). Adaptive returns a processed prefix and pendingCount; continue partial chunks using nextOffset and include unreturned requests. Limit is total payload characters, max 16000.',
    { sessionId: session, ...workflowResultGetSchema },
        async ({ sessionId, resultRef, resultRefs, requests, offset, limit }) =>
      forward(sessionId, 'workflow_result_get', {
        ...(resultRef === undefined ? {} : { resultRef }),
                ...(resultRefs === undefined ? {} : { resultRefs }),
        ...(requests === undefined ? {} : { requests }),
        ...(offset === undefined ? {} : { offset }),
        ...(limit === undefined ? {} : { limit }),
      })
  );
  server.tool(
    'workflow_mailbox_poll',
    'Poll and acknowledge queued events from a workflowId in this same session, without triggering a new model turn.',
    {
      sessionId: session,
      workflowId: z.string().uuid(),
      after: z.number().int().nonnegative().optional(),
      limit: z.number().int().min(1).max(80).optional(),
    },
    async ({ sessionId, workflowId, after, limit }) =>
      forward(sessionId, 'workflow_mailbox_poll', {
        workflowId,
        ...(after === undefined ? {} : { after }),
        ...(limit === undefined ? {} : { limit }),
      })
  );
  server.tool(
    'workflow_adapter_get',
    'Describe the input schema of one already-authorized IDE MCP tool; does not grant tool permissions.',
    { sessionId: session, tool: z.string().min(1).max(128) },
    async ({ sessionId, tool }) => forward(sessionId, 'workflow_adapter_get', { tool })
  );

  // Transport shutdown must not delete a session-owned Mailbox or resultRefs.
  // A subsequent MCP transport resumes via the shared GatewayState registry.
  // closeOmniWorkflowContexts is called only when the actual Gateway stops.
  const close = server.close.bind(server);
  server.close = async () => {
    shuttingDown = true;
    await close();
  };
};
