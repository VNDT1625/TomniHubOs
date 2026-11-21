/**
 * Deterministic, read-only Workflow v2 smoke test for the External MCP Gateway.
 * Uses the production DAG engine, JavaScript condition worker, result delivery
 * and mailbox on real MTUI-backed IDE reads/search. No command/write API exists
 * on this adapter, and its file choices are hardcoded inside the session root.
 */
import { randomUUID } from 'node:crypto';
import * as path from 'node:path';

import type { IdeMcpService } from '@package-apps/ide/process/mcp/ideServer';
import {
  executeToolWorkflow,
  type WorkflowToolStep,
  type WorkflowToolResult,
} from '@process/agentRuntime/agentMesh/workflowEngine';
import { createWorkflowMailbox } from '@process/agentRuntime/agentMesh/workflow/mailbox';
import {
  createWorkflowResultStore,
  deliverWorkflowResult,
} from '@process/agentRuntime/agentMesh/workflow/resultDelivery';

type SmokeCheck = Readonly<{ name: string; passed: boolean; evidence: string }>;
type StepSummary = Readonly<{
  id: string;
  tool: string;
  status: WorkflowToolResult['status'];
  durationMs?: number;
  error?: string;
}>;

const MAX_SMOKE_MS = 20_000;
const ROOT_FILE = 'package.json';
const SECONDARY_FILE = path.join('docs', 'core', 'chat-execution-flow.md');
const NONEXISTENT_FILE = '__tomny_workflow_smoke_missing__';
const MARKER = 'workflow_mailbox_poll';

const untilAbort = async <T>(operation: Promise<T>, signal: AbortSignal): Promise<T> => {
  if (signal.aborted) throw new Error('WORKFLOW_SMOKE_TIMEOUT');
  return await new Promise<T>((resolve, reject) => {
    const abort = () => {
      signal.removeEventListener('abort', abort);
      reject(new Error('WORKFLOW_SMOKE_TIMEOUT'));
    };
    signal.addEventListener('abort', abort, { once: true });
    operation.then(
      (value) => {
        signal.removeEventListener('abort', abort);
        resolve(value);
      },
      (error: unknown) => {
        signal.removeEventListener('abort', abort);
        reject(error);
      }
    );
  });
};

const summarize = (steps: readonly WorkflowToolResult[]): StepSummary[] =>
  steps.map(({ id, tool, status, durationMs, error }) => ({
    id,
    tool,
    status,
    ...(durationMs === undefined ? {} : { durationMs }),
    ...(error ? { error: error.slice(0, 220) } : {}),
  }));

export const runOmniWorkflowSmokeTest = async (
  rootPath: string,
  ide: Pick<IdeMcpService, 'readFile' | 'search'>
): Promise<{
  ok: boolean;
  readonly: true;
  elapsedMs: number;
  workflowId: string;
  checks: SmokeCheck[];
  steps: StepSummary[];
  mailbox: { checkpoints: number; events: number; unreadAfterPoll: number; eResultRecovered: boolean };
  context: { projectedChars: number; fullChars: number; savedChars: number };
}> => {
  const started = Date.now();
  const controller = new AbortController();
  const deadline = setTimeout(() => controller.abort(), MAX_SMOKE_MS);
  deadline.unref?.();
  const store = createWorkflowResultStore();
  const mailbox = createWorkflowMailbox(store);
  const workflowId = randomUUID();
  let active = 0;
  let maximumActive = 0;
  let firstAError = false;
  let eStarted = false;
  let eInFlight = false;
  let repairOverlappedE = false;
  let notifyEStarted!: () => void;
  const eStartedSignal = new Promise<void>((resolve) => {
    notifyEStarted = resolve;
  });
  let checkpointCount = 0;
  const events: string[] = [];
  const authorizeReadOnlyTool = async (step: WorkflowToolStep) => {
    const target = String(step.input.filePath ?? '');
    if (step.tool === 'tomny_read') {
      // Refuse any other file path even if a future code change accidentally
      // passes extra steps to this read-only self-test.
      const allowed = new Set([
        path.join(rootPath, ROOT_FILE),
        path.join(rootPath, SECONDARY_FILE),
        path.join(rootPath, NONEXISTENT_FILE),
      ]);
      if (!allowed.has(target)) throw new Error('WORKFLOW_SMOKE_PATH_NOT_ALLOWED');
    } else if (step.tool !== 'tomny_search' || step.input.query !== MARKER) {
      throw new Error('WORKFLOW_SMOKE_TOOL_NOT_ALLOWED');
    }
  };

  const invoke = async (step: WorkflowToolStep): Promise<unknown> => {
    if (controller.signal.aborted) throw new Error('WORKFLOW_SMOKE_TIMEOUT');
    await authorizeReadOnlyTool(step);
    active += 1;
    maximumActive = Math.max(maximumActive, active);
    events.push(`start:${step.id}`);
    if (step.id === 'repair_A' && eInFlight) repairOverlappedE = true;
    try {
      if (step.tool === 'tomny_read') {
        const result = await untilAbort(
          ide.readFile(step.input.filePath as string, { maxLines: 16, maxBytes: 2_000, lineNumbers: false }),
          controller.signal
        );
        if (result.binary || !result.text.trim()) throw new Error('WORKFLOW_SMOKE_UNREADABLE_FILE');
        return { readable: true, sizeBytes: result.sizeBytes, lines: result.totalLines, truncated: result.truncated };
      }
      eStarted = true;
      eInFlight = true;
      notifyEStarted();
      const matches = await untilAbort(
        ide.search(rootPath, MARKER, { maxResults: 5, glob: '*.ts' }),
        controller.signal
      );
      if (matches.length === 0) throw new Error('WORKFLOW_SMOKE_SEARCH_NO_MATCHES');
      return { searched: true, matches: matches.length, marker: MARKER };
    } catch (error) {
      if (step.id === 'A') firstAError = true;
      throw error;
    } finally {
      if (step.id === 'E') eInFlight = false;
      events.push(`finish:${step.id}`);
      active -= 1;
    }
  };

  // This gateway test is explicitly capped at 3 parallel read/search requests;
  // actual in-app scheduling is controlled by the ResourceCoordinator.
  let leases = 0;
  const waiting: Array<() => void> = [];
  const admit = async (_step: WorkflowToolStep, signal: AbortSignal) => {
    if (leases >= 3) {
      await new Promise<void>((resolve, reject) => {
        const proceed = () => {
          signal.removeEventListener('abort', abort);
          resolve();
        };
        const abort = () => {
          const i = waiting.indexOf(proceed);
          if (i >= 0) waiting.splice(i, 1);
          reject(new Error('WORKFLOW_SMOKE_CANCELLED'));
        };
        if (signal.aborted) {
          abort();
          return;
        }
        signal.addEventListener('abort', abort, { once: true });
        waiting.push(proceed);
      });
    }
    if (signal.aborted) throw new Error('WORKFLOW_SMOKE_CANCELLED');
    leases += 1;
    return {
      release: () => {
        leases -= 1;
        waiting.shift()?.();
      },
    };
  };

  const initialSteps: WorkflowToolStep[] = [
    { id: 'A', tool: 'tomny_read', input: { filePath: path.join(rootPath, NONEXISTENT_FILE) } },
    { id: 'B', tool: 'tomny_read', input: { filePath: path.join(rootPath, ROOT_FILE) } },
    { id: 'C', tool: 'tomny_read', input: { filePath: path.join(rootPath, SECONDARY_FILE) } },
    {
      id: 'E',
      tool: 'tomny_search',
      input: { query: MARKER },
      dependsOn: ['B', 'C'],
      whenExpr: {
        op: 'all',
        terms: [
          {
            op: 'compare',
            comparison: 'eq',
            left: { kind: 'step', stepId: 'B', field: 'status' },
            right: { kind: 'literal', value: 'succeeded' },
          },
          {
            op: 'compare',
            comparison: 'eq',
            left: { kind: 'step', stepId: 'C', field: 'status' },
            right: { kind: 'literal', value: 'succeeded' },
          },
        ],
      },
      whenScript: {
        language: 'javascript',
        source:
          '(data) => ({allow: data.B.status === "succeeded" && data.C.status === "succeeded" && data.B.output.readable && data.C.output.readable})',
      },
    },
  ];
  const job = mailbox.create(workflowId);
  job.reserveSteps(initialSteps.map((step) => step.id));
  let finished = false;
  const run = executeToolWorkflow(initialSteps, {
    signal: controller.signal,
    admit,
    admitCondition: admit,
    invoke,
    onStepSettled: job.onStepSettled,
  }).then(
    (result) => {
      finished = true;
      job.complete(result);
      return result;
    },
    (error) => {
      job.cancel();
      throw error;
    }
  );

  try {
    const checkpoint = await Promise.race([job.checkpoint(), run.then(() => mailbox.peek(workflowId))]);
    const finishedAtCheckpoint = finished;
    const eDoneAtCheckpoint = mailbox.peek(workflowId).events.some((event) => event.stepId === 'E');
    if (checkpoint.status === 'needs_agent') checkpointCount += 1;
    // Allow B/C's dependent E to start (or the original run to terminate),
    // then execute the repair during its actual IDE search operation.
    await Promise.race([eStartedSignal, run.then((): void => undefined)]);
    // Append a safe read-only repair to the SAME workflow. It is a new step,
    // never a replay of A/B/C/E.
    const repair = mailbox.resume(workflowId, ['repair_A']);
    const repairResult = await executeToolWorkflow(
      [{ id: 'repair_A', tool: 'tomny_read', input: { filePath: path.join(rootPath, ROOT_FILE) } }],
      { signal: controller.signal, admit, invoke, onStepSettled: repair.onStepSettled }
    );
    repair.complete(repairResult, true);
    const result = await run;
    const snapshot = mailbox.read(workflowId);
    const eventE = snapshot.events.find((event) => event.stepId === 'E');
    let eResultRecovered = false;
    if (eventE?.resultRef) {
      const recovered = JSON.parse(store.get(eventE.resultRef, 0, 4_000).text) as { searched?: boolean };
      eResultRecovered = recovered.searched === true;
    }
    const projected = deliverWorkflowResult(result, store, { mode: 'smart', maxChars: 8_000 });
    const fullChars = JSON.stringify(result).length;
    const projectedChars = JSON.stringify(projected).length;
    const checks: SmokeCheck[] = [
      {
        name: 'real_missing_file_error',
        passed: firstAError && result.steps[0]?.status === 'failed',
        evidence: 'A invoked IDE readFile and it rejected the nonexistent path.',
      },
      {
        name: 'parallel_branches',
        passed:
          maximumActive >= 2 &&
          events.indexOf('start:E') > events.indexOf('finish:B') &&
          events.indexOf('start:E') > events.indexOf('finish:C'),
        evidence: `Observed peak ${maximumActive} simultaneous IDE calls; E started after B and C finished.`,
      },
      {
        name: 'dependent_E',
        passed: result.steps[3]?.status === 'succeeded' && eStarted,
        evidence: `E used the real IDE search with ${MARKER} after B/C.`,
      },
      {
        name: 'custom_js_and_dsl',
        passed: result.steps[3]?.status === 'succeeded',
        evidence: 'E required both whenExpr and the sandboxed whenScript to pass.',
      },
      {
        name: 'early_checkpoint',
        passed:
          checkpoint.status === 'needs_agent' && checkpointCount === 1 && !finishedAtCheckpoint && !eDoneAtCheckpoint,
        evidence: `Status=${checkpoint.status}; original finished AT checkpoint=${finishedAtCheckpoint}; E completed AT checkpoint=${eDoneAtCheckpoint}.`,
      },
      {
        name: 'resume_without_replay',
        passed:
          repairResult.steps[0]?.status === 'succeeded' && events.filter((item) => item === 'start:A').length === 1,
        evidence: 'repair_A executed once as a new step in the original workflow mailbox; A was not replayed.',
      },
      {
        name: 'repair_overlaps_E',
        passed: repairOverlappedE,
        evidence: `repair_A started while E's IDE search was in-flight=${repairOverlappedE}.`,
      },
      {
        name: 'mailbox_and_result_ref',
        passed: eResultRecovered && snapshot.events.some((event) => event.stepId === 'repair_A'),
        evidence: `Mailbox has ${snapshot.events.length} events; E resultRef read back successfully=${eResultRecovered}.`,
      },
      {
        name: 'bounded_result_delivery',
        passed: projectedChars <= 8_000,
        evidence: `Projected ${projectedChars} chars; raw ${fullChars}; net saved ${Math.max(0, fullChars - projectedChars)} (small outputs may grow due to references/metadata).`,
      },
    ];
    return {
      ok: checks.every((check) => check.passed),
      readonly: true,
      elapsedMs: Date.now() - started,
      workflowId,
      checks,
      steps: summarize([...result.steps, ...repairResult.steps]),
      mailbox: {
        checkpoints: checkpointCount,
        events: snapshot.events.length,
        unreadAfterPoll: mailbox.list()[0]?.unread ?? 0,
        eResultRecovered,
      },
      context: { projectedChars, fullChars, savedChars: Math.max(0, fullChars - projectedChars) },
    };
  } finally {
    clearTimeout(deadline);
    controller.abort();
    await run.catch((): void => undefined);
    store.clear();
    mailbox.clear();
  }
};
