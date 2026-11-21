/**
 * @license
 * Copyright 2025 Tomny (github.com/VNDT1625/OmniAgent)
 * SPDX-License-Identifier: Apache-2.0
 */

import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { SessionPlaceholderView } from '@/common/security/sessionPlaceholderContract';
import { SessionPlaceholderTable } from '@/renderer/pages/guid/HubHome/memory/sessionPlaceholders/SessionPlaceholderTable';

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
  Input: (props: {
    value?: string;
    'aria-label'?: string;
    onChange?: (value: string) => void;
    onPressEnter?: () => void;
  }) => (
    <input
      aria-label={props['aria-label']}
      value={props.value ?? ''}
      onChange={(event) => props.onChange?.(event.target.value)}
      onKeyDown={(event) => {
        if (event.key === 'Enter') props.onPressEnter?.();
      }}
    />
  ),
  Popconfirm: (props: { children?: React.ReactNode; onOk?: () => void | Promise<void> }) => (
    <span>
      {props.children}
      <button type='button' data-testid='popconfirm-ok' onClick={() => void props.onOk?.()}>
        confirm
      </button>
    </span>
  ),
  Tooltip: (props: { children?: React.ReactNode }) => <span>{props.children}</span>,
}));

type ElectronPlaceholders = {
  list: ReturnType<typeof vi.fn>;
  rename: ReturnType<typeof vi.fn>;
  forget: ReturnType<typeof vi.fn>;
};

const item = (overrides: Partial<SessionPlaceholderView> = {}): SessionPlaceholderView => ({
  n: 1,
  type: 'password',
  label: 'secret_1',
  state: 'masked',
  useCount: 0,
  createdAt: 1000,
  ...overrides,
});

let bridge: ElectronPlaceholders;

beforeEach(() => {
  bridge = {
    list: vi.fn(async () => ({
      ok: true,
      data: { items: [item(), item({ n: 2, type: 'bank_account', label: 'secret_2' })] },
    })),
    rename: vi.fn(async (request: { n: number; label: string }) => ({
      ok: true,
      data: item({ n: request.n, label: request.label }),
    })),
    forget: vi.fn(async () => ({ ok: true, data: true })),
  };
  (window as unknown as { electronAPI: unknown }).electronAPI = { sessionPlaceholders: bridge };
});

describe('SessionPlaceholderTable', () => {
  it('lists name, type and state for each placeholder, with no value anywhere', async () => {
    const { container } = render(<SessionPlaceholderTable conversationId='conv-1' />);
    const rows = await screen.findAllByTestId('session-placeholder-row');
    expect(rows).toHaveLength(2);
    expect(rows[0]).toHaveTextContent('secret_1');
    expect(rows[0]).toHaveTextContent('conversation.securityConfirm.type.password');
    expect(rows[1]).toHaveTextContent('conversation.securityConfirm.type.bank_account');
    expect(rows[0]).toHaveTextContent('guid.hubHome.secrets.placeholder.stateMasked');
    expect(bridge.list).toHaveBeenCalledWith({ conversationId: 'conv-1' });
    expect(container.textContent).not.toMatch(/FAKE/);
  });

  it('marks save to vault and reveal as disabled until the key vault exists', async () => {
    render(<SessionPlaceholderTable conversationId='conv-1' />);
    await screen.findAllByTestId('session-placeholder-row');
    const save = screen.getAllByRole('button', { name: 'guid.hubHome.secrets.placeholder.saveToVault' })[0];
    const reveal = screen.getAllByRole('button', { name: 'guid.hubHome.secrets.placeholder.reveal' })[0];
    expect(save).toBeDisabled();
    expect(reveal).toBeDisabled();
  });

  it('renames a placeholder to the trimmed label and reloads the list', async () => {
    render(<SessionPlaceholderTable conversationId='conv-1' />);
    await screen.findAllByTestId('session-placeholder-row');
    fireEvent.click(screen.getAllByRole('button', { name: 'guid.hubHome.secrets.placeholder.rename' })[0]!);
    const input = screen.getByLabelText('guid.hubHome.secrets.placeholder.renameLabel');
    fireEvent.change(input, { target: { value: '  Thẻ chính  ' } });
    fireEvent.click(screen.getByRole('button', { name: 'guid.hubHome.secrets.placeholder.renameSave' }));
    await waitFor(() =>
      expect(bridge.rename).toHaveBeenCalledWith({ conversationId: 'conv-1', n: 1, label: 'Thẻ chính' })
    );
    await waitFor(() => expect(bridge.list).toHaveBeenCalledTimes(2));
  });

  it('refuses a label the bridge would refuse, without a call', async () => {
    render(<SessionPlaceholderTable conversationId='conv-1' />);
    await screen.findAllByTestId('session-placeholder-row');
    fireEvent.click(screen.getAllByRole('button', { name: 'guid.hubHome.secrets.placeholder.rename' })[0]!);
    fireEvent.change(screen.getByLabelText('guid.hubHome.secrets.placeholder.renameLabel'), {
      target: { value: 'a{b' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'guid.hubHome.secrets.placeholder.renameSave' }));
    expect(await screen.findByTestId('session-placeholders-notice')).toHaveTextContent(
      'guid.hubHome.secrets.placeholder.renameInvalid'
    );
    expect(bridge.rename).not.toHaveBeenCalled();
  });

  it('shows the action error when the bridge refuses a rename', async () => {
    bridge.rename.mockResolvedValueOnce({ ok: false, error: 'NOT_FOUND' });
    render(<SessionPlaceholderTable conversationId='conv-1' />);
    await screen.findAllByTestId('session-placeholder-row');
    fireEvent.click(screen.getAllByRole('button', { name: 'guid.hubHome.secrets.placeholder.rename' })[0]!);
    fireEvent.change(screen.getByLabelText('guid.hubHome.secrets.placeholder.renameLabel'), {
      target: { value: 'Card' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'guid.hubHome.secrets.placeholder.renameSave' }));
    expect(await screen.findByTestId('session-placeholders-notice')).toHaveTextContent(
      'guid.hubHome.secrets.placeholder.actionError'
    );
  });

  it('forgets a placeholder after its confirmation', async () => {
    render(<SessionPlaceholderTable conversationId='conv-1' />);
    await screen.findAllByTestId('session-placeholder-row');
    fireEvent.click(screen.getAllByTestId('popconfirm-ok')[0]!);
    await waitFor(() => expect(bridge.forget).toHaveBeenCalledWith({ conversationId: 'conv-1', n: 1 }));
  });

  it('shows a load error without rows', async () => {
    bridge.list.mockResolvedValueOnce({ ok: false, error: 'DENIED' });
    render(<SessionPlaceholderTable conversationId='conv-1' />);
    expect(await screen.findByRole('alert')).toHaveTextContent('guid.hubHome.secrets.placeholder.loadError');
    expect(screen.queryAllByTestId('session-placeholder-row')).toHaveLength(0);
  });

  it('lists nothing and asks nothing without a conversation', async () => {
    render(<SessionPlaceholderTable conversationId={null} />);
    expect(await screen.findByText('guid.hubHome.secrets.placeholder.empty')).toBeInTheDocument();
    expect(bridge.list).not.toHaveBeenCalled();
  });

  it('shows the empty state when the conversation has no placeholders', async () => {
    bridge.list.mockResolvedValueOnce({ ok: true, data: { items: [] } });
    render(<SessionPlaceholderTable conversationId='conv-1' />);
    expect(await screen.findByText('guid.hubHome.secrets.placeholder.empty')).toBeInTheDocument();
  });

  it('shows forgotten placeholders with no actions', async () => {
    bridge.list.mockResolvedValueOnce({ ok: true, data: { items: [item({ state: 'forgotten' })] } });
    render(<SessionPlaceholderTable conversationId='conv-1' />);
    const row = await screen.findByTestId('session-placeholder-row');
    expect(row).toHaveTextContent('guid.hubHome.secrets.placeholder.stateForgotten');
    expect(row.querySelectorAll('button')).toHaveLength(0);
  });
});
