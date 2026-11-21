/**
 * @license
 * Copyright 2025 Tomny (github.com/VNDT1625/OmniAgent)
 * SPDX-License-Identifier: Apache-2.0
 */

import { verifyMasked } from '@process/services/chatPipeline/stages/layaSecurityStage';
import type { PipelineExecutionResult } from '@process/services/chatPipeline/types';
import type { MaskSpan, SessionTempSecretStore } from '@process/services/security/sessionTempSecrets';
import {
  SECURITY_ASK_REASONS,
  type SecurityConfirmReason,
  type SecurityConfirmRequest,
} from '@/common/security/securityConfirmContract';

/** A preview span in offsets of the held original query. Carries a placeholder ref, never a value. */
export type HeldPreviewSpan = Readonly<{ start: number; end: number; type: string; ref: string }>;

/** What Main keeps about one held ask. The original text stays in Main and never crosses IPC. */
export type HeldAsk = Readonly<{
  stageId: string;
  reason: SecurityConfirmReason;
  original: string;
  maskedText: string;
  preview: readonly HeldPreviewSpan[];
  choices: readonly string[];
}>;

/** Type given to spans a user adds in the dialog. The store maps it to `other`. */
const USER_SPAN_TYPE: MaskSpan['type'] = 'other';

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const isPreviewSpan = (value: unknown): value is HeldPreviewSpan =>
  isRecord(value) &&
  typeof value.type === 'string' &&
  typeof value.ref === 'string' &&
  typeof value.start === 'number' &&
  typeof value.end === 'number';

/**
 * The ask a run stopped on, read from the blocking stage's own evidence. Undefined for any other stop, so a held send
 * exists only when the security stage asked for confirmation.
 */
export const readAskOutcome = (result: PipelineExecutionResult): HeldAsk | undefined => {
  if (result.status !== 'blocked' || result.blockedReasonCode !== 'SECURITY_CONFIRMATION_REQUIRED') return undefined;
  const stage = result.executedStages.at(-1);
  const outcome = stage?.evidence?.securityOutcome;
  if (!stage || !isRecord(outcome) || outcome.kind !== 'ask') return undefined;
  const preview = outcome.preview;
  if (
    typeof outcome.reason !== 'string' ||
    !(SECURITY_ASK_REASONS as readonly string[]).includes(outcome.reason) ||
    !isRecord(preview) ||
    typeof preview.maskedText !== 'string' ||
    !Array.isArray(preview.spans) ||
    !preview.spans.every(isPreviewSpan) ||
    !Array.isArray(outcome.choices)
  ) {
    return undefined;
  }
  return {
    stageId: stage.stageId,
    reason: outcome.reason as SecurityConfirmReason,
    // The blocked run's query is the text the security stage inspected, so the preview offsets refer to it.
    original: result.finalQuery,
    maskedText: preview.maskedText,
    preview: preview.spans,
    choices: outcome.choices.filter((choice): choice is string => typeof choice === 'string'),
  };
};

/** Longest preview a hold accepts. Equals the trace's text limit, so the dialog never shows a cut-off preview. */
const HELD_PREVIEW_MAX_CHARS = 2_000;

/** The ask a send can be held on. A preview too long to show in full is refused, so nothing is confirmed unseen. */
export const readHeldAsk = (result: PipelineExecutionResult): HeldAsk | undefined => {
  const ask = readAskOutcome(result);
  return ask && ask.maskedText.length <= HELD_PREVIEW_MAX_CHARS ? ask : undefined;
};

/** The run as the inspector shows it. After an ask, the query is the masked preview, never the typed text. */
export const traceResultFor = (result: PipelineExecutionResult): PipelineExecutionResult => {
  const ask = readAskOutcome(result);
  return ask ? { ...result, finalQuery: ask.maskedText } : result;
};

export type HeldChoiceReview = Readonly<{ ok: true; query: string; maskedSpans: number }> | Readonly<{ ok: false }>;

/**
 * The text a confirmed send carries. The preview spans always stay masked: a choice can add masks, never remove them.
 * Added spans are checked against the held text, then re-masked by the store, and the result is re-scanned. Raw values
 * never leave Main; the caller gets masked text only.
 */
export const maskForHeldChoice = async (
  held: HeldAsk,
  choice: SecurityConfirmRequest,
  placeholders: SessionTempSecretStore
): Promise<HeldChoiceReview> => {
  if (choice.choice === 'cancel') return { ok: false };
  const original = held.original;
  const spans: MaskSpan[] = held.preview.map((span) => ({
    start: span.start,
    end: span.end,
    type: span.type as MaskSpan['type'],
  }));
  if (choice.choice === 'edit_spans') {
    for (const span of choice.spans) {
      if (span.end > original.length) return { ok: false };
      spans.push({ start: span.start, end: span.end, type: USER_SPAN_TYPE });
    }
  }
  try {
    if (spans.length === 0) return { ok: true, query: original, maskedSpans: 0 };
    const stored = await placeholders.mask(original, spans);
    const values = spans.map((span) => original.slice(span.start, span.end));
    if (!verifyMasked(stored.text, values, new Set<string>())) return { ok: false };
    return { ok: true, query: stored.text, maskedSpans: stored.replacements.length };
  } catch {
    return { ok: false };
  }
};
