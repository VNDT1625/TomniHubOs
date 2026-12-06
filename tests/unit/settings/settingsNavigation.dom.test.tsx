/**
 * @license
 * Copyright 2026 Tomny
 * SPDX-License-Identifier: Apache-2.0
 */

import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import SettingsGlassDropdown from '@/renderer/components/layout/Titlebar/SettingsGlassDropdown';
import SettingsSider from '@/renderer/pages/settings/components/SettingsSider';
import SettingsPageWrapper from '@/renderer/pages/settings/components/SettingsPageWrapper';
import { HubShellContext, type HubShellContextValue } from '@/renderer/pages/guid/shell/hubShellContext';

const navigate = vi.fn();
let pathname = '/settings/model';

vi.mock('@arco-design/web-react', () => ({
  Popover: ({ children, content }: { children: React.ReactNode; content: React.ReactNode }) => (
    <>
      {children}
      {content}
    </>
  ),
  Tooltip: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));

vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (_key: string, options?: { defaultValue?: string }) => options?.defaultValue ?? _key,
    i18n: { language: 'vi-VN' },
  }),
}));

vi.mock('react-router-dom', () => ({
  useLocation: () => ({ pathname }),
  useNavigate: () => navigate,
}));

vi.mock('@/renderer/hooks/context/LayoutContext', () => ({
  useLayoutContext: () => undefined,
}));

vi.mock('@/renderer/hooks/system/useExtensionSettingsTabs', () => ({
  useExtensionSettingsTabs: () => [],
}));

vi.mock('@/renderer/hooks/system/useExtI18n', () => ({
  useExtI18n: () => ({ resolveExtTabName: () => 'Extension' }),
}));

vi.mock('@/renderer/hooks/context/AuthContext', () => ({
  useAuth: () => ({ user: { username: 'Tomni User' }, logout: vi.fn() }),
}));

vi.mock('@/renderer/hooks/context/ThemeContext', () => ({
  useThemeContext: () => ({ theme: 'dark', setTheme: vi.fn() }),
}));

vi.mock('@/renderer/services/supabaseAuth', () => ({
  fetchTomProfile: vi.fn(),
  isSupabaseConfigured: () => false,
}));

vi.mock('@/renderer/services/i18n', () => ({
  changeLanguage: vi.fn(),
}));

vi.mock('@/renderer/utils/platform', () => ({
  isElectronDesktop: () => true,
  resolveExtensionAssetUrl: (value: string) => value,
}));

describe('settings navigation shortcuts', () => {
  beforeEach(() => {
    navigate.mockClear();
    pathname = '/settings/model';
  });

  afterEach(() => {
    cleanup();
  });

  it('provides a fixed Home action at the top of the Settings sidebar', () => {
    render(<SettingsSider />);

    const homeAction = screen.getByRole('button', { name: 'Trang chủ' });
    fireEvent.click(homeAction);

    expect(navigate).toHaveBeenCalledWith('/guid');
  });

  it('returns to Tomny sidebar without navigating away from Settings', () => {
    const onBack = vi.fn();
    render(<SettingsSider onBack={onBack} />);
    fireEvent.click(screen.getByTestId('hub-settings-sidebar-back'));
    expect(onBack).toHaveBeenCalledOnce();
    expect(navigate).not.toHaveBeenCalled();
  });

  it('keeps settings navigation in the main sidebar when shared', () => {
    const shell = { settingsNavigationInSidebar: true, sidebarCollapsed: false } as HubShellContextValue;
    const view = render(
      <HubShellContext.Provider value={shell}>
        <SettingsSider />
        <SettingsPageWrapper>
          <div>Settings content</div>
        </SettingsPageWrapper>
      </HubShellContext.Provider>
    );
    expect(view.container.querySelectorAll('.settings-page-nav')).toHaveLength(0);
    expect(view.container.querySelector('.settings-page-layout')).not.toBeNull();
    expect(screen.getByText('Settings content')).toBeInTheDocument();
    expect(view.container.querySelector('.settings-page-picker')).toBeNull();
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'models' } });
    expect(screen.getByRole('button', { name: 'Models & Agents' })).toHaveAttribute('aria-current', 'page');
    expect(screen.queryByRole('button', { name: 'Billing & Usage' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Clear' }));
    expect(screen.getByRole('button', { name: 'Billing & Usage' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Billing & Usage' }));
    expect(navigate).toHaveBeenCalledWith('/settings/billing');
    view.rerender(
      <HubShellContext.Provider value={{ ...shell, sidebarCollapsed: true }}>
        <SettingsPageWrapper>
          <div>Settings content</div>
        </SettingsPageWrapper>
      </HubShellContext.Provider>
    );
    expect(view.container.querySelector('.settings-page-picker select')).not.toBeNull();
    fireEvent.change(screen.getByRole('combobox'), { target: { value: 'display' } });
    expect(navigate).toHaveBeenCalledWith('/settings/display', { replace: true });
    expect(view.container.querySelector('.settings-page-nav')).toBeNull();
  });

  it('shows a Home shortcut instead of Settings in the account menu while on Settings', () => {
    render(<SettingsGlassDropdown />);

    const homeAction = screen.getByRole('button', { name: 'Trang chủ' });
    fireEvent.click(homeAction);

    expect(navigate).toHaveBeenCalledWith('/guid');
  });
});
