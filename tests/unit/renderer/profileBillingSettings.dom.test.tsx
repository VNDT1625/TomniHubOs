/**
 * @license
 * Copyright 2026 Tomny
 * SPDX-License-Identifier: Apache-2.0
 */

import '@arco-design/web-react/es/_util/react-19-adapter';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import React from 'react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const auth = vi.hoisted(() => ({
  user: { username: 'ada', email: 'ada@example.com' } as { username: string; email?: string } | null,
  logout: vi.fn(),
}));

const config = vi.hoisted(() => {
  const store = new Map<string, unknown>();
  return {
    store,
    whenReady: vi.fn(async () => undefined),
    refresh: vi.fn(async (key: string) => store.get(key)),
    set: vi.fn(async (key: string, value: unknown) => {
      store.set(key, value);
    }),
    get: vi.fn((key: string) => store.get(key)),
    setLocal: vi.fn(),
  };
});

const bridge = vi.hoisted(() => ({
  database: { getUserConversations: { invoke: vi.fn() } },
  conversation: { remove: { invoke: vi.fn() } },
}));

vi.mock('@/renderer/hooks/context/AuthContext', () => ({ useAuth: () => auth }));
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
vi.mock('@/common/config/configService', () => ({ configService: config }));
vi.mock('@/common', () => ({ ipcBridge: bridge }));
vi.mock('@/renderer/pages/settings/components/SettingsPageWrapper', () => ({
  default: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
}));

import BillingSettings from '@/renderer/pages/settings/BillingSettings';
import ProfileSettings, {
  buildProfileExport,
  clearConversationHistory,
  PROFILE_OFFLINE_FIRST_KEY,
  PROFILE_TRAINING_OPT_OUT_KEY,
  profileExportFilename,
  redactSecretKeys,
  resolveProfileDataPreferences,
  selectClearableConversationIds,
} from '@/renderer/pages/settings/ProfileSettings';

const conversation = (id: string, extra: Record<string, unknown> = {}) => ({
  id,
  name: `Chat ${id}`,
  created_at: 1,
  modified_at: 2,
  type: 'acp',
  extra,
});

beforeEach(() => {
  vi.clearAllMocks();
  config.store.clear();
  config.whenReady.mockResolvedValue(undefined);
  config.refresh.mockImplementation(async (key: string) => config.store.get(key));
  config.set.mockImplementation(async (key: string, value: unknown) => {
    config.store.set(key, value);
  });
  config.get.mockImplementation((key: string) => config.store.get(key));
  bridge.database.getUserConversations.invoke.mockResolvedValue({
    items: [conversation('c1'), conversation('team1', { team_id: 't1' }), conversation('health1', { is_health_check: true })],
  });
  bridge.conversation.remove.invoke.mockResolvedValue(true);
  URL.createObjectURL = vi.fn(() => 'blob:profile-export');
  URL.revokeObjectURL = vi.fn();
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => undefined);
});

afterEach(() => {
  cleanup();
  auth.user = { username: 'ada', email: 'ada@example.com' };
  auth.logout.mockClear();
  vi.restoreAllMocks();
});

describe('profile settings', () => {
  it('shows the real account, signs out, and loads privacy-safe preference defaults', async () => {
    const { container } = render(<ProfileSettings />);
    expect(screen.getByTestId('profile-username').textContent).toBe('ada');
    expect(screen.getByText('ada@example.com')).toBeTruthy();
    expect(screen.getByTestId('settings-not-active')).toBeTruthy();
    fireEvent.click(screen.getByText('settings.profileSettings.logout'));
    expect(auth.logout).toHaveBeenCalledTimes(1);
    const switches = container.querySelectorAll('button[role="switch"]');
    await waitFor(() => expect(switches[0]).not.toBeDisabled());
    expect(switches[0].getAttribute('aria-checked')).toBe('true');
    expect(switches[1].getAttribute('aria-checked')).toBe('true');
    expect(screen.getByText('settings.profileSettings.exportDataBtn').closest('button')?.disabled).toBe(false);
    expect(screen.getByText('settings.profileSettings.clearHistoryBtn').closest('button')?.disabled).toBe(false);
    // Cloud sync still has no backend, so it stays off instead of pretending to work.
    expect(screen.getByText('settings.profileSettings.configSync').closest('button')?.disabled).toBe(true);
  });

  it('persists a preference change and verifies it by readback', async () => {
    const { container } = render(<ProfileSettings />);
    const switches = container.querySelectorAll('button[role="switch"]');
    await waitFor(() => expect(switches[1]).not.toBeDisabled());
    fireEvent.click(switches[1]);
    await waitFor(() => expect(switches[1].getAttribute('aria-checked')).toBe('false'));
    expect(config.set).toHaveBeenCalledWith(PROFILE_TRAINING_OPT_OUT_KEY, false);
    expect(config.store.get(PROFILE_TRAINING_OPT_OUT_KEY)).toBe(false);
    expect(config.set).not.toHaveBeenCalledWith(PROFILE_OFFLINE_FIRST_KEY, expect.anything());
  });

  it('keeps the acknowledged preference and reports a failed write', async () => {
    config.set.mockRejectedValueOnce(new Error('fixture'));
    const { container } = render(<ProfileSettings />);
    const switches = container.querySelectorAll('button[role="switch"]');
    await waitFor(() => expect(switches[0]).not.toBeDisabled());
    fireEvent.click(switches[0]);
    await screen.findByRole('alert');
    expect(switches[0].getAttribute('aria-checked')).toBe('true');
    expect(config.store.get(PROFILE_OFFLINE_FIRST_KEY)).toBeUndefined();
  });

  it('exports a redacted JSON backup of account, preferences and conversation metadata', async () => {
    config.store.set('language', 'vi-VN');
    render(<ProfileSettings />);
    const exportButton = screen.getByText('settings.profileSettings.exportDataBtn').closest('button');
    await waitFor(() => expect(exportButton?.disabled).toBe(false));
    fireEvent.click(exportButton as HTMLButtonElement);
    await waitFor(() => expect(URL.createObjectURL).toHaveBeenCalledTimes(1));
    const blob = vi.mocked(URL.createObjectURL).mock.calls[0][0] as Blob;
    const payload = JSON.parse(await blob.text());
    expect(payload.format).toBe('tomny-profile-export');
    expect(payload.account).toEqual({ username: 'ada', email: 'ada@example.com' });
    expect(payload.preferences).toEqual({ offlineFirst: true, trainingOptOut: true });
    expect(payload.settings).toEqual({ language: 'vi-VN' });
    expect(payload.conversations.map((item: { id: string }) => item.id)).toEqual(['c1', 'team1', 'health1']);
        expect(HTMLAnchorElement.prototype.click).toHaveBeenCalledTimes(1);
    expect(await screen.findByText('settings.profileSettings.exportedNotice')).toBeTruthy();
  });

  it('clears only user history after confirmation, leaving team and health-check rows', async () => {
    render(<ProfileSettings />);
    const clearButton = screen.getByText('settings.profileSettings.clearHistoryBtn').closest('button');
    await waitFor(() => expect(clearButton?.disabled).toBe(false));
        fireEvent.click(clearButton as HTMLButtonElement);
    await waitFor(() => expect(document.querySelector('.arco-modal')).toBeTruthy());
    const okButton = document.querySelector('.arco-modal-footer .arco-btn-primary') as HTMLButtonElement;
    expect(okButton).toBeTruthy();
    fireEvent.click(okButton);
    await waitFor(() => expect(bridge.conversation.remove.invoke).toHaveBeenCalledTimes(1));
        expect(bridge.conversation.remove.invoke).toHaveBeenCalledWith({ id: 'c1' });
    expect(await screen.findByText('settings.profileSettings.historyClearedNotice')).toBeTruthy();
  });

  it('invents nothing when nobody is signed in', async () => {
    auth.user = null;
    const { container } = render(<ProfileSettings />);
    expect(screen.getByTestId('profile-username').textContent).toBe('settings.profileSettings.noAccount');
    expect(screen.queryByText('settings.profileSettings.logout')).toBeNull();
    expect(screen.queryByText(/@/u)).toBeNull();
    const switches = container.querySelectorAll('button[role="switch"]');
    await waitFor(() => expect(switches[0]).not.toBeDisabled());
  });
});

describe('profile data helpers', () => {
  it('resolves defaults for absent or malformed saved preferences', () => {
    expect(resolveProfileDataPreferences({})).toEqual({ offlineFirst: true, trainingOptOut: true });
    expect(resolveProfileDataPreferences({ offlineFirst: 'yes', trainingOptOut: 1 })).toEqual({
      offlineFirst: true,
      trainingOptOut: true,
    });
    expect(resolveProfileDataPreferences({ offlineFirst: false, trainingOptOut: false })).toEqual({
      offlineFirst: false,
      trainingOptOut: false,
    });
  });

  it('redacts secret-bearing keys at any depth without touching other values', () => {
    expect(
      redactSecretKeys({
        language: 'vi-VN',
        apiKey: 'sk-fixture',
        nested: { access_token: 'fixture', theme: 'dark', list: [{ password: 'x', keep: 1 }] },
      })
    ).toEqual({ language: 'vi-VN', nested: { theme: 'dark', list: [{ keep: 1 }] } });
  });

  it('builds a versioned export payload and a filesystem-safe filename', () => {
    const payload = buildProfileExport({
      exportedAt: '2026-12-07T00:00:00.000Z',
      account: null,
      preferences: { offlineFirst: false, trainingOptOut: true },
      settings: { theme: 'dark', refreshToken: 'fixture' },
    });
    expect(payload).toEqual({
      format: 'tomny-profile-export',
      version: 1,
      exportedAt: '2026-12-07T00:00:00.000Z',
      account: null,
      preferences: { offlineFirst: false, trainingOptOut: true },
      settings: { theme: 'dark' },
      conversations: [],
    });
    expect(profileExportFilename(new Date('2026-12-07T01:02:03.456Z'))).toBe(
      'tomny-profile-export-2026-12-07T01-02-03-456Z.json'
    );
  });

  it('selects only user conversations for clearing and counts partial failures', async () => {
    const items = [conversation('a'), conversation('b', { teamId: 't' }), conversation('c'), conversation('d', { is_health_check: true })];
    expect(selectClearableConversationIds(items as never)).toEqual(['a', 'c']);
    const removed: string[] = [];
    const result = await clearConversationHistory({
      list: async () => items as never,
      remove: async (id) => {
        removed.push(id);
        if (id === 'c') throw new Error('fixture');
        return true;
      },
    });
    expect(removed).toEqual(['a', 'c']);
    expect(result).toEqual({ cleared: 1, failed: 1 });
  });
});

describe('billing settings', () => {
  it('shows no made-up plan, usage or cost and disables the spending cap', () => {
    const { container } = render(
      <MemoryRouter>
        <BillingSettings />
      </MemoryRouter>
    );
    expect(screen.getByTestId('settings-not-active')).toBeTruthy();
    expect(container.textContent).not.toMatch(/\$\d|\d{1,3},\d{3}/u);
    expect(screen.getAllByText('—')).toHaveLength(3);
    expect(container.querySelector('input')?.disabled).toBe(true);
  });
});
