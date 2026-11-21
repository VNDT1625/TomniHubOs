/**
 * @license
 * Copyright 2025 Tomny (github.com/VNDT1625/OmniAgent)
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * Pure model for the held-send dialog and the notice chip (accuracy plan AP-16, sections 4.2 and 4.3).
 *
 * Inputs are the masked preview and its span offsets from the run trace. The model never sees a raw value: it aligns
 * the masked text with the original offsets so the person can mark more text as secret, and it turns that selection
 * into original offsets for `edit_spans`.
 */

import type { PipelineRunTrace } from '@/common/types/pipeline';
import {
  SECURITY_ASK_REASONS,
  SECURITY_CONFIRM_CHOICES,
  SECURITY_CONFIRM_MAX_EDIT_SPANS,
  type SecurityConfirmChoiceId,
  type SecurityConfirmReason,
  type SecurityConfirmRequest,
  type SecurityConfirmSpan,
} from '@/common/security/securityConfirmContract';
import type { SessionPlaceholderType } from '@/common/security/sessionPlaceholderContract';

/** One placeholder token in the masked preview. It carries a number and a type only, never a value. */
const TOKEN_PATTERN = /\{\{secret:([1-9][0-9]{0,8}):([a-z_]{2,20})\}\}/gu;

/** A span as the run trace carries it: offsets into the original text plus the placeholder ref. */
export type TraceSpan = Readonly<{ start: number; end: number; type: string; ref: string }>;

/** A plain-text part of the preview. Its characters equal the original characters at `originalStart`. */
export type PreviewText = Readonly<{ kind: 'text'; text: string; maskedStart: number; originalStart: number }>;

/** A placeholder chip. Its original offsets are trusted only when the preview is aligned. */
export type PreviewSecret = Readonly<{
  kind: 'secret';
  n: number;
  type: string;
  maskedStart: number;
  maskedEnd: number;
  originalStart: number;
  originalEnd: number;
}>;

export type PreviewSegment = PreviewText | PreviewSecret;

export type ConfirmPrompt = Readonly<{
  conversationId: string;
  stageId: string;
  reason: SecurityConfirmReason;
  choices: readonly SecurityConfirmChoiceId[];
  segments: readonly PreviewSegment[];
  /** False when the preview cannot be aligned to the original offsets. The dialog then offers no edit. */
  canEdit: boolean;
}>;

/** A range of the masked preview, in masked-text offsets. */
export type MaskedRange = Readonly<{ start: number; end: number }>;

/** What the dialog draws for the preview: plain text, a secret chip, or a span the person marked in this dialog. */
export type DisplayPiece =
  | Readonly<{ kind: 'text'; text: string; maskedStart: number }>
  | Readonly<{ kind: 'secret'; n: number; type: string; key: string }>
  | Readonly<{ kind: 'pending'; index: number; key: string }>;

const isReason = (value: unknown): value is SecurityConfirmReason =>
  typeof value === 'string' && (SECURITY_ASK_REASONS as readonly string[]).includes(value);

const isChoice = (value: unknown): value is SecurityConfirmChoiceId =>
  typeof value === 'string' && (SECURITY_CONFIRM_CHOICES as readonly string[]).includes(value);

/**
 * Splits the masked preview into text and chip segments and aligns each chip with its trace span. Alignment holds only
 * when there is one token per span, in the same order, and each token starts where its span starts in the original.
 */
export const alignPreview = (
  maskedText: string,
  spans: readonly TraceSpan[]
): Readonly<{ segments: readonly PreviewSegment[]; aligned: boolean }> => {
  const tokens = [...maskedText.matchAll(TOKEN_PATTERN)];
  const ordered = [...spans].toSorted((left, right) => left.start - right.start);
  let aligned = tokens.length === ordered.length;
  const segments: PreviewSegment[] = [];
  let maskedCursor = 0;
  // Original index minus masked index for the text that follows the tokens seen so far.
  let delta = 0;

  const pushText = (maskedEnd: number): void => {
    if (maskedEnd <= maskedCursor) return;
    segments.push({
      kind: 'text',
      text: maskedText.slice(maskedCursor, maskedEnd),
      maskedStart: maskedCursor,
      originalStart: maskedCursor + delta,
    });
  };

  tokens.forEach((token, index) => {
    const maskedStart = token.index ?? 0;
    const maskedEnd = maskedStart + token[0].length;
    pushText(maskedStart);
    const span = ordered[index];
    const originalStart = span ? span.start : maskedStart + delta;
    const originalEnd = span ? span.end : originalStart + (maskedEnd - maskedStart);
    if (!span || span.start !== maskedStart + delta) aligned = false;
    segments.push({
      kind: 'secret',
      n: Number(token[1]),
      type: token[2] ?? '',
      maskedStart,
      maskedEnd,
      originalStart,
      originalEnd,
    });
    delta += originalEnd - originalStart - (maskedEnd - maskedStart);
    maskedCursor = maskedEnd;
  });
  pushText(maskedText.length);
  return { segments, aligned };
};

/**
 * The ask a held send is waiting on, read from the newest stage that carries one. Undefined when no stage asks, or
 * when the reason or every choice is unknown, so the dialog never opens on a shape it does not understand.
 */
export const readConfirmPrompt = (
  conversationId: string,
  trace: PipelineRunTrace | null | undefined
): ConfirmPrompt | undefined => {
  if (!trace) return undefined;
  const stage = [...trace.stages].toReversed().find((item) => item.securityOutcome?.kind === 'ask');
  const outcome = stage?.securityOutcome;
  if (!stage || !outcome || !isReason(outcome.reason)) return undefined;
  const choices = outcome.choices.filter(isChoice);
  if (choices.length === 0) return undefined;
  const { segments, aligned } = alignPreview(outcome.maskedText, outcome.spans);
  return {
    conversationId,
    stageId: stage.stageId,
    reason: outcome.reason,
    choices,
    segments,
    canEdit: aligned && choices.includes('edit_spans'),
  };
};

/**
 * Original offsets for a selection in the masked preview. The selection must sit inside one plain-text segment and
 * must hold something other than spaces. Leading and trailing spaces are trimmed. Undefined otherwise.
 */
export const originalRangeFor = (prompt: ConfirmPrompt, range: MaskedRange): SecurityConfirmSpan | undefined => {
  if (!prompt.canEdit || !(range.end > range.start)) return undefined;
  for (const segment of prompt.segments) {
    if (segment.kind !== 'text') continue;
    const segmentEnd = segment.maskedStart + segment.text.length;
    if (range.start < segment.maskedStart || range.end > segmentEnd) continue;
    const selected = segment.text.slice(range.start - segment.maskedStart, range.end - segment.maskedStart);
    const leading = selected.length - selected.trimStart().length;
    const trimmed = selected.trim();
    if (trimmed.length === 0) return undefined;
    const start = segment.originalStart + (range.start - segment.maskedStart) + leading;
    return { start, end: start + trimmed.length };
  }
  return undefined;
};

/** Adds a span the person marked. Overlapping or touching spans merge. Undefined when the cap is reached. */
export const addPendingSpan = (
  pending: readonly SecurityConfirmSpan[],
  span: SecurityConfirmSpan
): readonly SecurityConfirmSpan[] | undefined => {
  let next: SecurityConfirmSpan = { start: span.start, end: span.end };
  const kept: SecurityConfirmSpan[] = [];
  for (const item of pending) {
    if (item.end < next.start || next.end < item.start) {
      kept.push(item);
    } else {
      next = { start: Math.min(item.start, next.start), end: Math.max(item.end, next.end) };
    }
  }
  kept.push(next);
  if (kept.length > SECURITY_CONFIRM_MAX_EDIT_SPANS) return undefined;
  return kept.toSorted((left, right) => left.start - right.start);
};

/** Removes the marked span at `index`. */
export const removePendingSpan = (
  pending: readonly SecurityConfirmSpan[],
  index: number
): readonly SecurityConfirmSpan[] => pending.filter((_span, position) => position !== index);

const pendingIndexAt = (pending: readonly SecurityConfirmSpan[], original: number): number =>
  pending.findIndex((span) => original >= span.start && original < span.end);

/**
 * The preview as the dialog draws it: plain text split around the spans the person marked, and chips for placeholders.
 * A marked span is drawn as a chip, so its text is never shown again in this dialog.
 */
export const displayPieces = (prompt: ConfirmPrompt, pending: readonly SecurityConfirmSpan[]): DisplayPiece[] => {
  const pieces: DisplayPiece[] = [];
  prompt.segments.forEach((segment, segmentIndex) => {
    if (segment.kind === 'secret') {
      pieces.push({ kind: 'secret', n: segment.n, type: segment.type, key: `s${segmentIndex}` });
      return;
    }
    const { text, maskedStart, originalStart } = segment;
    const indexOf = (offset: number): number =>
      prompt.canEdit && pending.length > 0 ? pendingIndexAt(pending, originalStart + offset) : -1;
    let runStart = 0;
    let runKey = indexOf(0);
    const flush = (end: number, key: number): void => {
      if (end <= runStart) return;
      if (key === -1) {
        pieces.push({ kind: 'text', text: text.slice(runStart, end), maskedStart: maskedStart + runStart });
      } else {
        pieces.push({ kind: 'pending', index: key, key: `p${segmentIndex}-${key}-${runStart}` });
      }
    };
    for (let offset = 1; offset <= text.length; offset += 1) {
      const key = offset < text.length ? indexOf(offset) : -2;
      if (key !== runKey) {
        flush(offset, runKey);
        runStart = offset;
        runKey = key;
      }
    }
  });
  return pieces;
};

/** Counts from the notices of the run, for the notice chip. Counts only; no value and no type detail is read. */
export type NoticeSummary = Readonly<{
  maskedSpans: number;
  lowEntropyValues: number;
  dropped: number;
  degraded: boolean;
}>;

export const summarizeNotices = (trace: PipelineRunTrace | null | undefined): NoticeSummary => {
  const summary = { maskedSpans: 0, lowEntropyValues: 0, dropped: 0, degraded: false };
  for (const stage of trace?.stages ?? []) {
    for (const notice of stage.securityNotices ?? []) {
      if (notice.kind === 'mask') {
        summary.maskedSpans += notice.maskedSpans;
        if (notice.analysis === 'degraded') summary.degraded = true;
      } else if (notice.kind === 'low_entropy') {
        summary.lowEntropyValues += notice.values;
      } else {
        summary.dropped += 1;
      }
    }
  }
  return summary;
};

/** The chip type label keys, one per placeholder type. A key per type keeps every label typed. */
export const TYPE_LABEL_KEYS = {
  password: 'conversation.securityConfirm.type.password',
  api_key: 'conversation.securityConfirm.type.api_key',
  token: 'conversation.securityConfirm.type.token',
  bank_account: 'conversation.securityConfirm.type.bank_account',
  id_number: 'conversation.securityConfirm.type.id_number',
  phone: 'conversation.securityConfirm.type.phone',
  private_key: 'conversation.securityConfirm.type.private_key',
  connection_string: 'conversation.securityConfirm.type.connection_string',
  other: 'conversation.securityConfirm.type.other',
} as const satisfies Record<SessionPlaceholderType, string>;

/** Main error codes of security.confirm, mapped to notice keys. Anything else is the unavailable notice. */
export const CONFIRM_ERROR_KEYS = {
  DENIED: 'conversation.securityConfirm.errors.denied',
  INVALID_REQUEST: 'conversation.securityConfirm.errors.invalidRequest',
  NO_PENDING_CONFIRMATION: 'conversation.securityConfirm.errors.noPending',
  REVIEW_FAILED: 'conversation.securityConfirm.errors.reviewFailed',
  RESUME_FAILED: 'conversation.securityConfirm.errors.resumeFailed',
} as const;

export const UNAVAILABLE_CONFIRM_KEY = 'conversation.securityConfirm.errors.unavailable' as const;

/**
 * The request for one choice, or undefined when the choice cannot be sent: `edit_spans` needs at least one marked
 * span on an aligned preview. Built with explicit branches so each request matches its wire shape.
 */
export const confirmRequest = (
  conversationId: string,
  prompt: ConfirmPrompt,
  choice: SecurityConfirmChoiceId,
  pending: readonly SecurityConfirmSpan[]
): SecurityConfirmRequest | undefined => {
  const base = { conversationId, runId: conversationId, stageId: prompt.stageId, reason: prompt.reason };
  if (choice === 'edit_spans') {
    return prompt.canEdit && pending.length > 0 ? { ...base, choice, spans: [...pending] } : undefined;
  }
  if (choice === 'send_masked') return { ...base, choice };
  return { ...base, choice: 'cancel' };
};

export const confirmErrorKey = (
  error: string
): (typeof CONFIRM_ERROR_KEYS)[keyof typeof CONFIRM_ERROR_KEYS] | typeof UNAVAILABLE_CONFIRM_KEY =>
  Object.hasOwn(CONFIRM_ERROR_KEYS, error)
    ? CONFIRM_ERROR_KEYS[error as keyof typeof CONFIRM_ERROR_KEYS]
    : UNAVAILABLE_CONFIRM_KEY;
