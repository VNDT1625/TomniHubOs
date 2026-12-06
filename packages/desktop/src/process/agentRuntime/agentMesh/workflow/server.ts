import { randomUUID } from 'node:crypto';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { sharedToolRequiresInteractiveApproval } from '@/common/types/platform/sharedToolCatalog';

import { protectedMcpTextContent } from '@process/agentRuntime/agentMesh/security';
import { executeToolWorkflow, createWorkflowCoordinatorAdmission, type WorkflowToolStep } from '../workflowEngine';
import type { IResourceCoordinator } from '@process/resource/resourceCoordinator';
import type { LeaseOwner } from '@process/resource/leaseTypes';
import { createWorkflowResultStore, deliverWorkflowResult, type WorkflowResultStore } from './resultDelivery';
import { createWorkflowMailbox, type WorkflowMailbox } from './mailbox';
import {
  runWorkflowLayaDecision,
  prepareWorkflowLaya,
  type WorkflowLayaDecisionOutput,
  type WorkflowLayaReadiness,
} from './workflowLayaDecision';
import type { LayaPredictor } from '@process/services/security/layaSemanticEgressModel';


export const BUILTIN_WORKFLOW_NAME = 'tomny-workflow';
const MAX_WORKFLOW_MS = 180_000;
const MAX_STEP_MS = 60_000;
const MAX_INPUT_BYTES = 16_384;

// Keep the existing single-reference contract and add a bounded batch form.
export const workflowResultGetSchema = {
  resultRef: z.string().uuid().optional(),
    resultRefs: z.array(z.string().uuid()).min(1).max(8).optional(),
  requests: z.array(z.object({ resultRef: z.string().uuid(), offset: z.number().int().nonnegative().optional() }).strict()).min(1).max(8).optional(),
  offset: z.number().int().nonnegative().optional(),
  limit: z.number().int().min(1).max(16_000).optional(),
};

const name = z
  .string()
  .min(1)
  .max(128)
  .regex(/^[A-Za-z][A-Za-z0-9_:-]*$/u);
const condition = z
  .object({
    stepId: name,
    status: z.enum(['succeeded', 'failed', 'skipped']).optional(),
    path: z.array(z.string().min(1).max(128)).max(12).optional(),
    equals: z.union([z.string(), z.number(), z.boolean(), z.null()]).optional(),
    fileCount: z.number().int().min(0).max(100).optional(),
  })
  .strict();
export const workflowStepSchema = z
  .object({
    id: name,
    tool: name.default('laya_decision'),
    input: z.record(z.unknown()).default({}),
    type: z.literal('decision').optional(),
    decision: z
      .object({
        question: z.string().min(1).max(320),
        choices: z.record(z.string().min(1).max(240)),
        context: z.string().min(1).max(1_024).optional(),
        contextFrom: z
          .object({
            stepId: name,
            decode: z.enum(['mcpText', 'mcpJson']).optional(),
            path: z.array(z.string().min(1).max(128)).max(12).optional(),
          })
          .strict()
          .optional(),
        minConfidence: z.number().min(0.5).max(1).optional(),
        onUncertain: z.literal('ask_agent').optional(),
      })
      .strict()
      .optional(),
        foreach: z.object({
      stepId: name,
      source: z.literal('files'),
      inputKey: z.literal('filePath').optional(),
      maxItems: z.number().int().min(1).max(32).optional(),
    }).strict().optional(),
    inputFrom: z
      .record(
        z
          .object({
            stepId: name,
            path: z.array(z.string().min(1).max(128)).max(12).optional(),
            select: z.literal('singleFile').optional(),
            decode: z.enum(['mcpText', 'mcpJson']).optional(),
            valueType:z.literal('sceneModelIds').optional(),
          })
          .strict()
      )
      .optional(),
    dependsOn: z.array(name).max(64).optional(),
    when: z.array(condition).max(16).optional(),
    whenExpr: z.unknown().optional(),
    whenScript: z
      .object({ language: z.literal('javascript'), source: z.string().min(1).max(4_096) })
      .strict()
      .optional(),
    notify: z
      .object({ message: z.string().min(1).max(320), on: z.enum(['succeeded', 'settled']).optional() })
      .strict()
      .optional(),
  })
  .strict();

export type WorkflowMcpServerDeps = Readonly<{
  coordinator: Pick<IResourceCoordinator, 'requestLease' | 'releaseLease'>;
  owner: LeaseOwner;
  /** Same run-scoped store shared by SSE connections to this host. */
  resultStore?: WorkflowResultStore;
  mailbox?: WorkflowMailbox;
  /** Query the already-scoped tool registry; this never grants or invokes a child tool. */
  describe?: (tool: string) => Promise<Record<string, unknown>>;
  /** Already scoped to the parent Surface by Main. No capability discovery here. */
  invoke: (tool: string, input: Record<string, unknown>, signal: AbortSignal) => Promise<unknown>;
  /** Optional explicit Laya predictor injection for test hosts. Production uses the shared Laya sidecar. */
  layaPredictor?: LayaPredictor;
  /** Injectable host readiness check; may initiate warm-up of the shared Laya model. */
  layaPrepare?: (waitMs: number) => Promise<WorkflowLayaReadiness>;
    /** Executes the existing Main-owned permission and approval protocol PER child call. */
  authorize: (tool: string, input: Record<string, unknown>) => Promise<boolean>;
  /**
   * Optional static, non-secret reason for a refused child call. It only
   * explains a denial that authorize already made and can never grant access.
   */
  explainDenial?: (tool: string, input: Record<string, unknown>) => string | undefined;
  onStep?: (event: {
    tool: string;
    id: string;
    workflowId: string;
    workflowStage: number;
    phase: 'running' | 'success' | 'error';
    input: Record<string, unknown>;
    output?: unknown;
  }) => void | Promise<void>;
  signal: AbortSignal;
}>;

const errorText = (error: unknown): string => (error instanceof Error ? error.message : String(error)).slice(0, 2_000);

/** Retry only idempotent reads after recognizable transient failures. Never retry writes,
 * commands, permission denials, invalid inputs or unknown outcomes. */
export const classifyWorkflowError = (error: unknown): 'transient' | 'permission' | 'input' | 'other' => {
  const message = error instanceof Error ? error.message : String(error);
  if (/PERMISSION|DENIED|UNAUTHORIZED|FORBIDDEN|\\b40[13]\\b/iu.test(message)) return 'permission';
  if (/INVALID|ARGUMENT|SCHEMA|ENOENT|NOT_FOUND|NOT FOUND|RANGE/iu.test(message)) return 'input';
  if (/ETIMEDOUT|ECONNRESET|ECONNREFUSED|EAI_AGAIN|TEMPORARY|TEMPORARILY|\\b50[234]\\b|RATE.LIMIT/iu.test(message)) return 'transient';
  return 'other';
};
const SAFE_RETRY_TOOLS = new Set([
  'tomny_read', 'ide_read_file', 'tomny_search', 'ide_search', 'tomny_glob',
  'ide_glob', 'ide_list_dir', 'ide_grep', 'tomny_context', 'ide_context',
  'tomny_map', 'ide_map', 'ide_summary', 'ide_info',
]);
export const invokeWithSafeRetry = async <T>(
  invoke: () => Promise<T>,
  tool: string,
  retries: number,
  signal: AbortSignal
): Promise<T> => {
  for (let attempt = 0; ; attempt++) {
    if (signal.aborted) throw new Error('WORKFLOW_CANCELLED');
    try {
      return await invoke();
    } catch (error) {
      if (attempt >= Math.min(2, retries) || !SAFE_RETRY_TOOLS.has(tool) || classifyWorkflowError(error) !== 'transient' || signal.aborted) throw error;
      await new Promise<void>((resolve, reject) => {
        const timer = setTimeout(() => { signal.removeEventListener('abort', cancel); resolve(); }, 150 * (attempt + 1));
        const cancel = () => { clearTimeout(timer); reject(new Error('WORKFLOW_CANCELLED')); };
        signal.addEventListener('abort', cancel, { once: true });
        if (signal.aborted) cancel();
      });
    }
  }
};

/**
 * One MCP entry point, many parallel tool calls, one final receipt to the model.
 * Only Main-owned invoke/authorize functions may access other MCP servers.
 */
export const createWorkflowMcpServer = (deps: WorkflowMcpServerDeps): McpServer => {
  const server = new McpServer({ name: BUILTIN_WORKFLOW_NAME, version: '1.0.0' });
  const resultStore = deps.resultStore ?? createWorkflowResultStore();
  const mailbox = deps.mailbox ?? createWorkflowMailbox(resultStore);
  const prepareLaya = (waitMs: number): Promise<WorkflowLayaReadiness> =>
    deps.layaPrepare
      ? deps.layaPrepare(waitMs)
      : deps.layaPredictor
        ? Promise.resolve({
            ready: true,
            state: 'ready',
            waitedMs: 0,
            resourceAdmission: 'checked_per_decision',
          })
        : prepareWorkflowLaya(waitMs);
  const observeStep = async (event: Parameters<NonNullable<WorkflowMcpServerDeps['onStep']>>[0]): Promise<void> => {
    try {
      await deps.onStep?.(event);
    } catch {
      // UI/audit observers must not change the result of an authorized tool call.
    }
  };
  server.tool(
    'workflow_setup',
    'OPTIONAL preflight for Workflow Laya decision nodes. Start the shared Laya model and report readiness; waitMs=0 starts warming without blocking. workflow_run automatically starts Laya when a decision step exists, so this call is not required. ResourceCoordinator still admits each step at execution.',
    { laya: z.boolean().default(true), waitMs: z.number().int().min(0).max(30_000).default(0) },
    async ({ laya, waitMs }) => {
      try {
        if (deps.signal.aborted) throw new Error('WORKFLOW_RUN_NOT_ACTIVE');
        const result = laya ? await prepareLaya(waitMs) : null;
        return {
          content: protectedMcpTextContent(
            JSON.stringify({
              laya: result,
              workflowReady: !laya || result?.ready === true,
              note: 'Model readiness is not a permission grant. Resource admission is checked on each decision step; workflow_run also auto-starts Laya.',
            })
          ),
        };
      } catch (error) {
        return { content: protectedMcpTextContent(errorText(error)), isError: true };
      }
    }
  );
  server.tool(
    'workflow_mailbox_poll',
    'Poll session-scoped Workflow Mailbox for progress/errors/completed siblings. Never starts a model turn or re-runs tools.',
    {
      workflowId: z.string().uuid(),
      after: z.number().int().nonnegative().default(0),
      limit: z.number().int().min(1).max(80).default(40),
    },
    async ({ workflowId, after, limit }) => {
      try {
        if (deps.signal.aborted) throw new Error('WORKFLOW_RUN_NOT_ACTIVE');
        return { content: protectedMcpTextContent(JSON.stringify(mailbox.read(workflowId, after, limit))) };
      } catch (error) {
        return { content: protectedMcpTextContent(errorText(error)), isError: true };
      }
    }
  );
  server.tool(
    'workflow_status',
    'Non-acknowledging live Workflow progress query: current running/queued/waiting steps, completed counts and optional milestone. Omit workflowId to list session-owned workflows. Does not wake a model.',
    { workflowId: z.string().uuid().optional() },
    async ({ workflowId }) => {
      try {
        if (deps.signal.aborted) throw new Error('WORKFLOW_RUN_NOT_ACTIVE');
        return {
          content: protectedMcpTextContent(
            JSON.stringify(workflowId ? mailbox.status(workflowId) : mailbox.statuses())
          ),
        };
      } catch (error) {
        return { content: protectedMcpTextContent(errorText(error)), isError: true };
      }
    }
  );
  server.tool(
    'workflow_adapter_get',
    'Get an authorized tool input/output adapter before composing an Agent-authored whenExpr. Does not discover, authorize or call a child tool.',
    { tool: name },
    async ({ tool }) => {
      try {
        if (deps.signal.aborted) throw new Error('WORKFLOW_RUN_NOT_ACTIVE');
                if (sharedToolRequiresInteractiveApproval(tool)) throw new Error('WORKFLOW_CHILD_PERMISSION_DENIED: INTERACTIVE_APPROVAL_REQUIRED');
        if (!deps.describe) throw new Error('WORKFLOW_ADAPTER_UNAVAILABLE');
        return { content: protectedMcpTextContent(JSON.stringify(await deps.describe(tool))) };
      } catch (error) {
        return { content: protectedMcpTextContent(errorText(error)), isError: true };
      }
    }
  );
  server.tool(
    'workflow_result_get',
        'Retrieve one resultRef, legacy resultRefs (even split), or preferably requests:[{resultRef,offset}] (up to 8 unique refs, adaptive shared budget). Adaptive returns a processed prefix, nextOffset per chunk and pendingCount; continue partial chunks and unreturned requests. Limit is total payload characters, max 16000. Use only for omitted details in this session.',
    workflowResultGetSchema,
        async ({ resultRef, resultRefs, requests, offset, limit }) => {
      try {
        if (deps.signal.aborted) throw new Error('WORKFLOW_RUN_NOT_ACTIVE');
                if ([resultRef, resultRefs, requests].filter((value) => value !== undefined).length !== 1) throw new Error('WORKFLOW_RESULT_REFERENCE_REQUIRED_EXCLUSIVE');
        if (requests) {
          if (offset !== undefined) throw new Error('WORKFLOW_RESULT_OFFSET_INVALID');
          return { content: protectedMcpTextContent(JSON.stringify(resultStore.getAdaptive(requests.map((request) => {
            if (typeof request.resultRef !== 'string') throw new Error('WORKFLOW_RESULT_REFERENCE_REQUIRED_EXCLUSIVE');
            return { resultRef: request.resultRef, offset: request.offset };
          }), limit))) };
        }
        if (resultRefs) {
          const budget = limit ?? 16_000;
          if (budget < resultRefs.length) throw new Error('WORKFLOW_RESULT_LIMIT_INVALID');
          const perRef = Math.floor(budget / resultRefs.length);
          const results = resultRefs.map((ref) => ({ resultRef: ref, ...resultStore.get(ref, offset ?? 0, perRef) }));
          return { content: protectedMcpTextContent(JSON.stringify({ results })) };
        }
        return { content: protectedMcpTextContent(JSON.stringify(resultStore.get(resultRef!, offset, limit))) };
      } catch (error) {
        return { content: protectedMcpTextContent(errorText(error)), isError: true };
      }
    }
    );
  server.tool(
    'workflow_run',
        'Prefer this preloaded tool whenever a task needs two or more authorized MCP calls of ANY type, not only file reads. For multi-file reads use tomny_glob followed by tomny_read foreach:{stepId:"find",source:"files",inputKey:"filePath",maxItems:32} depending on find; pass glob maxResults:33 to detect too many files. This is one Workflow; individually authorized reads, not repeated direct calls. A group over 32 files fails without silently skipping. A custom whenScript (language=javascript, source=a function of prior step results) runs in a bounded, disposable worker and returns allow and optional scalar values. Prefer whenExpr for simple conditions. Agent may author reusable whenExpr: {op:"compare",comparison:"eq",left:{kind:"count",of:{kind:"step",stepId:"find",decode:"mcpJson",path:["items"]}},right:{kind:"literal",value:1}}, or compose with all/any/not, exists/isEmpty and gt/gte/lt/lte/contains. Use inputFrom with decode:"mcpJson" and a path for safe scalar bindings. Run up to 64 tool steps with resource-aware queueing, dependencies, conditions and inputFrom bindings. For a known filename, use tomny_glob then conditionally tomny_read when fileCount is exactly 1; use inputFrom {filePath:{stepId:"find",select:"singleFile"}}. For singleFile binding only: if 0 or multiple files match, skip Read and return the glob result. For foreach fan-out, read ALL verified paths within limits without an Agent turn. Set checkpointOnError:true if an unrecoverable failed branch must reach the Agent early while independent siblings continue; subsequent turns may append repair steps using resumeWorkflowId, and workflow_mailbox_poll drains completion events without an extra model wakeup. Return one aggregate result to the agent. For one simple call, use its direct tool. Never use this tool to expand permissions or discover tools. Do not include secrets.',
    {
      steps: z.array(workflowStepSchema).min(1).max(64),
            checkpointOnError: z.boolean().default(false),
      showAll: z.boolean().default(false).describe('Return full step output (bounded by maxChars).'),
      errorPolicy: z.object({ retry: z.number().int().min(0).max(2).default(0) }).strict().optional(),
      background: z.boolean().default(false),
      returnOnNotify: z.boolean().default(false),
      /** Append repair steps to an existing session-owned workflow after a checkpoint. */
      resumeWorkflowId: z.string().uuid().optional(),
      delivery: z
        .object({
          mode: z.enum(['smart', 'full', 'selected', 'errorsOnly']).default('smart'),
                    maxChars: z.number().int().min(8_000).max(64_000).optional(),
          preview: z.boolean().optional().describe('Set false when retrieving all omitted outputs to avoid duplicate previews.'),
          select: z
            .array(
              z
                .object({
                  stepId: name,
                  path: z.array(z.string().min(1).max(128)).max(12),
                })
                .strict()
            )
            .max(32)
            .optional(),
        })
        .strict()
        .optional(),
    },
    async ({ steps, delivery, showAll, errorPolicy, checkpointOnError, resumeWorkflowId, background, returnOnNotify }) => {
      const workflowId = resumeWorkflowId ?? randomUUID();
      const controller = new AbortController();
      const stop = (): void => controller.abort();
      if (deps.signal.aborted) stop();
      else deps.signal.addEventListener('abort', stop, { once: true });
      const timeout = setTimeout(stop, MAX_WORKFLOW_MS);
      timeout.unref?.();
      try {
                 const definitions = steps as WorkflowToolStep[];
         if (showAll) delivery = { ...delivery, mode: 'full' };
        if (JSON.stringify(definitions).length > MAX_INPUT_BYTES) throw new Error('WORKFLOW_INPUT_TOO_LARGE');
        if (returnOnNotify && !definitions.some((step) => step.notify))
          throw new Error('WORKFLOW_NOTIFY_STEP_REQUIRED');
        // Start warming as soon as a decision node is declared, in parallel
        // with upstream tool steps. No additional Agent/MCP round-trip required.
        const layaRequested = definitions.some((step) => step.type === 'decision');
        const layaPreflight = layaRequested ? prepareLaya(0) : undefined;
        // Display-only DAG rank. Agent-specified dependencies, not completion order,
        // determine which arrows can share one parallel lane in Overview.
        const stageById = new Map<string, number>();
        for (let pass = 0; pass < definitions.length; pass += 1) {
          for (const definition of definitions) {
            if (stageById.has(definition.id)) continue;
            const dependsOn = definition.dependsOn ?? [];
            if (dependsOn.some((id) => !stageById.has(id))) continue;
            stageById.set(definition.id, Math.max(0, ...dependsOn.map((id) => (stageById.get(id) ?? 0) + 1)));
          }
        }
        const admission = createWorkflowCoordinatorAdmission(
          deps.coordinator,
          // Dedicated queue avoids self-deadlock against the parent Agent lease.
          () => ({ kind: 'workflowTool', costMB: 16 }),
          deps.owner
        );
        const conditionAdmission = createWorkflowCoordinatorAdmission(
          deps.coordinator,
          () => ({ kind: 'workflowTool', costMB: 32 }),
          deps.owner
        );
        const job = resumeWorkflowId
          ? mailbox.resume(
              resumeWorkflowId,
              definitions.map((step) => step.id),
              deps.owner.taskId
            )
          : mailbox.create(workflowId, deps.owner.taskId);
        if (!resumeWorkflowId) job.reserveSteps(definitions.map((step) => step.id));
        job.plan(definitions);
        const execution = executeToolWorkflow(definitions, {
          decide: async (step, prior, signal): Promise<WorkflowLayaDecisionOutput> => {
            // Startup can overlap upstream DAG work; do not infer if the
            // predictor is still warming when this decision is reached.
            await layaPreflight;
            if (signal.aborted) throw new Error('WORKFLOW_CANCELLED');
            const readiness = await prepareLaya(10_000);
            if (!readiness.ready)
              return {
                decisionBy: 'laya',
                choice: null,
                confidence: null,
                needsAgent: true,
                reason: 'model_unavailable',
                readiness,
              };
            if (signal.aborted) throw new Error('WORKFLOW_CANCELLED');
            return runWorkflowLayaDecision(step.decision!, prior, signal, deps.layaPredictor);
          },
          signal: controller.signal,
          admitCondition: conditionAdmission,
          onStepSettled: job.onStepSettled,
          onStepQueued: job.onStepQueued,
          onStepRunning: job.onStepRunning,
          admit: async (step, signal) => {
            if (signal.aborted) throw new Error('WORKFLOW_CANCELLED');
            // A pending user approval never occupies a machine resource lease.
                        if (step.type !== 'decision' && sharedToolRequiresInteractiveApproval(step.tool, { ...step.input })) {
              throw new Error('WORKFLOW_CHILD_PERMISSION_DENIED: INTERACTIVE_APPROVAL_REQUIRED');
            }
            if (step.type !== 'decision' && !(await deps.authorize(step.tool, { ...step.input }))) {
              const why = deps.explainDenial?.(step.tool, { ...step.input });
              throw new Error(why ? `WORKFLOW_CHILD_PERMISSION_DENIED: ${why}` : 'WORKFLOW_CHILD_PERMISSION_DENIED');
            }
            if (signal.aborted) throw new Error('WORKFLOW_CANCELLED');
            if (step.type === 'decision') {
              return createWorkflowCoordinatorAdmission(
                deps.coordinator,
                () => ({ kind: 'workflowTool', costMB: 256 }),
                deps.owner
              )(step, signal);
            }
            return admission(step, signal);
          },
          invoke: async (step, { signal }) => {
            if (signal.aborted) throw new Error('WORKFLOW_CANCELLED');
            await observeStep({
              workflowId,
              workflowStage: stageById.get(step.id) ?? 0,
              tool: step.tool,
              id: step.id,
              phase: 'running',
              input: { ...step.input },
            });
                        if (sharedToolRequiresInteractiveApproval(step.tool, { ...step.input })) {
              throw new Error('WORKFLOW_CHILD_PERMISSION_DENIED: INTERACTIVE_APPROVAL_REQUIRED');
            }
            // Each child tool still verifies its own input, workspace and permissions.
            const child = new AbortController();
            const parentAbort = (): void => child.abort();
            signal.addEventListener('abort', parentAbort, { once: true });
            const deadline = setTimeout(() => child.abort(), MAX_STEP_MS);
            deadline.unref?.();
            try {
                             const output = await invokeWithSafeRetry(
                 () => deps.invoke(step.tool, { ...step.input }, child.signal),
                 step.tool,
                 errorPolicy?.retry ?? 0,
                 child.signal
               );
              await observeStep({
                workflowId,
                workflowStage: stageById.get(step.id) ?? 0,
                tool: step.tool,
                id: step.id,
                phase: 'success',
                input: { ...step.input },
                output,
              });
              return output;
            } catch (error) {
              await observeStep({
                tool: step.tool,
                id: step.id,
                workflowId,
                workflowStage: stageById.get(step.id) ?? 0,
                phase: 'error',
                input: { ...step.input },
                output: errorText(error),
              });
              throw error;
            } finally {
              clearTimeout(deadline);
              signal.removeEventListener('abort', parentAbort);
            }
          },
        });
        const finished = execution.then(
          (result) => {
            job?.complete(result, Boolean(resumeWorkflowId));
            return result;
          },
          (error) => {
            job?.cancel();
            throw error;
          }
        );
        {
          const terminal = finished
            .then(
              (): void => undefined,
              (): void => undefined
            )
            .finally(() => {
              clearTimeout(timeout);
              deps.signal.removeEventListener('abort', stop);
            });
          job.setTerminal(terminal);
          if (background) {
            return {
              content: protectedMcpTextContent(
                JSON.stringify({
                  status: mailbox.status(workflowId).status,
                  workflowId,
                  progress: mailbox.status(workflowId),
                  note: 'Workflow continues in the session; call workflow_status or workflow_mailbox_poll. No model turn is spawned.',
                })
              ),
            };
          }
          if (checkpointOnError || returnOnNotify) {
            type EarlySignal =
              | { kind: 'error'; value: ReturnType<typeof mailbox.peek> }
              | { kind: 'notice'; value: Awaited<ReturnType<typeof job.notice>> }
              | { kind: 'completed' };
            const signals: Array<Promise<EarlySignal>> = [terminal.then(() => ({ kind: 'completed' as const }))];
            if (checkpointOnError) signals.push(job.checkpoint().then((value) => ({ kind: 'error' as const, value })));
            if (returnOnNotify) signals.push(job.notice().then((value) => ({ kind: 'notice' as const, value })));
            const first = await Promise.race(signals);
            if (first.kind === 'error' && first.value.status === 'needs_agent') {
              return {
                content: protectedMcpTextContent(
                  JSON.stringify({
                    status: 'needs_agent',
                    workflowId,
                    mailbox: first.value,
                    progress: mailbox.status(workflowId),
                    note: 'Sibling steps continue. Poll workflow_status or workflow_mailbox_poll; no model wakeup.',
                  })
                ),
              };
            }
            if (first.kind === 'notice' && first.value?.notice) {
              return {
                content: protectedMcpTextContent(
                  JSON.stringify({
                    status: mailbox.status(workflowId).status,
                    workflowId,
                    notification: {
                      stepId: first.value.stepId,
                      message: first.value.notice,
                      timestamp: first.value.timestamp,
                    },
                    progress: mailbox.status(workflowId),
                    note: 'Agent-requested milestone reached; remaining steps continue without waking another model.',
                  })
                ),
              };
            }
          }
        }
        const result = await finished;
        const selection = (delivery?.select ?? []).flatMap(({ stepId, path }) =>
          typeof stepId === 'string' && Array.isArray(path) ? [{ stepId, path }] : []
        );
        const response = deliverWorkflowResult(result, resultStore, {
          mode: delivery?.mode,
                    maxChars: delivery?.maxChars,
          preview: delivery?.preview,
          select: selection,
        });
        return {
          content: protectedMcpTextContent(
            JSON.stringify({ ...response, workflowId, progress: mailbox.status(workflowId) })
          ),
        };
      } catch (error) {
        return { content: protectedMcpTextContent(errorText(error)), isError: true };
      } finally {
        if (mailbox.activeCount() === 0) {
          clearTimeout(timeout);
          deps.signal.removeEventListener('abort', stop);
        }
      }
    }
  );
  return server;
};
