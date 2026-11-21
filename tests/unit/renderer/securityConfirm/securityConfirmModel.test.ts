/**
 * @license
 * Copyright 2025 Tomny (github.com/VNDT1625/OmniAgent)
 * SPDX-License-Identifier: Apache-2.0
 */

import { describe, expect, it } from 'vitest';
import type { PipelineRunTrace } from '@/common/types/pipeline';
import { SESSION_PLACEHOLDER_TYPES } from '@/common/security/sessionPlaceholderContract';
import {
  addPendingSpan,
  alignPreview,
  confirmErrorKey,
  confirmRequest,
  displayPieces,
  originalRangeFor,
  readConfirmPrompt,
  removePendingSpan,
  summarizeNotices,
  TYPE_LABEL_KEYS,
  type ConfirmPrompt,
  type PreviewText,
  type TraceSpan,
} from '@/renderer/pages/conversation/securityConfirm/securityConfirmModel';

/** Builds the masked text the way the placeholder store does: each span becomes one `{{secret:N:type}}` token. */
const maskWith = (original: string, spans: TraceSpan[]): string => {
  let output = '';
  let cursor = 0;
  spans.forEach((span, index) => {
    output += original.slice(cursor, span.start);
    output += `{{secret:${index + 1}:${span.type}}}`;
    cursor = span.end;
  });
  return output + original.slice(cursor);
};

// Synthetic values only. Nothing here is a real credential.
const ORIGINAL = 'pass Xy9Qz7Lm and then account 0123456789 please';
const SPANS: TraceSpan[] = [
  {
    start: ORIGINAL.indexOf('Xy9Qz7Lm'),
    end: ORIGINAL.indexOf('Xy9Qz7Lm') + 8,
    type: 'password',
    ref: '{{secret:1:password}}',
  },
  {
    start: ORIGINAL.indexOf('0123456789'),
    end: ORIGINAL.indexOf('0123456789') + 10,
    type: 'bank_account',
    ref: '{{secret:2:bank_account}}',
  },
];
const MASKED = maskWith(ORIGINAL, SPANS);

const traceWith = (
  maskedText: string,
  spans: TraceSpan[],
  choices: string[] = ['send_masked', 'edit_spans', 'cancel'],
  reason = 'financial_transfer'
): PipelineRunTrace => ({
  runId: 'conv-1',
  at: 1,
  status: 'blocked',
  blockedReasonCode: 'SECURITY_CONFIRMATION_REQUIRED',
  finalQuery: maskedText,
  totalDurationMs: 1,
  modelCalls: [],
  stages: [
    {
      stageId: 'builtin:security',
      stageRegistryId: 'builtin:security',
      decision: 'block',
      durationMs: 1,
      modelCallIds: [],
      securityOutcome: { kind: 'ask', reason, maskedText, spans, choices },
    },
  ],
});

const textOf = (prompt: ConfirmPrompt): PreviewText[] =>
  prompt.segments.filter((segment): segment is PreviewText => segment.kind === 'text');

describe('alignPreview', () => {
  it('aligns every plain-text segment with the original text it came from', () => {
    const { segments, aligned } = alignPreview(MASKED, SPANS);
    expect(aligned).toBe(true);
    for (const segment of textOf({
      conversationId: 'c',
      stageId: 's',
      reason: 'destructive_action',
      choices: [],
      segments,
      canEdit: true,
    })) {
      expect(ORIGINAL.slice(segment.originalStart, segment.originalStart + segment.text.length)).toBe(segment.text);
    }
  });

  it('marks the chips with their type and number, and never with a value', () => {
    const { segments } = alignPreview(MASKED, SPANS);
    const chips = segments.filter((segment) => segment.kind === 'secret');
    expect(chips).toEqual([
      expect.objectContaining({
        kind: 'secret',
        n: 1,
        type: 'password',
        originalStart: SPANS[0]!.start,
        originalEnd: SPANS[0]!.end,
      }),
      expect.objectContaining({
        kind: 'secret',
        n: 2,
        type: 'bank_account',
        originalStart: SPANS[1]!.start,
        originalEnd: SPANS[1]!.end,
      }),
    ]);
  });

  it('reports misalignment when the token count differs from the spans', () => {
    const { aligned } = alignPreview(MASKED, SPANS.slice(0, 1));
    expect(aligned).toBe(false);
  });

  it('reports misalignment when a token does not start where its span starts', () => {
    const shifted: TraceSpan[] = [{ ...SPANS[0]!, start: 6 }, SPANS[1]!];
    expect(alignPreview(MASKED, shifted).aligned).toBe(false);
  });
});

describe('readConfirmPrompt', () => {
  it('reads the newest ask stage and keeps only the known choices', () => {
    const prompt = readConfirmPrompt('conv-1', traceWith(MASKED, SPANS, ['send_masked', 'bogus', 'cancel']));
    expect(prompt).toMatchObject({
      conversationId: 'conv-1',
      stageId: 'builtin:security',
      reason: 'financial_transfer',
      choices: ['send_masked', 'cancel'],
      canEdit: false,
    });
  });

  it('allows edits only when the preview is aligned and edit_spans is offered', () => {
    expect(readConfirmPrompt('conv-1', traceWith(MASKED, SPANS))?.canEdit).toBe(true);
    expect(readConfirmPrompt('conv-1', traceWith(MASKED, SPANS, ['send_masked', 'cancel']))?.canEdit).toBe(false);
  });

  it('returns nothing for a run without an ask, an unknown reason, or no choices', () => {
    expect(readConfirmPrompt('conv-1', undefined)).toBeUndefined();
    expect(readConfirmPrompt('conv-1', null)).toBeUndefined();
    expect(readConfirmPrompt('conv-1', traceWith(MASKED, SPANS, ['send_masked'], 'made_up_reason'))).toBeUndefined();
    expect(readConfirmPrompt('conv-1', traceWith(MASKED, SPANS, ['bogus']))).toBeUndefined();
    const noAsk: PipelineRunTrace = { ...traceWith(MASKED, SPANS), stages: [] };
    expect(readConfirmPrompt('conv-1', noAsk)).toBeUndefined();
  });
});

describe('originalRangeFor', () => {
  const prompt = (): ConfirmPrompt => readConfirmPrompt('conv-1', traceWith(MASKED, SPANS)) as ConfirmPrompt;

  it('maps a selection of plain text to the original offsets of the same characters', () => {
    const current = prompt();
    const maskedStart = MASKED.indexOf('and then');
    const range = originalRangeFor(current, { start: maskedStart, end: maskedStart + 'and then'.length });
    expect(range).toBeDefined();
    expect(ORIGINAL.slice(range!.start, range!.end)).toBe('and then');
  });

  it('trims spaces at both ends of the selection', () => {
    const current = prompt();
    const maskedStart = MASKED.indexOf(' and ');
    const range = originalRangeFor(current, { start: maskedStart, end: maskedStart + ' and '.length });
    expect(ORIGINAL.slice(range!.start, range!.end)).toBe('and');
  });

  it('refuses a selection that touches a chip, a blank selection, and an empty range', () => {
    const current = prompt();
    const chipStart = MASKED.indexOf('{{secret:1');
    expect(originalRangeFor(current, { start: chipStart - 2, end: chipStart + 5 })).toBeUndefined();
    const spaceStart = MASKED.indexOf(' and');
    expect(originalRangeFor(current, { start: spaceStart, end: spaceStart + 1 })).toBeUndefined();
    expect(originalRangeFor(current, { start: 3, end: 3 })).toBeUndefined();
  });

  it('refuses every selection on a preview that is not aligned', () => {
    const misaligned = readConfirmPrompt('conv-1', traceWith(MASKED, SPANS.slice(0, 1))) as ConfirmPrompt;
    const plain = MASKED.indexOf('and');
    expect(originalRangeFor({ ...misaligned, canEdit: false }, { start: plain, end: plain + 3 })).toBeUndefined();
  });
});

describe('pending spans', () => {
  it('merges overlapping and touching spans and keeps the list sorted', () => {
    let pending = addPendingSpan([], { start: 30, end: 34 }) ?? [];
    pending = addPendingSpan(pending, { start: 0, end: 4 }) ?? [];
    pending = addPendingSpan(pending, { start: 4, end: 9 }) ?? [];
    pending = addPendingSpan(pending, { start: 32, end: 40 }) ?? [];
    expect(pending).toEqual([
      { start: 0, end: 9 },
      { start: 30, end: 40 },
    ]);
  });

  it('stops at the edit cap', () => {
    let pending: readonly { start: number; end: number }[] = [];
    for (let index = 0; index < 64; index += 1) {
      pending = addPendingSpan(pending, { start: index * 10, end: index * 10 + 2 }) ?? pending;
    }
    expect(pending).toHaveLength(64);
    expect(addPendingSpan(pending, { start: 1000, end: 1002 })).toBeUndefined();
  });

  it('removes one span by its position', () => {
    const pending = [
      { start: 0, end: 2 },
      { start: 5, end: 7 },
    ];
    expect(removePendingSpan(pending, 0)).toEqual([{ start: 5, end: 7 }]);
  });
});

describe('displayPieces', () => {
  it('draws the masked preview as text and chips when nothing is marked', () => {
    const current = readConfirmPrompt('conv-1', traceWith(MASKED, SPANS)) as ConfirmPrompt;
    const pieces = displayPieces(current, []);
    expect(pieces.map((piece) => piece.kind)).toEqual(['text', 'secret', 'text', 'secret', 'text']);
    expect(
      pieces.filter((piece) => piece.kind === 'text').map((piece) => (piece.kind === 'text' ? piece.text : ''))
    ).toEqual(['pass ', ' and then account ', ' please']);
  });

  it('draws a marked span as a pending chip, never as its original text', () => {
    const current = readConfirmPrompt('conv-1', traceWith(MASKED, SPANS)) as ConfirmPrompt;
    const start = ORIGINAL.indexOf('and then');
    const pieces = displayPieces(current, [{ start, end: start + 'and then'.length }]);
    expect(pieces.some((piece) => piece.kind === 'pending' && piece.index === 0)).toBe(true);
    const rendered = pieces.map((piece) => (piece.kind === 'text' ? piece.text : piece.kind)).join('|');
    expect(rendered).not.toContain('and then');
  });
});

describe('summarizeNotices', () => {
  it('adds the counts of every stage and keeps values out', () => {
    const trace: PipelineRunTrace = {
      ...traceWith(MASKED, SPANS),
      stages: [
        {
          stageId: 'a',
          stageRegistryId: 'a',
          decision: 'continue',
          durationMs: 1,
          modelCallIds: [],
          securityNotices: [
            { kind: 'mask', maskedSpans: 2, analysis: 'ok', types: { password: 2 } },
            { kind: 'low_entropy', values: 4 },
          ],
        },
        {
          stageId: 'b',
          stageRegistryId: 'b',
          decision: 'continue',
          durationMs: 1,
          modelCallIds: [],
          securityNotices: [
            { kind: 'mask', maskedSpans: 3, analysis: 'degraded', types: {} },
            { kind: 'dropped', chunk: 'context' },
          ],
        },
      ],
    };
    expect(summarizeNotices(trace)).toEqual({ maskedSpans: 5, lowEntropyValues: 4, dropped: 1, degraded: true });
    expect(summarizeNotices(null)).toEqual({ maskedSpans: 0, lowEntropyValues: 0, dropped: 0, degraded: false });
  });
});

describe('confirmRequest', () => {
  const prompt = readConfirmPrompt('conv-1', traceWith(MASKED, SPANS)) as ConfirmPrompt;

  it('builds an edit_spans request with the marked spans only when one is marked', () => {
    expect(confirmRequest('conv-1', prompt, 'edit_spans', [])).toBeUndefined();
    expect(confirmRequest('conv-1', prompt, 'edit_spans', [{ start: 9, end: 12 }])).toEqual({
      conversationId: 'conv-1',
      runId: 'conv-1',
      stageId: 'builtin:security',
      reason: 'financial_transfer',
      choice: 'edit_spans',
      spans: [{ start: 9, end: 12 }],
    });
  });

  it('builds send and cancel requests without any spans key', () => {
    const send = confirmRequest('conv-1', prompt, 'send_masked', [{ start: 9, end: 12 }]);
    const cancel = confirmRequest('conv-1', prompt, 'cancel', []);
    expect(send).toEqual({
      conversationId: 'conv-1',
      runId: 'conv-1',
      stageId: 'builtin:security',
      reason: 'financial_transfer',
      choice: 'send_masked',
    });
    expect(cancel).toEqual({
      conversationId: 'conv-1',
      runId: 'conv-1',
      stageId: 'builtin:security',
      reason: 'financial_transfer',
      choice: 'cancel',
    });
    expect(Object.keys(cancel ?? {})).not.toContain('spans');
  });
});

describe('error and label keys', () => {
  it('maps each Main error to its notice and anything else to the unavailable notice', () => {
    expect(confirmErrorKey('NO_PENDING_CONFIRMATION')).toBe('conversation.securityConfirm.errors.noPending');
    expect(confirmErrorKey('DENIED')).toBe('conversation.securityConfirm.errors.denied');
    expect(confirmErrorKey('SOMETHING_NEW')).toBe('conversation.securityConfirm.errors.unavailable');
    expect(confirmErrorKey('constructor')).toBe('conversation.securityConfirm.errors.unavailable');
  });

  it('has a label key for every placeholder type', () => {
    for (const type of SESSION_PLACEHOLDER_TYPES) {
      expect(TYPE_LABEL_KEYS[type]).toBe(`conversation.securityConfirm.type.${type}`);
    }
  });
});
