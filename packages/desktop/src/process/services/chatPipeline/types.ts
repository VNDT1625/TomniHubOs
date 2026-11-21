/**
 * @license
 * Copyright 2025 Tomny (github.com/VNDT1625/OmniAgent)
 * SPDX-License-Identifier: Apache-2.0
 */

import type {
  ChatPipelineDefinition,
  ChatPipelineStageRef,
  ChatStageMetadata,
  DecisionTaskId,
  PipelineModelCallTrace,
  PipelineRunTrace,
  PipelineSimulationResult,
  PipelineStageMetric,
  PipelineStageTrace,
  StageDecision,
  StagePhase,
  StageRole,
} from '@/common/types/pipeline';
import type { DecisionSession } from './decisionSession';

export type {
  ChatPipelineDefinition,
  ChatPipelineStageRef,
  ChatStageMetadata,
  DecisionTaskId,
  PipelineModelCallTrace,
  PipelineRunTrace,
  PipelineSimulationResult,
  PipelineStageMetric,
  PipelineStageTrace,
  StageDecision,
  StagePhase,
  StageRole,
};

export type ChatStageInput = Readonly<{
  schemaVersion: 1;
  runId: string;
  stageId: string;
  query: string;
  context?: string;
  grounding?: Record<string, unknown>;
  artifacts?: readonly string[];
  config?: Record<string, unknown>;
  signal?: AbortSignal;
  isDryRun?: boolean;
  /** Who produced `query`. Set by Main only; absent means the user typed it (see SecurityTextOrigin). */
  origin?: SecurityTextOrigin;
  /** Shared decision model for this run. Absent when no model is connected; stages then use their fallback. */
  decision?: DecisionSession;
}>;

/**
 * Who produced the text a security stage inspects. Set by Main only, never from a stage's config or a manifest.
 * An absent value means the user typed it. Retrieved, tool, OCR and attachment text is non-user.
 */
export type SecurityTextOrigin = 'user' | 'retrieved_doc' | 'tool_output' | 'ocr' | 'attachment' | 'model_output';

/** Why a security stage holds the send for a confirmation (accuracy plan 4.4; owner ASK list). */
export type SecurityAskReason =
  | 'financial_transfer'
  | 'secret_egress_third_party'
  | 'destructive_action'
  | 'injection_paraphrase';

export type SecurityAskChoice = 'mask_all' | 'send_as_is' | 'cancel';

/** Span offsets in ORIGINAL query text. `ref` is the placeholder shown in the preview, never a value. */
export type SecurityAskSpan = Readonly<{ type: string; start: number; end: number; ref: string }>;

/**
 * The single confirmation a security stage asks for. It carries masked text and offsets only: no secret value.
 * Surfaced as `evidence.securityOutcome` of the blocked stage (reasonCode SECURITY_CONFIRMATION_REQUIRED) until
 * the confirmation path (AP-16) exists. The Hub dialog renders reason, preview and the three choices.
 */
export type SecurityAskOutcome = Readonly<{
  kind: 'ask';
  reason: SecurityAskReason;
  preview: Readonly<{ maskedText: string; spans: readonly SecurityAskSpan[] }>;
  choices: readonly SecurityAskChoice[];
}>;

/** Non-blocking notice for the UI: the send went on with N value spans masked. Counts only, no values. */
export type SecurityMaskNotice = Readonly<{
  kind: 'mask';
  maskedSpans: number;
  types: Readonly<Record<string, number>>;
  analysis: 'ok' | 'degraded';
}>;

/** Non-blocking notice: a low-entropy value in code was left as it is (for example `password='123456'`). */
export type SecurityLowEntropyNotice = Readonly<{ kind: 'low_entropy'; values: number }>;

/** Non-blocking notice: retrieved context was dropped because part of it could not be scanned by the model. */
export type SecurityDropNotice = Readonly<{ kind: 'dropped'; chunk: 'context' }>;

export type SecurityNotice = SecurityMaskNotice | SecurityLowEntropyNotice | SecurityDropNotice;

export type ChatStageOutput = Readonly<{
  decision: StageDecision;
  query?: string;
  context?: string;
  grounding?: Record<string, unknown>;
  artifacts?: readonly string[];
  evidence?: Record<string, unknown>;
  reasonCode?: string;
}>;

export interface IChatStage {
  readonly id: string;
  readonly displayName: string;
  readonly description: string;
  readonly phase: StagePhase;
  readonly icon?: string;
  readonly defaultEnabled: boolean;
  readonly defaultTimeoutMs?: number;
  /** Main-vetted builtin with idempotent, read-only execution; only these may retry transient failures. */
  readonly retrySafe?: boolean;
  /** `guard` stages fail closed. Defaults to `standard`. */
  readonly role?: StageRole;
  /** Tasks asked of the shared decision model; the first request answers all planned tasks at once. */
  readonly decisionTasks?: readonly DecisionTaskId[];
  execute(input: ChatStageInput): Promise<ChatStageOutput>;
}

export type StageExecutionTelemetry = Readonly<{
  stageId: string;
  stageRegistryId: string;
  decision: StageDecision;
  durationMs: number;
  evidence?: Record<string, unknown>;
  error?: string;
  /** Model calls (and cache hits) this stage made, by id. */
  modelCallIds?: readonly string[];
}>;

export type PipelineExecutionResult = Readonly<{
  status: 'completed' | 'blocked' | 'aborted' | 'direct_action';
  directActionPayload?: Record<string, unknown>;
  finalQuery: string;
  finalContext?: string;
  grounding?: Record<string, unknown>;
  artifacts?: readonly string[];
  executedStages: readonly StageExecutionTelemetry[];
  blockedReasonCode?: string;
  totalDurationMs: number;
  modelCalls?: readonly PipelineModelCallTrace[];
  /** True when a security stage allowed the turn on its deterministic checks because the model did not answer in time. */
  analysisDegraded?: boolean;
}>;

export type SimulatePipelineParams = Readonly<{
  definition: ChatPipelineDefinition;
  probeQuery?: string;
  initialContext?: string;
  signal?: AbortSignal;
}>;
