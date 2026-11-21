import { bulkReadDirectory } from './workflowFirstTurnHint';

/**
 * Trusted host planning, derived from the user's current request, not from a
 * hidden chain of thought. A sidecar ToolRequest currently has no plan field.
 * Never require an extra MCP round-trip merely to declare intent.
 */
export type PreActionDecision =
  | Readonly<{
      execution: 'workflow';
      reason: 'read-all-directory';
      directory: string;
      steps: readonly ['tomny_glob', 'tomny_read'];
    }>
  | Readonly<{
      execution: 'adaptive';
      reason: 'needs-model-observation';
      steps: readonly [];
    }>;

type RoutingVerdict = { action: 'none' } | { action: 'deny'; reason: string };
const deny = (reason: string): RoutingVerdict => ({ action: 'deny', reason });
const record = (value: unknown): Record<string, unknown> | null =>
  value !== null && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : null;
const normalizedToolName = (value: string): string =>
  value.startsWith('mcp__') ? value.slice(value.lastIndexOf('__') + 2) : value;

const DISCOVERY_TOOLS = new Set([
  'tools_search', 'tools_recall', 'tools_guide', 'workflow_adapter_get',
  'workflow_status', 'workflow_mailbox_poll', 'workflow_result_get',
]);

export const decidePreActionRoute = (
  request: string,
  capabilities: { workflow: boolean; glob: boolean; read: boolean }
): PreActionDecision => {
  const directory = capabilities.workflow && capabilities.glob && capabilities.read
    ? bulkReadDirectory(request) : null;
  return directory
    ? { execution: 'workflow', reason: 'read-all-directory',
        directory, steps: ['tomny_glob', 'tomny_read'] }
    : { execution: 'adaptive', reason: 'needs-model-observation', steps: [] };
};

/**
 * The only enforceable pre-action choice is one grounded in the request and
 * available capabilities. Other decisions stay with the Agent, using rolling
 * planning and the normal permission checks. The gate does not grant tools.
 */
export const createPreActionDecisionGate = (
  request: string,
  capabilities: { workflow: boolean; glob: boolean; read: boolean }
) => {
  const decision = decidePreActionRoute(request, capabilities);
  let directCalls = 0;
  let workflowCalls = 0;
  const check = (name: string, input: unknown): RoutingVerdict => {
    const tool = normalizedToolName(name);
    if (DISCOVERY_TOOLS.has(tool)) return { action: 'none' };
    if (decision.execution === 'adaptive') {
      // No structured plan channel exists in the installed Tomny CLI. Do not
      // claim to inspect a model decision or force a redundant planning tool.
      if (tool === 'workflow_run') workflowCalls += 1;
      else directCalls += 1;
      return { action: 'none' };
    }
    if (tool !== 'workflow_run') {
      return deny('PRE_ACTION_USE_WORKFLOW_RUN: this request reads every file in a directory. Use ONE workflow_run with tomny_glob then tomny_read foreach. Do not use individual reads.');
    }
    const steps = record(input)?.steps;
    if (!Array.isArray(steps) || steps.length < 2) {
      return deny('PRE_ACTION_BULK_WORKFLOW_INVALID: expected two steps, glob and foreach read.');
    }
    const objects = steps.map(record);
    const find = objects.find((step) => step?.tool === 'tomny_glob' &&
      record(step.input)?.pattern === decision.directory + '/**/*' &&
      Number(record(step.input)?.maxResults) > 32);
    const read = objects.find((step) =>
      step?.tool === 'tomny_read' && !!find &&
      record(step.foreach)?.stepId === find.id &&
      record(step.foreach)?.source === 'files' &&
      Array.isArray(step.dependsOn) && step.dependsOn.includes(find.id) &&
      Number(record(step.foreach)?.maxItems ?? 32) <= 32);
    if (!find || !read) {
      return deny('PRE_ACTION_BULK_WORKFLOW_INVALID: use tomny_glob(pattern=directory/**/*,maxResults=33) -> tomny_read(dependsOn=find,foreach:{stepId:find,source:files,maxItems:32}).');
    }
    workflowCalls += 1;
    return { action: 'none' };
  };
  return { decision, check, stats: () => ({ directCalls, workflowCalls }) };
};
