/**
 * @license
 * Copyright 2025 Tomny (github.com/VNDT1625/OmniAgent)
 * SPDX-License-Identifier: Apache-2.0
 */

import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { PipelineRunTrace, SecurityNoticeTrace } from '@/common/types/pipeline';
import { SecurityNoticeChip } from '@/renderer/pages/conversation/securityConfirm/SecurityNoticeChip';

const mocks = vi.hoisted(() => ({ getLastRun: vi.fn() }));

vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, options?: Record<string, unknown>) => (options ? `${key}:${JSON.stringify(options)}` : key),
  }),
}));

vi.mock('@/common', () => ({
  ipcBridge: { conversation: { getPipelineLastRun: { invoke: mocks.getLastRun } } },
}));

vi.mock('@/renderer/pages/guid/HubHome/memory/sessionPlaceholders/SessionPlaceholderTable', () => ({
  SessionPlaceholderTable: (props: { conversationId: string | null }) => (
    <div data-testid='placeholder-table'>{props.conversationId}</div>
  ),
}));

vi.mock('@arco-design/web-react', () => ({
  Button: (props: { children?: React.ReactNode; onClick?: () => void; className?: string }) => (
    <button type='button' className={props.className} onClick={props.onClick}>
      {props.children}
    </button>
  ),
  Modal: (props: { visible?: boolean; title?: string; children?: React.ReactNode }) =>
    props.visible ? (
      <div role='dialog' aria-label={props.title}>
        {props.children}
      </div>
    ) : null,
}));

const traceWith = (notices: SecurityNoticeTrace[]): PipelineRunTrace => ({
  runId: 'conv-1',
  at: 1,
  status: 'completed',
  finalQuery: 'masked query',
  totalDurationMs: 1,
  modelCalls: [],
  stages: [
    {
      stageId: 'builtin:security',
      stageRegistryId: 'builtin:security',
      decision: 'continue',
      durationMs: 1,
      modelCallIds: [],
      securityNotices: notices,
    },
  ],
});

beforeEach(() => {
  mocks.getLastRun.mockReset();
});

describe('SecurityNoticeChip', () => {
  it('renders nothing when the last run had no notices', async () => {
    mocks.getLastRun.mockResolvedValue(traceWith([]));
    const { container } = render(<SecurityNoticeChip conversationId='conv-1' version={0} />);
    await vi.waitFor(() => expect(mocks.getLastRun).toHaveBeenCalled());
    expect(container.querySelector('.security-notice')).toBeNull();
  });

  it('shows the masked count and opens the placeholder table from it', async () => {
    mocks.getLastRun.mockResolvedValue(
      traceWith([{ kind: 'mask', maskedSpans: 2, analysis: 'ok', types: { password: 2 } }])
    );
    render(<SecurityNoticeChip conversationId='conv-1' version={0} />);
    const chip = await screen.findByRole('button', { name: 'conversation.securityNotice.masked:{"count":2}' });
    expect(screen.queryByTestId('placeholder-table')).toBeNull();
    fireEvent.click(chip);
    expect(await screen.findByTestId('placeholder-table')).toHaveTextContent('conv-1');
  });

  it('reads low-entropy and dropped notices as plain notes, without a button', async () => {
    mocks.getLastRun.mockResolvedValue(
      traceWith([
        { kind: 'low_entropy', values: 3 },
        { kind: 'dropped', chunk: 'context' },
      ])
    );
    render(<SecurityNoticeChip conversationId='conv-1' version={0} />);
    expect(await screen.findByText('conversation.securityNotice.lowEntropy:{"count":3}')).toBeInTheDocument();
    expect(screen.getByText('conversation.securityNotice.dropped')).toBeInTheDocument();
    expect(screen.queryByRole('button')).toBeNull();
  });

  it('re-reads the run when the version changes after a send', async () => {
    mocks.getLastRun.mockResolvedValueOnce(traceWith([]));
    const { rerender } = render(<SecurityNoticeChip conversationId='conv-1' version={0} />);
    await vi.waitFor(() => expect(mocks.getLastRun).toHaveBeenCalledTimes(1));
    mocks.getLastRun.mockResolvedValueOnce(traceWith([{ kind: 'mask', maskedSpans: 1, analysis: 'ok', types: {} }]));
    rerender(<SecurityNoticeChip conversationId='conv-1' version={1} />);
    expect(
      await screen.findByRole('button', { name: 'conversation.securityNotice.masked:{"count":1}' })
    ).toBeInTheDocument();
    expect(mocks.getLastRun).toHaveBeenCalledTimes(2);
  });
});
