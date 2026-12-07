import React from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PackageSettingContribution } from '@/common/packages';
import PackageSettingsSection from '@/renderer/pages/hub/StoreProductDetail/PackageSettingsSection';
import { packageSettingsStorageKey } from '@/renderer/pages/hub/packageSettings';

vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, options?: { defaultValue?: string }) => options?.defaultValue ?? key,
    i18n: { language: 'en' },
  }),
}));

const settings: PackageSettingContribution[] = [
  { id: 'enabled', title: 'Enable feature', type: 'boolean', default: false },
  { id: 'retry-count', title: 'Retry count', type: 'number', default: 2 },
  { id: 'label', title: 'Label', type: 'string', default: 'Primary' },
];

describe('generic package settings section', () => {
  beforeEach(() => window.localStorage.clear());
  afterEach(cleanup);

  it('renders boolean, number and string controls from the package declaration', () => {
    render(<PackageSettingsSection packageId='com.tomni.example' settings={settings} onSave={vi.fn().mockResolvedValue(undefined)} />);

    expect(screen.getByTestId('package-setting-toggle-enabled')).toHaveAttribute('aria-checked', 'false');
    expect(screen.getByTestId('package-setting-input-retry-count')).toHaveValue(2);
    expect(screen.getByTestId('package-setting-input-label')).toHaveValue('Primary');
    expect(screen.queryByTestId('package-setting-unknown')).toBeNull();
  });

  it('shows pending and then done only after the mocked save resolves', async () => {
    let resolveSave: (() => void) | undefined;
    const onSave = vi.fn(
      () =>
        new Promise<void>((resolve) => {
          resolveSave = resolve;
        })
    );
    render(<PackageSettingsSection packageId='com.tomni.example' settings={settings} onSave={onSave} />);

    fireEvent.click(screen.getByTestId('package-setting-toggle-enabled'));
    expect(screen.getByTestId('package-setting-status-enabled')).toHaveTextContent('Saving…');
    expect(onSave).toHaveBeenCalledWith('com.tomni.example', 'enabled', true);

    await act(async () => {
      resolveSave?.();
    });
    await waitFor(() => expect(screen.getByTestId('package-setting-status-enabled')).toHaveTextContent('Saved'));
  });

    it('persists package-scoped values when no host save callback is supplied', async () => {
    render(<PackageSettingsSection packageId='com.tomni.example' settings={settings} />);

    fireEvent.click(screen.getByTestId('package-setting-toggle-enabled'));
    await waitFor(() =>
      expect(screen.getByTestId('package-setting-status-enabled')).toHaveTextContent('Saved')
    );

    expect(
      JSON.parse(window.localStorage.getItem(packageSettingsStorageKey('com.tomni.example')) ?? '{}')
    ).toMatchObject({ enabled: true, 'retry-count': 2, label: 'Primary' });
  });

  it('restores the previous toggle value and shows error when saving fails', async () => {
    const onSave = vi.fn().mockRejectedValue(new Error('offline'));
    render(<PackageSettingsSection packageId='com.tomni.example' settings={settings} onSave={onSave} />);

    const toggle = screen.getByTestId('package-setting-toggle-enabled');
    fireEvent.click(toggle);
    await screen.findByText('Could not save');

    expect(toggle).toHaveAttribute('aria-checked', 'false');
    expect(screen.getByTestId('package-setting-status-enabled')).toHaveTextContent('Could not save');
  });

  it('saves text and number settings through the same schema-driven callback', async () => {
    const onSave = vi.fn().mockResolvedValue(undefined);
    render(<PackageSettingsSection packageId='com.tomni.example' settings={settings} onSave={onSave} />);

    fireEvent.change(screen.getByTestId('package-setting-input-retry-count'), { target: { value: '5' } });
    fireEvent.click(screen.getByTestId('package-setting-save-retry-count'));
    await waitFor(() => expect(onSave).toHaveBeenCalledWith('com.tomni.example', 'retry-count', 5));

    fireEvent.change(screen.getByTestId('package-setting-input-label'), { target: { value: 'Night mode' } });
    fireEvent.click(screen.getByTestId('package-setting-save-label'));
    await waitFor(() => expect(onSave).toHaveBeenCalledWith('com.tomni.example', 'label', 'Night mode'));
  });

  it('ignores unknown persisted fields and renders only declared settings', () => {
    window.localStorage.setItem(
      packageSettingsStorageKey('com.tomni.example'),
      JSON.stringify({ enabled: true, injectedField: 'must-not-render' })
    );
    render(<PackageSettingsSection packageId='com.tomni.example' settings={settings} />);

    expect(screen.getByTestId('package-setting-toggle-enabled')).toHaveAttribute('aria-checked', 'true');
    expect(screen.queryByTestId('package-setting-injectedField')).toBeNull();
  });
});
