import React from 'react';
import { render } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import SettingsPageWrapper from '@/renderer/pages/settings/components/SettingsPageWrapper';
import { BUILTIN_TAB_IDS, getSettingsTabGuideTarget } from '@/renderer/pages/settings/components/SettingsSider';

vi.mock('react-router-dom', async (importOriginal) => {
  const actual = await importOriginal<typeof import('react-router-dom')>();
  return {
    ...actual,
    useLocation: () => ({ pathname: '/settings/profile', search: '' }),
    useNavigate: () => vi.fn(),
  };
});
vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string, options?: { defaultValue?: string }) => options?.defaultValue ?? key }),
}));
vi.mock('@/renderer/hooks/context/LayoutContext', () => ({ useLayoutContext: () => ({ isMobile: false }) }));
vi.mock('@/renderer/pages/guid/shell/hubShellContext', () => ({ useHubShell: () => undefined }));
vi.mock('@/renderer/hooks/system/useExtensionSettingsTabs', () => ({ useExtensionSettingsTabs: () => [] }));
vi.mock('@/renderer/hooks/system/useExtI18n', () => ({ useExtI18n: () => ({ resolveExtTabName: (tab: { name?: string }) => tab.name ?? '' }) }));
vi.mock('@/renderer/utils/platform', () => ({
  isElectronDesktop: () => false,
  resolveExtensionAssetUrl: (value: string) => value,
}));

describe('Settings Guide tab targets', () => {
  const expectedTargets = BUILTIN_TAB_IDS.map((id) => `settings.${id}.tab`);

  it('keeps the Guide tab registry in the exact 14-tab builtin order', () => {
        expect(BUILTIN_TAB_IDS).toEqual(['profile', 'billing', 'personal', 'model', 'capabilities', 'pipeline', 'aiconfig', 'display', 'notification', 'webui', 'resource', 'privacy', 'system', 'about']);
    expect(BUILTIN_TAB_IDS.map(getSettingsTabGuideTarget)).toEqual(expectedTargets);
    expect(new Set(expectedTargets).size).toBe(14);
    expect(getSettingsTabGuideTarget('ext.example')).toBeUndefined();
  });

  it('renders exactly one DOM Guide target for every builtin tab', () => {
    const { container } = render(
      <SettingsPageWrapper>
        <div>Settings test content</div>
      </SettingsPageWrapper>
    );
    const targets = Array.from(container.querySelectorAll('[data-tomny-guide]'))
      .map((element) => element.getAttribute('data-tomny-guide'))
      .filter((value): value is string => value !== null);

    expect(targets.filter((value) => value.endsWith('.tab'))).toHaveLength(14);
    for (const target of expectedTargets) {
      expect(targets.filter((value) => value === target)).toHaveLength(1);
    }
    expect(targets.some((value) => value.startsWith('settings.ext.'))).toBe(false);
  });
});
