/**
 * @license
 * Copyright 2025 Tomny (github.com/VNDT1625/OmniAgent)
 * SPDX-License-Identifier: Apache-2.0
 */

import React from 'react';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const platform = vi.hoisted(() => ({
  isElectronDesktop: vi.fn(() => true),
  openExternalUrl: vi.fn(async (_url: string) => {}),
}));

vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));

vi.mock('@/renderer/utils/platform', () => platform);

vi.mock('@/renderer/components/settings/SettingsModal/settingsViewContext', () => ({
  useSettingsViewMode: () => 'page',
}));

vi.mock('@/renderer/components/settings/SettingsModal/contents/FeedbackReportModal', () => ({
  default: ({ visible, onCancel }: { visible: boolean; onCancel: () => void }) =>
    visible ? (
      <div data-testid='feedback-report-modal'>
        <button type='button' onClick={onCancel}>
          close-feedback
        </button>
      </div>
    ) : null,
}));

import AboutModalContent from '@/renderer/components/settings/SettingsModal/contents/AboutModalContent';

const clickLinkByLabel = (label: string) => {
  const button = screen.getByText(label).closest('button');
  expect(button).not.toBeNull();
  fireEvent.click(button as HTMLButtonElement);
};

describe('AboutModalContent', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    platform.isElectronDesktop.mockReturnValue(true);
    platform.openExternalUrl.mockResolvedValue(undefined);
    localStorage.clear();
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it('renders the app name, description and the injected build version', () => {
    render(<AboutModalContent />);

    expect(screen.getByText('Tomny')).toBeInTheDocument();
    expect(screen.getByText('settings.appDescription')).toBeInTheDocument();
    // __APP_VERSION__ is defined from the repo-root package.json (see
    // vitest.config.ts, mirroring electron.vite.config.ts).
    expect(screen.getByText(/^v\d+\.\d+\.\d+/)).toBeInTheDocument();
  });

  it('dispatches the update-modal event from the Electron check-for-updates button', () => {
    const dispatchSpy = vi.spyOn(window, 'dispatchEvent');
    render(<AboutModalContent />);

    fireEvent.click(screen.getByText('settings.checkForUpdates'));

    expect(dispatchSpy).toHaveBeenCalledTimes(1);
    const event = dispatchSpy.mock.calls[0][0] as CustomEvent<{ source: string }>;
    expect(event.type).toBe('tomny-open-update-modal');
    expect(event.detail).toEqual({ source: 'about' });
  });

  it('persists the prerelease toggle to localStorage and reads it back on mount', async () => {
    localStorage.setItem('update.includePrerelease', 'true');
    render(<AboutModalContent />);

    const toggle = screen.getByRole('switch');
    await waitFor(() => expect(toggle).toHaveAttribute('aria-checked', 'true'));

    fireEvent.click(toggle);
    expect(localStorage.getItem('update.includePrerelease')).toBe('false');
    await waitFor(() => expect(toggle).toHaveAttribute('aria-checked', 'false'));

    fireEvent.click(toggle);
    expect(localStorage.getItem('update.includePrerelease')).toBe('true');
  });

  it('defaults the prerelease toggle to off when nothing is stored', async () => {
    render(<AboutModalContent />);

    await waitFor(() => expect(screen.getByRole('switch')).toHaveAttribute('aria-checked', 'false'));
  });

  it('hides the update section outside Electron', () => {
    platform.isElectronDesktop.mockReturnValue(false);
    render(<AboutModalContent />);

    expect(screen.queryByText('settings.checkForUpdates')).not.toBeInTheDocument();
    expect(screen.queryByRole('switch')).not.toBeInTheDocument();
    // Version and links stay available in the web surface.
    expect(screen.getByText(/^v\d+\.\d+\.\d+/)).toBeInTheDocument();
  });

  it('opens documentation, release notes and the official site externally', async () => {
    render(<AboutModalContent />);

    clickLinkByLabel('settings.helpDocumentation');
    clickLinkByLabel('settings.updateLog');
    clickLinkByLabel('settings.officialWebsite');

    await waitFor(() => expect(platform.openExternalUrl).toHaveBeenCalledTimes(3));
    expect(platform.openExternalUrl).toHaveBeenCalledWith('https://github.com/VNDT1625/tomni-hub-agent-os/wiki');
    expect(platform.openExternalUrl).toHaveBeenCalledWith('https://github.com/VNDT1625/tomni-hub-agent-os/releases');
    expect(platform.openExternalUrl).toHaveBeenCalledWith('https://github.com/VNDT1625/tomni-hub-agent-os');
  });

  it('opens the feedback modal from the bug-report link instead of an external URL', () => {
    render(<AboutModalContent />);

    expect(screen.queryByTestId('feedback-report-modal')).not.toBeInTheDocument();
    clickLinkByLabel('settings.bugReport');

    expect(screen.getByTestId('feedback-report-modal')).toBeInTheDocument();
    expect(platform.openExternalUrl).not.toHaveBeenCalled();

    fireEvent.click(screen.getByText('close-feedback'));
    expect(screen.queryByTestId('feedback-report-modal')).not.toBeInTheDocument();
  });
});
