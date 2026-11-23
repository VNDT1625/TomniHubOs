/**
 * @license
 * Copyright 2026 Tomny
 * SPDX-License-Identifier: Apache-2.0
 */

/** Home composer recall window: the bar arms only after dispatch and always returns the draft. */
import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { WorkspaceReferenceAttachment } from '@/common/chat/workspaceReference';
import {
  SENT_MESSAGE_RECALL_WINDOW_MS,
  useSentMessageRecall,
  type SentMessageRecallDraft,
} from '@/renderer/pages/guid/hooks/useSentMessageRecall';

const calls = vi.hoisted(() => ({
  recall: vi.fn(),
  emit: vi.fn(),
  success: vi.fn(),
  info: vi.fn(),
  error: vi.fn(),
}));

vi.mock('@/common', () => ({
  ipcBridge: { conversation: { recallTurn: { invoke: calls.recall } } },
}));
vi.mock('@/renderer/utils/emitter', () => ({ emitter: { emit: calls.emit } }));
vi.mock('@arco-design/web-react', () => ({
  Message: { success: calls.success, info: calls.info, error: calls.error },
}));
vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (_key: string, options?: { defaultValue?: string }) => options?.defaultValue ?? _key,
  }),
}));

const draft: SentMessageRecallDraft = {
  input: 'Review the report',
  files: ['report.pdf'],
  workspaceReferences: [
    {
      id: 'workspace:docs',
      relativePath: 'docs',
      name: 'docs',
      kind: 'folder',
      projectionStatus: 'inline',
    } as WorkspaceReferenceAttachment,
  ],
};

const armInput = {
  conversationId: 'conversation-7',
  messageId: 'message-7',
  agentName: 'Tomny',
  draft,
};

const setup = () => {
  const onRestoreDraft = vi.fn();
  const view = renderHook(() => useSentMessageRecall({ onRestoreDraft }));
  return { view, onRestoreDraft };
};

beforeEach(() => {
  vi.clearAllMocks();
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('useSentMessageRecall', () => {
  it('arms only after a real dispatch and exposes the short countdown', () => {
    const { view } = setup();

    act(() => {
      view.result.current.arm({ ...armInput, draft: { input: '  ', files: [], workspaceReferences: [] } });
    });
    expect(view.result.current.target).toBeUndefined();

    act(() => view.result.current.arm(armInput));
    expect(view.result.current.target).toMatchObject({
      conversationId: 'conversation-7',
      messageId: 'message-7',
    });
    expect(view.result.current.secondsLeft).toBeGreaterThan(0);
    expect(view.result.current.secondsLeft).toBeLessThanOrEqual(Math.ceil(SENT_MESSAGE_RECALL_WINDOW_MS / 1_000));
  });

  it('retracts the local turn, refreshes history, and restores the raw draft', async () => {
    calls.recall.mockResolvedValue({ ok: true, removed_message_ids: ['message-7'] });
    const { view, onRestoreDraft } = setup();
    act(() => view.result.current.arm(armInput));

    await act(async () => {
      await view.result.current.recall();
    });

    expect(calls.recall).toHaveBeenCalledWith({
      conversation_id: 'conversation-7',
      message_id: 'message-7',
    });
    expect(onRestoreDraft).toHaveBeenCalledWith(draft);
    expect(calls.emit).toHaveBeenCalledWith('chat.history.refresh');
    expect(calls.success).toHaveBeenCalled();
    expect(view.result.current.target).toBeUndefined();
  });

  it('still restores the draft when the agent already answered', async () => {
    calls.recall.mockResolvedValue({ ok: false, reason: 'already_answered' });
    const { view, onRestoreDraft } = setup();
    act(() => view.result.current.arm(armInput));

    await act(async () => {
      await view.result.current.recall();
    });

    expect(onRestoreDraft).toHaveBeenCalledWith(draft);
    expect(calls.emit).not.toHaveBeenCalled();
    expect(calls.info).toHaveBeenCalled();
    expect(view.result.current.target).toBeUndefined();
  });

  it('keeps the target retryable when the recall IPC call fails', async () => {
    calls.recall.mockRejectedValue(new Error('bridge offline'));
    const { view, onRestoreDraft } = setup();
    act(() => view.result.current.arm(armInput));

    await act(async () => {
      await view.result.current.recall();
    });

    expect(onRestoreDraft).not.toHaveBeenCalled();
    expect(calls.error).toHaveBeenCalled();
    expect(view.result.current.target?.messageId).toBe('message-7');
  });
});
