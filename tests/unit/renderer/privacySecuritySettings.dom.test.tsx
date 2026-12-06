/**
 * @license
 * Copyright 2026 Tomny
 * SPDX-License-Identifier: Apache-2.0
 */

import '@arco-design/web-react/es/_util/react-19-adapter';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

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
  systemSettings: { forgetRememberedWorkspace: { invoke: vi.fn(async () => undefined) } },
}));

vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, options?: { defaultValue?: string }) => options?.defaultValue ?? key,
  }),
}));
vi.mock('@/common/config/configService', () => ({ configService: config }));
vi.mock('@/common', () => ({ ipcBridge: bridge }));
vi.mock('@/renderer/pages/settings/components/SettingsPageWrapper', () => ({
  default: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
}));

import PrivacySecuritySettings, { applyDomainAdd } from '@/renderer/pages/settings/PrivacySecuritySettings';
import {
  SECURITY_EGRESS_ALLOWED_DOMAINS_KEY,
  SECURITY_EGRESS_STRICT_KEY,
  SECURITY_SECRET_MASKING_KEY,
  SECURITY_YOLO_MODE_KEY,
} from '@/common/security/egressPolicy';

const switches = (container: HTMLElement) => container.querySelectorAll('button[role="switch"]');

beforeEach(() => {
  vi.clearAllMocks();
  config.store.clear();
  config.whenReady.mockResolvedValue(undefined);
  config.refresh.mockImplementation(async (key: string) => config.store.get(key));
  config.set.mockImplementation(async (key: string, value: unknown) => {
    config.store.set(key, value);
  });
  config.get.mockImplementation((key: string) => config.store.get(key));
});

afterEach(() => {
  cleanup();
});

describe('privacy security settings', () => {
  it('loads safe defaults and the default allowlist', async () => {
    const { container } = render(<PrivacySecuritySettings />);
    await waitFor(() => expect(switches(container)[0]).not.toBeDisabled());
    expect(switches(container)).toHaveLength(3);
    expect(switches(container)[0].getAttribute('aria-checked')).toBe('false'); // YOLO off
    expect(switches(container)[1].getAttribute('aria-checked')).toBe('true'); // masking on
    expect(switches(container)[2].getAttribute('aria-checked')).toBe('true'); // strict on
    expect(screen.getByText('api.openai.com')).toBeTruthy();
    expect(screen.getByText('*.supabase.co')).toBeTruthy();
    expect(screen.queryByTestId('settings-not-active')).toBeNull();
  });

  it('requires confirmation before enabling YOLO, then persists with readback', async () => {
    const { container } = render(<PrivacySecuritySettings />);
    await waitFor(() => expect(switches(container)[0]).not.toBeDisabled());
    fireEvent.click(switches(container)[0]);
    await waitFor(() => expect(document.querySelector('.arco-modal')).toBeTruthy());
    expect(config.set).not.toHaveBeenCalledWith(SECURITY_YOLO_MODE_KEY, true);
    const okButton = document.querySelector('.arco-modal-footer .arco-btn-primary') as HTMLButtonElement;
    fireEvent.click(okButton);
    await waitFor(() => expect(switches(container)[0].getAttribute('aria-checked')).toBe('true'));
    expect(config.store.get(SECURITY_YOLO_MODE_KEY)).toBe(true);
    expect(screen.getByText('settings.privacySecuritySettings.yoloWarning')).toBeTruthy();
  });

  it('cancelling the confirmation leaves YOLO off', async () => {
    const { container } = render(<PrivacySecuritySettings />);
    await waitFor(() => expect(switches(container)[0]).not.toBeDisabled());
    fireEvent.click(switches(container)[0]);
    await waitFor(() => expect(document.querySelector('.arco-modal')).toBeTruthy());
    const cancelButton = document.querySelector('.arco-modal-footer .arco-btn:not(.arco-btn-primary)') as HTMLButtonElement;
        fireEvent.click(cancelButton);
    // Arco keeps the dialog node mounted after close; assert it left the open state.
    await waitFor(() =>
      expect(document.querySelector('.arco-modal')?.className ?? '').toContain('zoomModal-exit-done')
    );
    expect(config.store.get(SECURITY_YOLO_MODE_KEY)).toBeUndefined();
    expect(switches(container)[0].getAttribute('aria-checked')).toBe('false');
  });

  it('persists masking off after confirmation and shows the red warning', async () => {
    const { container } = render(<PrivacySecuritySettings />);
    await waitFor(() => expect(switches(container)[1]).not.toBeDisabled());
    fireEvent.click(switches(container)[1]);
    await waitFor(() => expect(document.querySelector('.arco-modal')).toBeTruthy());
    fireEvent.click(document.querySelector('.arco-modal-footer .arco-btn-primary') as HTMLButtonElement);
    await waitFor(() => expect(switches(container)[1].getAttribute('aria-checked')).toBe('false'));
    expect(config.store.get(SECURITY_SECRET_MASKING_KEY)).toBe(false);
    expect(screen.getByText(/Secret masking is off/u)).toBeTruthy();
  });

  it('keeps the verified state and reports an error when a write fails', async () => {
    const { container } = render(<PrivacySecuritySettings />);
    await waitFor(() => expect(switches(container)[2]).not.toBeDisabled());
    config.set.mockRejectedValueOnce(new Error('fixture'));
    fireEvent.click(switches(container)[2]);
    await waitFor(() => expect(document.querySelector('.arco-modal')).toBeTruthy());
    fireEvent.click(document.querySelector('.arco-modal-footer .arco-btn-primary') as HTMLButtonElement);
    await screen.findByRole('alert');
    expect(switches(container)[2].getAttribute('aria-checked')).toBe('true');
    expect(config.store.get(SECURITY_EGRESS_STRICT_KEY)).toBeUndefined();
  });

  it('adds and removes allowlist domains with readback', async () => {
    render(<PrivacySecuritySettings />);
    const input = await screen.findByPlaceholderText('example.com or *.example.com');
    await waitFor(() => expect(input).not.toBeDisabled());
    fireEvent.change(input, { target: { value: 'https://Docs.Example.com/guide' } });
    fireEvent.click(screen.getByText('Add'));
    await waitFor(() => expect(screen.getByText('docs.example.com')).toBeTruthy());
    expect(config.store.get(SECURITY_EGRESS_ALLOWED_DOMAINS_KEY)).toEqual(
      expect.arrayContaining(['docs.example.com', 'api.openai.com'])
    );

    const tag = screen.getByText('docs.example.com').closest('.arco-tag');
    const closeIcon = tag?.querySelector('.arco-tag-close-icon, .arco-icon-close') as HTMLElement;
    expect(closeIcon).toBeTruthy();
    fireEvent.click(closeIcon);
    await waitFor(() => expect(screen.queryByText('docs.example.com')).toBeNull());
    expect(config.store.get(SECURITY_EGRESS_ALLOWED_DOMAINS_KEY)).not.toEqual(
      expect.arrayContaining(['docs.example.com'])
    );
  });

  it('rejects invalid and duplicate domains without writing', async () => {
    render(<PrivacySecuritySettings />);
    const input = await screen.findByPlaceholderText('example.com or *.example.com');
    await waitFor(() => expect(input).not.toBeDisabled());
    fireEvent.change(input, { target: { value: 'not a domain!' } });
    fireEvent.click(screen.getByText('Add'));
    await screen.findByRole('alert');
    expect(config.set).not.toHaveBeenCalledWith(SECURITY_EGRESS_ALLOWED_DOMAINS_KEY, expect.anything());

    fireEvent.change(input, { target: { value: 'api.openai.com' } });
    fireEvent.click(screen.getByText('Add'));
    await waitFor(() => expect(screen.getByText(/already in the list/u)).toBeTruthy());
    expect(config.set).not.toHaveBeenCalledWith(SECURITY_EGRESS_ALLOWED_DOMAINS_KEY, expect.anything());
  });
});

describe('applyDomainAdd', () => {
  it('normalises, deduplicates and enforces the cap', () => {
    expect(applyDomainAdd(['a.example.com'], 'B.Example.com')).toEqual({
      ok: true,
      domains: ['a.example.com', 'b.example.com'],
    });
    expect(applyDomainAdd(['a.example.com'], 'a.example.com')).toEqual({ ok: false, reason: 'duplicate' });
    expect(applyDomainAdd([], 'bad domain')).toEqual({ ok: false, reason: 'invalid' });
    const full = Array.from({ length: 64 }, (_, index) => `h${index}.example.com`);
    expect(applyDomainAdd(full, 'new.example.com')).toEqual({ ok: false, reason: 'limit' });
  });
});
