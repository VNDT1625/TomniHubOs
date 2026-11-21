/**
 * @license
 * Copyright 2025 Tomny (github.com/VNDT1625/OmniAgent)
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * Renderer-to-Main contract for the confirmation of a held send (accuracy plan AP-15b).
 *
 * The renderer answers with a choice only. It never sends a secret value: `edit_spans` carries offsets into the
 * held original query, and Main re-validates and re-masks them before anything reaches the model. A choice can add a
 * mask but never remove one. Only the choices in SECURITY_CONFIRM_CHOICES exist; there is no "send raw" choice.
 */

export const SECURITY_CONFIRM_CHANNEL = 'security.confirm';

/** A held send that receives no choice within this time is cancelled (fail closed). */
export const SECURITY_CONFIRM_TIMEOUT_MS = 5 * 60_000;

/** Most spans one edit may add. */
export const SECURITY_CONFIRM_MAX_EDIT_SPANS = 64;

const OFFSET_LIMIT = 1_000_000;
const ID_MAX_CHARS = 256;

export const SECURITY_ASK_REASONS = [
  'financial_transfer',
  'secret_egress_third_party',
  'destructive_action',
  'injection_paraphrase',
] as const;
export type SecurityConfirmReason = (typeof SECURITY_ASK_REASONS)[number];

/** Choices the dialog may offer. `send_masked` sends the masked text (placeholders only). */
export const SECURITY_CONFIRM_CHOICES = ['send_masked', 'edit_spans', 'cancel'] as const;
export type SecurityConfirmChoiceId = (typeof SECURITY_CONFIRM_CHOICES)[number];

/**
 * Maps the stage's choices (mask_all, send_as_is, cancel) onto the wire choices. Both stage send options send the masked
 * text, so they become one `send_masked`. `edit_spans` is always offered with an ask.
 */
export const securityWireChoices = (stageChoices: readonly string[]): SecurityConfirmChoiceId[] => {
  const sendsMasked = stageChoices.some((choice) => choice === 'mask_all' || choice === 'send_as_is');
  const cancels = stageChoices.includes('cancel');
  return [...(sendsMasked ? (['send_masked'] as const) : []), 'edit_spans', ...(cancels ? (['cancel'] as const) : [])];
};

export type SecurityConfirmSpan = Readonly<{ start: number; end: number }>;

export type SecurityConfirmBase = Readonly<{
  conversationId: string;
  runId: string;
  stageId: string;
  reason: SecurityConfirmReason;
}>;

/** The renderer's answer, one shape per choice. Spans are offsets into the held original text. */
export type SecurityConfirmRequest = SecurityConfirmBase &
  (
    | Readonly<{ choice: 'send_masked' }>
    | Readonly<{ choice: 'cancel' }>
    | Readonly<{ choice: 'edit_spans'; spans: readonly SecurityConfirmSpan[] }>
  );

export type SecurityConfirmParse = Readonly<{ ok: true; value: SecurityConfirmRequest }> | Readonly<{ ok: false }>;

const INVALID: SecurityConfirmParse = { ok: false };
const COMMON_KEYS = ['conversationId', 'runId', 'stageId', 'reason', 'choice'] as const;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const hasOnlyKeys = (value: Record<string, unknown>, keys: readonly string[]): boolean =>
  Object.keys(value).every((key) => keys.includes(key));

const isId = (value: unknown): value is string =>
  typeof value === 'string' && value.length > 0 && value.length <= ID_MAX_CHARS;

const isReason = (value: unknown): value is SecurityConfirmReason =>
  typeof value === 'string' && (SECURITY_ASK_REASONS as readonly string[]).includes(value);

const isOffset = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 && value <= OFFSET_LIMIT;

const parseSpan = (value: unknown): SecurityConfirmSpan | undefined => {
  if (!isRecord(value) || !hasOnlyKeys(value, ['start', 'end'])) return undefined;
  const { start, end } = value;
  if (!isOffset(start) || !isOffset(end) || end <= start) return undefined;
  return { start, end };
};

/**
 * Strict parse of an IPC payload. Every field is checked by hand; unknown keys, empty or inverted spans, and unknown
 * choices are invalid. Nothing unexpected is accepted, and a rejected payload carries no detail.
 */
export const parseSecurityConfirmRequest = (value: unknown): SecurityConfirmParse => {
  if (!isRecord(value)) return INVALID;
  if (!isId(value.conversationId) || !isId(value.runId) || !isId(value.stageId) || !isReason(value.reason)) {
    return INVALID;
  }
  const common: SecurityConfirmBase = {
    conversationId: value.conversationId,
    runId: value.runId,
    stageId: value.stageId,
    reason: value.reason,
  };
  const choice = value.choice;
  if (choice === 'send_masked' || choice === 'cancel') {
    return hasOnlyKeys(value, COMMON_KEYS) ? { ok: true, value: { ...common, choice } } : INVALID;
  }
  if (choice === 'edit_spans') {
    const raw = value.spans;
    if (
      !hasOnlyKeys(value, [...COMMON_KEYS, 'spans']) ||
      !Array.isArray(raw) ||
      raw.length === 0 ||
      raw.length > SECURITY_CONFIRM_MAX_EDIT_SPANS
    ) {
      return INVALID;
    }
    const spans: SecurityConfirmSpan[] = [];
    for (const item of raw) {
      const span = parseSpan(item);
      if (!span) return INVALID;
      spans.push(span);
    }
    return { ok: true, value: { ...common, choice, spans } };
  }
  return INVALID;
};

export const SECURITY_CONFIRM_ERRORS = [
  'DENIED',
  'INVALID_REQUEST',
  'NO_PENDING_CONFIRMATION',
  'REVIEW_FAILED',
  'RESUME_FAILED',
] as const;
export type SecurityConfirmError = (typeof SECURITY_CONFIRM_ERRORS)[number];

export type SecurityConfirmResult =
  | Readonly<{ ok: true; status: 'resumed' | 'cancelled' }>
  | Readonly<{ ok: false; error: SecurityConfirmError }>;

/** Facts the Main process reads from an IPC sender. Trusted only when every fact holds. */
export type SecurityConfirmSenderFacts = Readonly<{
  windowOpen: boolean;
  fromWindowContents: boolean;
  fromMainFrame: boolean;
  senderAlive: boolean;
  topLevelAppOrigin: boolean;
}>;

export const isTrustedSecurityConfirmSender = (facts: SecurityConfirmSenderFacts): boolean =>
  facts.windowOpen && facts.fromWindowContents && facts.fromMainFrame && facts.senderAlive && facts.topLevelAppOrigin;
