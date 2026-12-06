import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';

const config = vi.hoisted(() => ({
  get: vi.fn(() => false),
  subscribe: vi.fn(() => () => undefined),
  set: vi.fn(async () => undefined),
}));
vi.mock('@/common/config/configService', () => ({ configService: config }));
vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string, options?: { defaultValue?: string }) => options?.defaultValue ?? key }),
}));
vi.mock('@/renderer/components/settings/FontSizeControl', () => ({ default: () => <div>Font control</div> }));
vi.mock('@/renderer/components/settings/ThemeSwitcher', () => ({ ThemeSwitcher: () => <div>Theme switcher</div> }));
vi.mock('@renderer/pages/settings/DisplaySettings/WallpaperControl', () => ({
  default: () => <div>Wallpaper control</div>,
}));
vi.mock('@renderer/pages/settings/DisplaySettings/CssThemeSettings', () => ({
  default: () => <div>Theme gallery</div>,
}));
vi.mock('@renderer/pages/settings/DisplaySettings/MarkdownTextColorSettings', () => ({
  default: () => <div>Markdown colors</div>,
}));
vi.mock('@renderer/pages/settings/DisplaySettings/UconDisplayPanel', () => ({
  default: () => <div>Avatar panel</div>,
}));
import DisplayModalContent from '@/renderer/components/settings/SettingsModal/contents/DisplayModalContent';
import { SettingsViewModeProvider } from '@/renderer/components/settings/SettingsModal/settingsViewContext';

afterEach(cleanup);
describe('Display settings categories', () => {
  it('opens each category separately and keeps developer toggle functional', () => {
    render(
      <SettingsViewModeProvider value='page'>
        <DisplayModalContent />
      </SettingsViewModeProvider>
    );
    expect(screen.getAllByRole('tab')).toHaveLength(4);
    expect(screen.queryByRole('tab', { name: 'Developer' })).toBeNull();
    expect(screen.getByRole('region', { name: 'Developer' })).toBeVisible();
    fireEvent.click(screen.getByRole('switch'));
    expect(config.set).toHaveBeenCalledWith('developer.consoleOverlay', true);
    expect(screen.getByText('Theme switcher')).toBeVisible();
    expect(screen.getByText('Font control')).toBeVisible();
    expect(screen.getByText('Wallpaper control')).toBeVisible();
    expect(screen.queryByText('Avatar panel')).toBeNull();
    for (const [tab, content] of [
      ['Themes', 'Theme gallery'],
      ['Chat', 'Markdown colors'],
      ['Avatars', 'Avatar panel'],
    ] as const) {
      fireEvent.click(screen.getByRole('tab', { name: tab }));
      expect(screen.getByText(content)).toBeVisible();
      expect(screen.getByText('Theme switcher')).not.toBeVisible();
    }
    expect(screen.queryByRole('region', { name: 'Developer' })).toBeNull();
    fireEvent.click(screen.getByRole('tab', { name: 'General' }));
    expect(screen.getByText('Wallpaper control')).toBeVisible();
  });
});
