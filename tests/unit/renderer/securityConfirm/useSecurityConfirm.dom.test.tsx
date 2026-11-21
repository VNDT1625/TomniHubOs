/**
 * @license
 * Copyright 2025 Tomny (github.com/VNDT1625/OmniAgent)
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useRef } from 'react';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PipelineRunTrace } from '@/common/types/pipeline';
import {
  securityConfirmErrorKind,
  useSecurityConfirm,
  type SecurityConfirmNoticeKey,
} from '@/renderer/pages/conversation/securityConfirm/useSecurityConfirm';

const mocks = vi.hoisted(() => ({ getLastRun: vi.fn() }));

vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, options?: Record<string, unknown>) => (options ? `${key}:${JSON.stringify(options)}` : key),
  }),
}));

vi.mock('@/common', () => ({
  ipcBridge: { conversation: { getPipelineLastRun: { invoke: mocks.getLastRun } } },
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

// Synthetic values only. The raw value is never part of the trace the dialog reads.
const RAW = 'FAKE-RAW-VALUE-4242';
const ORIGINAL = `card ${RAW} then note`;
const START = ORIGINAL.indexOf(RAW);
const MASKED = `card {{secret:1:password}} then note`;

const trace = (): PipelineRunTrace => ({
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
        reason: 'destructive_action',
        maskedText: MASKED,
        spans: [{ type: 'password', start: START, end: START + RAW.length, ref: '{{secret:1:password}}' }],
        choices: ['send_masked', 'edit_spans', 'cancel'],
      },
    },
  ],
});

type Confirm = ReturnType<typeof vi.fn>;

const installBridge = (confirm: Confirm) => {
  (window as unknown as { electronAPI: unknown }).electronAPI = { securityConfirm: { confirm } };
};

/** Lets the pending promises of the hook settle inside act. */
const flush = () =>
  act(async () => {
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();
  });

type Handle = { handleSendError: (error: unknown, held: string) => boolean };

const Harness = (props: {
  conversationId?: string;
  onNotice: (key: SecurityConfirmNoticeKey) => void;
  onResumed: (held: string) => void;
  handle: { current?: Handle };
}) => {
  const hook = useSecurityConfirm({
    conversationId: props.conversationId ?? 'conv-1',
    onNotice: props.onNotice,
    onResumed: props.onResumed,
  });
  const ref = useRef(hook);
  ref.current = hook;
  props.handle.current = { handleSendError: (error, held) => ref.current.handleSendError(error, held) };
  return <>{hook.dialog}</>;
};

const blocked = new Error('CHAT_PIPELINE_BLOCKED_SECURITY_CONFIRMATION_REQUIRED');

const openDialog = async (handle: { current?: Handle }, held = 'typed text') => {
  let handled = false;
  await act(async () => {
    handled = handle.current?.handleSendError(blocked, held) ?? false;
  });
  expect(handled).toBe(true);
  await screen.findByTestId('security-confirm-preview');
};

const payload = (choice: string, extra: Record<string, unknown> = {}) => ({
  conversationId: 'conv-1',
  runId: 'conv-1',
  stageId: 'builtin:security',
  reason: 'destructive_action',
  choice,
  ...extra,
});

describe('securityConfirmErrorKind', () => {
  it('reads the two hold errors and nothing else', () => {
    expect(securityConfirmErrorKind(blocked)).toBe('required');
    expect(securityConfirmErrorKind(new Error('CHAT_SECURITY_CONFIRMATION_PENDING'))).toBe('pending');
    expect(securityConfirmErrorKind(new Error('CHAT_PIPELINE_BLOCKED_PROMPT_INJECTION_BLOCKED'))).toBeUndefined();
    expect(securityConfirmErrorKind(new Error('network down'))).toBeUndefined();
  });
});

describe('useSecurityConfirm', () => {
  let confirm: Confirm;
  let onNotice: Confirm;
  let onResumed: Confirm;
  let handle: { current?: Handle };

  beforeEach(() => {
    mocks.getLastRun.mockReset();
    mocks.getLastRun.mockResolvedValue(trace());
    confirm = vi.fn(async () => ({ ok: true, status: 'resumed' }));
    installBridge(confirm);
    onNotice = vi.fn();
    onResumed = vi.fn();
    handle = { current: undefined };
  });

  afterEach(() => {
    vi.useRealTimers();
    delete (window as unknown as { electronAPI?: unknown }).electronAPI;
  });

  const mount = (conversationId = 'conv-1') =>
    render(
      <Harness
        conversationId={conversationId}
        onNotice={onNotice as (key: SecurityConfirmNoticeKey) => void}
        onResumed={onResumed as (held: string) => void}
        handle={handle}
      />
    );

  it('leaves unrelated send errors to the send box', () => {
    mount();
    expect(handle.current?.handleSendError(new Error('network down'), 'x')).toBe(false);
    expect(mocks.getLastRun).not.toHaveBeenCalled();
  });

  it('opens on a held send and reads the trace of its conversation', async () => {
    mount();
    await openDialog(handle);
    expect(mocks.getLastRun).toHaveBeenCalledWith({ conversation_id: 'conv-1' });
    expect(screen.getByTestId('security-confirm-reason')).toHaveTextContent(
      'conversation.securityConfirm.reason.destructive_action'
    );
  });

  it('sends the masked text with the exact payload and clears nothing it does not own', async () => {
    mount();
    await openDialog(handle, 'typed text');
    fireEvent.click(screen.getByRole('button', { name: 'conversation.securityConfirm.choice.sendMasked' }));
    await waitFor(() => expect(onResumed).toHaveBeenCalledWith('typed text'));
    expect(confirm).toHaveBeenCalledTimes(1);
    expect(confirm).toHaveBeenCalledWith(payload('send_masked'));
    expect(screen.queryByTestId('security-confirm-preview')).toBeNull();
  });

  it('sends edit_spans with the offsets of a selection in the original text', async () => {
    mount();
    await openDialog(handle);
    const piece = screen.getByTestId('security-confirm-preview').querySelector('[data-mstart="0"]');
    const node = piece?.firstChild as Text;
    const range = document.createRange();
    range.setStart(node, 0);
    range.setEnd(node, 4);
    window.getSelection()?.removeAllRanges();
    window.getSelection()?.addRange(range);
    fireEvent.mouseUp(screen.getByTestId('security-confirm-preview'));
    fireEvent.click(screen.getByRole('button', { name: 'conversation.securityConfirm.markSelection' }));
    fireEvent.click(screen.getByRole('button', { name: 'conversation.securityConfirm.choice.editSpans' }));
    await waitFor(() => expect(confirm).toHaveBeenCalledTimes(1));
    expect(confirm).toHaveBeenCalledWith(payload('edit_spans', { spans: [{ start: 0, end: 4 }] }));
  });

  it('dismissing the dialog sends cancel and keeps the draft (no resume)', async () => {
    mount();
    await openDialog(handle);
    fireEvent.click(screen.getByTestId('modal-cancel'));
    await flush();
    expect(confirm).toHaveBeenCalledWith(payload('cancel'));
    expect(onResumed).not.toHaveBeenCalled();
    expect(screen.queryByTestId('security-confirm-preview')).toBeNull();
  });

  it('ignores a second choice while the first is in flight', async () => {
    const releases: ((value: unknown) => void)[] = [];
    confirm.mockImplementation(() => new Promise((resolve) => releases.push(resolve)));
    mount();
    await openDialog(handle);
    const send = screen.getByRole('button', { name: 'conversation.securityConfirm.choice.sendMasked' });
    fireEvent.click(send);
    fireEvent.click(send);
    expect(confirm).toHaveBeenCalledTimes(1);
    await act(async () => releases[0]?.({ ok: true, status: 'resumed' }));
    await waitFor(() => expect(onResumed).toHaveBeenCalledTimes(1));
  });

  it('shows the reason for a terminal error and lets the person close, without a second call', async () => {
    confirm.mockResolvedValueOnce({ ok: false, error: 'NO_PENDING_CONFIRMATION' });
    mount();
    await openDialog(handle);
    fireEvent.click(screen.getByRole('button', { name: 'conversation.securityConfirm.choice.sendMasked' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('conversation.securityConfirm.errors.noPending');
    fireEvent.click(screen.getByRole('button', { name: 'conversation.securityConfirm.close' }));
    await flush();
    expect(confirm).toHaveBeenCalledTimes(1);
    expect(onResumed).not.toHaveBeenCalled();
  });

  it('keeps the dialog open after a denial so the person can retry', async () => {
    confirm.mockResolvedValueOnce({ ok: false, error: 'DENIED' });
    mount();
    await openDialog(handle);
    fireEvent.click(screen.getByRole('button', { name: 'conversation.securityConfirm.choice.sendMasked' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('conversation.securityConfirm.errors.denied');
    fireEvent.click(screen.getByRole('button', { name: 'conversation.securityConfirm.choice.sendMasked' }));
    await waitFor(() => expect(onResumed).toHaveBeenCalledWith('typed text'));
    expect(confirm).toHaveBeenCalledTimes(2);
  });

  it('treats a missing bridge as a denial', async () => {
    delete (window as unknown as { electronAPI?: unknown }).electronAPI;
    mount();
    await openDialog(handle);
    fireEvent.click(screen.getByRole('button', { name: 'conversation.securityConfirm.choice.sendMasked' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('conversation.securityConfirm.errors.denied');
  });

  it('cancels the hold itself after five minutes with no answer, and says so', async () => {
    vi.useFakeTimers();
    mount();
    await act(async () => {
      handle.current?.handleSendError(blocked, 'typed text');
    });
    await flush();
    expect(screen.getByTestId('security-confirm-preview')).toBeInTheDocument();
    await act(async () => {
      vi.advanceTimersByTime(5 * 60_000);
    });
    expect(onNotice).toHaveBeenCalledWith('conversation.securityConfirm.expired');
    expect(screen.queryByTestId('security-confirm-preview')).toBeNull();
    expect(confirm).not.toHaveBeenCalled();
  });

  it('notes an unavailable preview without opening anything', async () => {
    mocks.getLastRun.mockResolvedValueOnce(null);
    mount();
    await act(async () => {
      handle.current?.handleSendError(blocked, 'x');
    });
    await flush();
    expect(onNotice).toHaveBeenCalledWith('conversation.securityConfirm.errors.unavailable');
    expect(screen.queryByTestId('security-confirm-preview')).toBeNull();
  });

  it('reports an earlier held send that has no preview as pending', async () => {
    mocks.getLastRun.mockResolvedValueOnce(null);
    mount();
    await act(async () => {
      handle.current?.handleSendError(new Error('CHAT_SECURITY_CONFIRMATION_PENDING'), 'new text');
    });
    await flush();
    expect(onNotice).toHaveBeenCalledWith('conversation.securityConfirm.errors.pendingOther');
  });
});
