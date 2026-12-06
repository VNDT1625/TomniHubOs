/**
 * Lightweight typed Laya choice node for Workflow v2.
 * Decisions never grant a tool capability and never infer a choice on failure.
 * The model only sees a bounded, explicit part of a dependency's output.
 */
import { createLayaPipelinePredictor, getSharedLayaSidecarClient } from '@process/services/security/layaSidecarClient';
import type {
  LayaPredictor,
  LayaQuestionChoice,
  LayaAnswerChoice,
} from '@process/services/security/layaSemanticEgressModel';
import type { WorkflowToolResult } from '../workflowEngine';

const MAX_CONTEXT = 1_024;
const MAX_QUESTION = 320;
const MAX_CHOICE_DESC = 240;
const KEY = /^[a-z][a-z0-9_]{0,47}$/u;
const UNSAFE_PATH = new Set(['__proto__', 'prototype', 'constructor']);

/**
 * Trigger the existing shared Laya sidecar as early as possible.
 * This only checks model readiness, not authority to execute the next tool.
 * ResourceCoordinator still admits every decision step separately.
 */
export type WorkflowLayaReadiness = Readonly<{
  ready: boolean;
  state: 'ready' | 'warming' | 'unavailable';
  waitedMs: number;
  resourceAdmission: 'checked_per_decision';
  diagnostics?: ReturnType<typeof getSharedLayaSidecarClient>['diagnostics'];
}>;

export const prepareWorkflowLaya = async (waitMs: number): Promise<WorkflowLayaReadiness> => {
  const start = Date.now();
  const client = getSharedLayaSidecarClient();
  try {
    const ready = await client.whenReady(waitMs);
    return {
      ready,
      state: ready ? 'ready' : client.state === 'failed' ? 'unavailable' : 'warming',
      waitedMs: Date.now() - start,
      resourceAdmission: 'checked_per_decision',
      diagnostics: client.diagnostics,
    };
  } catch {
    return {
      ready: false,
      state: 'unavailable',
      waitedMs: Date.now() - start,
      resourceAdmission: 'checked_per_decision',
      diagnostics: client.diagnostics,
    };
  }
};

export type WorkflowLayaDecision = Readonly<{
  question: string;
  choices: Readonly<Record<string, string>>;
  context?: string;
  contextFrom?: Readonly<{ stepId: string; decode?: 'mcpText' | 'mcpJson'; path?: readonly string[] }>;
  minConfidence?: number;
  onUncertain?: 'ask_agent';
}>;

export type WorkflowLayaDecisionOutput = Readonly<{
  decisionBy: 'laya';
  choice: string | null;
  confidence: number | null;
  needsAgent: boolean;
  reason?: 'low_confidence' | 'invalid_prediction' | 'model_unavailable';
  readiness?: WorkflowLayaReadiness;
}>;

export const validateWorkflowLayaDecision = (config: WorkflowLayaDecision, dependsOn: readonly string[]): void => {
  if (
    !config ||
    typeof config !== 'object' ||
    typeof config.question !== 'string' ||
    !config.question.trim() ||
    config.question.length > MAX_QUESTION
  ) {
    throw new Error('WORKFLOW_LAYA_QUESTION_INVALID');
  }
  const entries = Object.entries(config.choices ?? {});
  if (
    entries.length < 2 ||
    entries.length > 6 ||
    entries.some(
      ([key, desc]) => !KEY.test(key) || typeof desc !== 'string' || !desc.trim() || desc.length > MAX_CHOICE_DESC
    )
  ) {
    throw new Error('WORKFLOW_LAYA_CHOICES_INVALID');
  }
  if (config.context !== undefined && (typeof config.context !== 'string' || config.context.length > MAX_CONTEXT)) {
    throw new Error('WORKFLOW_LAYA_CONTEXT_INVALID');
  }
  if (config.contextFrom) {
    const src = config.contextFrom;
    if (
      !dependsOn.includes(src.stepId) ||
      (src.decode !== undefined && !['mcpText', 'mcpJson'].includes(src.decode)) ||
      (src.path?.length ?? 0) > 12 ||
      src.path?.some((segment) => !segment || segment.length > 128 || UNSAFE_PATH.has(segment))
    ) {
      throw new Error('WORKFLOW_LAYA_BINDING_INVALID');
    }
  }
  if (!config.context && !config.contextFrom) throw new Error('WORKFLOW_LAYA_CONTEXT_REQUIRED');
  if (
    config.minConfidence !== undefined &&
    (!Number.isFinite(config.minConfidence) || config.minConfidence < 0.5 || config.minConfidence > 1)
  ) {
    throw new Error('WORKFLOW_LAYA_CONFIDENCE_INVALID');
  }
  if (config.onUncertain && config.onUncertain !== 'ask_agent') {
    throw new Error('WORKFLOW_LAYA_FALLBACK_INVALID');
  }
};

const atPath = (source: unknown, path: readonly string[]): unknown => {
  let current = source;
  for (const part of path) {
    if (UNSAFE_PATH.has(part)) return undefined;
    if (Array.isArray(current) && /^(0|[1-9][0-9]*)$/u.test(part)) current = current[Number(part)];
    else if (current !== null && typeof current === 'object' && Object.hasOwn(current, part))
      current = (current as Record<string, unknown>)[part];
    else return undefined;
  }
  return current;
};

const bounded = (value: unknown): string | undefined => {
  if (value === undefined || value === null) return undefined;
  const raw = typeof value === 'string' ? value : JSON.stringify(value);
  if (typeof raw !== 'string' || !raw.trim()) return undefined;
  // Preserve beginning and end of structured results, with a hard cap before inference.
  if (raw.length <= MAX_CONTEXT) return raw;
  return `${raw.slice(0, 765)}\n…\n${raw.slice(-256)}`;
};

export const layaDecisionContext = (
  config: WorkflowLayaDecision,
  prior: ReadonlyMap<string, WorkflowToolResult>
): string | undefined => {
  const source = config.contextFrom;
  if (!source) return bounded(config.context);
  const previous = prior.get(source.stepId);
  if (!previous || previous.status !== 'succeeded') return undefined;
  let value = previous.output;
  if (source.decode) {
    if (!Array.isArray(value) || value.length !== 1 || value[0]?.type !== 'text' || typeof value[0]?.text !== 'string')
      return undefined;
    value = value[0].text as string;
    if (source.decode === 'mcpJson') {
      try {
        value = JSON.parse(value as string);
      } catch {
        return undefined;
      }
    }
  }
  const selected = atPath(value, source.path ?? []);
  return bounded(selected);
};

/** Genuine inference; no deterministic fake success on failed/unready model. */
export const runWorkflowLayaDecision = async (
  config: WorkflowLayaDecision,
  prior: ReadonlyMap<string, WorkflowToolResult>,
  signal: AbortSignal,
  predictor: LayaPredictor = createLayaPipelinePredictor(undefined, { readyBudgetMs: 4_000 })
): Promise<WorkflowLayaDecisionOutput> => {
  const context = layaDecisionContext(config, prior);
  if (!context)
    return { decisionBy: 'laya', choice: null, confidence: null, needsAgent: true, reason: 'invalid_prediction' };
  const question: LayaQuestionChoice = {
    type: 'choice',
    instructions: config.question,
    criteria: config.choices,
  };
  let prediction: LayaAnswerChoice | undefined;
  try {
    const response = await predictor({ body: context }, { workflowChoice: question }, signal);
    prediction = response.answers?.workflowChoice as LayaAnswerChoice | undefined;
  } catch {
    return { decisionBy: 'laya', choice: null, confidence: null, needsAgent: true, reason: 'model_unavailable' };
  }
  if (
    !prediction ||
    typeof prediction.choice !== 'string' ||
    !Object.hasOwn(config.choices, prediction.choice) ||
    typeof prediction.confidence !== 'number' ||
    !Number.isFinite(prediction.confidence) ||
    prediction.confidence < 0 ||
    prediction.confidence > 1
  ) {
    return { decisionBy: 'laya', choice: null, confidence: null, needsAgent: true, reason: 'invalid_prediction' };
  }
  if (prediction.confidence < (config.minConfidence ?? 0.85)) {
    return {
      decisionBy: 'laya',
      choice: null,
      confidence: prediction.confidence,
      needsAgent: true,
      reason: 'low_confidence',
    };
  }
  return { decisionBy: 'laya', choice: prediction.choice, confidence: prediction.confidence, needsAgent: false };
};
