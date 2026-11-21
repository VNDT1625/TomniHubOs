import React from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { ipcBridge } from '@/common';
import type { IResponseMessage } from '../../../packages/desktop/src/common/adapter/ipcBridge';
import type { NewsArticle } from '../../../packages/desktop/src/renderer/pages/realtime/services/types';
import { ArticleChatThread } from '../../../packages/desktop/src/renderer/pages/realtime/article/ArticleChatThread';

const mockState = vi.hoisted(() => ({
  listener: null as null | ((message: IResponseMessage) => void),
}));
vi.mock('@/common', () => ({
  ipcBridge: {
    conversation: {
      create: { invoke: vi.fn(async () => ({ id: 'realtime-conversation-1' })) },
      sendMessage: { invoke: vi.fn(async () => ({ msg_id: 'accepted-1' })) },
      responseStream: {
        on: vi.fn((listener: (message: IResponseMessage) => void) => {
          mockState.listener = listener;
          return () => {
            mockState.listener = null;
          };
        }),
      },
    },
  },
}));
vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));
const article: NewsArticle = {
  id: 'article-1',
  title: 'Verified publisher headline',
  excerpt: 'One source reporting a public event.',
  body: [],
  category: 'World',
  sources: [{ label: 'Publisher', url: 'https://example.org/one' }],
  isDemo: false,
};
const Location = () => <output data-testid='location'>{useLocation().pathname}</output>;
afterEach(() => {
  cleanup();
  mockState.listener = null;
  vi.clearAllMocks();
});
const setup = () =>
  render(
    <MemoryRouter>
      <ArticleChatThread
        article={article}
        initialQuestion='What happened in the story?'
        onBack={vi.fn()}
        onAskAgent={vi.fn()}
        onOpenSource={vi.fn()}
      />
      <Location />
    </MemoryRouter>
  );
describe('Realtime native inline agent', () => {
  it('creates a governed Hub conversation, sends grounded first prompt, and renders real streaming messages', async () => {
    setup();
    await waitFor(() => expect(ipcBridge.conversation.sendMessage.invoke).toHaveBeenCalledTimes(1));
    expect(ipcBridge.conversation.create.invoke).toHaveBeenCalledWith(
      expect.objectContaining({
        type: 'tomnyagentic',
        model: undefined,
      })
    );
    const payload = vi.mocked(ipcBridge.conversation.sendMessage.invoke).mock.calls[0]![0];
    expect(payload.conversation_id).toBe('realtime-conversation-1');
    expect(payload.model_input).toContain('https://example.org/one');
    expect(payload.model_input).toContain('What happened in the story?');
    act(() => {
      mockState.listener?.({
        conversation_id: 'realtime-conversation-1',
        msg_id: 'accepted-1',
        type: 'content',
        data: 'Source-backed answer',
        created_at: 1,
      });
      mockState.listener?.({
        conversation_id: 'realtime-conversation-1',
        msg_id: 'accepted-1',
        type: 'finish',
        data: {},
        created_at: 2,
      });
    });
    expect(screen.getByText('Source-backed answer')).toBeTruthy();
    const field = screen.getByRole('textbox', { name: 'news.hub.askPlaceholder' });
    fireEvent.change(field, { target: { value: 'What is the latest context?' } });
    fireEvent.keyDown(field, { key: 'Enter', code: 'Enter' });
    await waitFor(() => expect(ipcBridge.conversation.sendMessage.invoke).toHaveBeenCalledTimes(2));
    expect(ipcBridge.conversation.create.invoke).toHaveBeenCalledTimes(1);
    expect(vi.mocked(ipcBridge.conversation.sendMessage.invoke).mock.calls[1]![0].model_input).toBe(
      'What is the latest context?'
    );
  });
  it('routes permission-required requests to the normal conversation UI', async () => {
    setup();
    await waitFor(() => expect(ipcBridge.conversation.sendMessage.invoke).toHaveBeenCalledTimes(1));
    act(() => {
      mockState.listener?.({
        conversation_id: 'realtime-conversation-1',
        msg_id: 'accepted-1',
        type: 'acp_permission',
        data: {},
        created_at: 1,
      });
    });
    expect(screen.getByText('news.hub.custom.agentPermission')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /news.hub.custom.openAgentConversation/ }));
    expect(screen.getByTestId('location').textContent).toBe('/conversation/realtime-conversation-1');
  });
  it('ignores stream events from other conversations', async () => {
    setup();
    await waitFor(() => expect(ipcBridge.conversation.sendMessage.invoke).toHaveBeenCalledTimes(1));
    act(() =>
      mockState.listener?.({
        conversation_id: 'foreign-session',
        msg_id: 'other',
        type: 'content',
        data: 'MUST_NOT_RENDER',
      })
    );
    expect(screen.queryByText('MUST_NOT_RENDER')).toBeNull();
  });
});
