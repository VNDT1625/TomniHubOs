/**
 * @license
 * Copyright 2025 Tomny (github.com/VNDT1625/OmniAgent)
 * SPDX-License-Identifier: Apache-2.0
 */

import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { PipelineRunTrace } from '@/common/types/pipeline';
import {
  SecurityConfirmDialog,
  type SecurityConfirmDialogProps,
} from '@/renderer/pages/conversation/securityConfirm/SecurityConfirmDialog';
import {
  readConfirmPrompt,
  type ConfirmPrompt,
  type MaskedRange,
} from '@/renderer/pages/conversation/securityConfirm/securityConfirmModel';

vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, options?: Record<string, unknown>) => (options ? `${key}:${JSON.stringify(options)}` : key),
  }),
}));

vi.mock('@arco-design/web-react', () => ({
  Button: (props: { children?: React.ReactNode; disabled?: boolean; onClick?: () => void; 'aria-label'?: string }) => (
    <button type='button' disabled={props.disabled} onClick={props.onClick} aria-label={props['aria-label']}>
      {props.children}
    </button>
  ),
  Modal: (props: { visible?: boolean; title?: string; onCancel?: () => void; children?: React.ReactNode }) =>
    props.visible ? (
      <div role='dialog' aria-label={props.title}>
        {props.children}
        <button type='button' data-testid='modal-cancel' onClick={props.onCancel}>
          modal-cancel
        </button>
      </div>
    ) : null,
}));

/** Masks the spans of `original` the way the placeholder store does. Synthetic values only. */
const maskWith = (original: string, spans: { start: number; end: number; type: string }[]): string => {
  let output = '';
  let cursor = 0;
  spans.forEach((span, index) => {
    output += original.slice(cursor, span.start);
    output += `{{secret:${index + 1}:${span.type}}}`;
    cursor = span.end;
  });
  return output + original.slice(cursor);
};

/** The raw value is in the trace's `finalQuery` only, as the held query. The dialog must never draw it. */
const RAW = 'FAKE-RAW-VALUE-7731';
const ORIGINAL = `pass ${RAW} and note`;
const SPAN = { start: ORIGINAL.indexOf(RAW), end: ORIGINAL.indexOf(RAW) + RAW.length, type: 'password' };
const MASKED = maskWith(ORIGINAL, [SPAN]);

const traceFor = (reason: string, choices: string[] = ['send_masked', 'edit_spans', 'cancel']): PipelineRunTrace => ({
  runId: 'conv-1',
  at: 1,
  status: 'blocked',
  blockedReasonCode: 'SECURITY_CONFIRMATION_REQUIRED',
  finalQuery: ORIGINAL,
  totalDurationMs: 1,
  modelCalls: [],
  stages: [
    {
      stageId: 'builtin:security',
      stageRegistryId: 'builtin:security',
      decision: 'block',
      durationMs: 1,
      modelCallIds: [],
      securityOutcome: {
        kind: 'ask',
        reason,
        maskedText: MASKED,
        spans: [{ ...SPAN, ref: '{{secret:1:password}}' }],
        choices,
      },
    },
  ],
});

const promptFor = (reason = 'financial_transfer', choices?: string[]): ConfirmPrompt =>
  readConfirmPrompt('conv-1', traceFor(reason, choices)) as ConfirmPrompt;

const renderDialog = (overrides: Partial<SecurityConfirmDialogProps> = {}, prompt = promptFor()) => {
  const props: SecurityConfirmDialogProps = {
    prompt,
    pending: [],
    busy: false,
    failed: false,
    onChoose: vi.fn(),
    onSelect: vi.fn(() => true),
    onRemovePending: vi.fn(),
    onDismiss: vi.fn(),
    ...overrides,
  };
  const view = render(<SecurityConfirmDialog {...props} />);
  return { ...view, props };
};

/** Selects the characters [start, end) of a text node inside the preview, as a person would with the mouse. */
const selectInPreview = (start: number, end: number) => {
  const preview = screen.getByTestId('security-confirm-preview');
  const piece = preview.querySelector('[data-mstart="0"]');
  const node = piece?.firstChild;
  if (!node) throw new Error('no text node');
  const range = document.createRange();
  range.setStart(node, start);
  range.setEnd(node, end);
  const selection = window.getSelection();
  selection?.removeAllRanges();
  selection?.addRange(range);
  fireEvent.mouseUp(preview);
};

describe('SecurityConfirmDialog', () => {
  it.each([
    ['financial_transfer', 'conversation.securityConfirm.reason.financial_transfer'],
    ['secret_egress_third_party', 'conversation.securityConfirm.reason.secret_egress_third_party'],
    ['destructive_action', 'conversation.securityConfirm.reason.destructive_action'],
    ['injection_paraphrase', 'conversation.securityConfirm.reason.injection_paraphrase'],
  ])('shows the notice for the %s reason', (reason, key) => {
    renderDialog({}, promptFor(reason));
    expect(screen.getByTestId('security-confirm-reason')).toHaveTextContent(key);
  });

  it('never draws a raw value: only the masked preview and a labelled chip', () => {
    const { container } = renderDialog();
    expect(container.textContent).not.toContain(RAW);
    expect(screen.getByTestId('security-confirm-chip').textContent).toContain('secret_1');
    expect(screen.getByTestId('security-confirm-chip').textContent).toContain(
      'conversation.securityConfirm.type.password'
    );
  });

  it('sends each wire choice through onChoose with its id', () => {
    const { props } = renderDialog();
    fireEvent.click(screen.getByRole('button', { name: 'conversation.securityConfirm.choice.sendMasked' }));
    fireEvent.click(screen.getByRole('button', { name: 'conversation.securityConfirm.choice.cancel' }));
    expect(props.onChoose).toHaveBeenNthCalledWith(1, 'send_masked');
    expect(props.onChoose).toHaveBeenNthCalledWith(2, 'cancel');
  });

  it('keeps send-with-edit disabled until a span is marked', () => {
    const { props, rerender } = renderDialog();
    const edit = screen.getByRole('button', { name: 'conversation.securityConfirm.choice.editSpans' });
    expect(edit).toBeDisabled();
    rerender(<SecurityConfirmDialog {...props} pending={[{ start: 0, end: 4 }]} />);
    const enabled = screen.getByRole('button', { name: 'conversation.securityConfirm.choice.editSpans' });
    expect(enabled).not.toBeDisabled();
    fireEvent.click(enabled);
    expect(props.onChoose).toHaveBeenCalledWith('edit_spans');
  });

  it('offers no edit when the preview is not aligned', () => {
    const prompt = { ...promptFor(), canEdit: false };
    renderDialog({}, prompt);
    expect(screen.queryByRole('button', { name: 'conversation.securityConfirm.choice.editSpans' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'conversation.securityConfirm.markSelection' })).toBeNull();
  });

  it('marks a selected range of plain text as a new span', () => {
    const { props } = renderDialog();
    selectInPreview(0, 4);
    const mark = screen.getByRole('button', { name: 'conversation.securityConfirm.markSelection' });
    expect(mark).not.toBeDisabled();
    fireEvent.click(mark);
    const range: MaskedRange = { start: 0, end: 4 };
    expect(props.onSelect).toHaveBeenCalledWith(range);
  });

  it('removes a marked span by its position', () => {
    const { props } = renderDialog({ pending: [{ start: 0, end: 4 }] });
    fireEvent.click(screen.getByRole('button', { name: 'conversation.securityConfirm.removePending:{"index":1}' }));
    expect(props.onRemovePending).toHaveBeenCalledWith(0);
  });

  it('shows an inline error and, once the hold is gone, only a close button', () => {
    const { props, rerender } = renderDialog({ errorKey: 'conversation.securityConfirm.errors.noPending' });
    expect(screen.getByRole('alert')).toHaveTextContent('conversation.securityConfirm.errors.noPending');
    rerender(<SecurityConfirmDialog {...props} errorKey='conversation.securityConfirm.errors.noPending' failed />);
    expect(screen.queryByRole('button', { name: 'conversation.securityConfirm.choice.sendMasked' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'conversation.securityConfirm.close' }));
    expect(props.onDismiss).toHaveBeenCalledTimes(1);
  });

  it('treats closing the dialog as a dismiss, but ignores it while a choice is in flight', () => {
    const { props, rerender } = renderDialog();
    fireEvent.click(screen.getByTestId('modal-cancel'));
    expect(props.onDismiss).toHaveBeenCalledTimes(1);
    rerender(<SecurityConfirmDialog {...props} busy />);
    expect(screen.getByRole('button', { name: 'conversation.securityConfirm.choice.sendMasked' })).toBeDisabled();
    fireEvent.click(screen.getByTestId('modal-cancel'));
    expect(props.onDismiss).toHaveBeenCalledTimes(1);
  });
});
