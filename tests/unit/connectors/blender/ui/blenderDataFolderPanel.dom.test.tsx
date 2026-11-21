import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { BlenderDataFolderStatus } from '@/common/integrations/connectors/blenderDataFolder';

vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, options?: Record<string, unknown>) =>
      options === undefined ? key : `${key}|${JSON.stringify(options)}`,
  }),
}));

const mocks = vi.hoisted(() => ({
  showOpen: vi.fn(),
  get: vi.fn(),
  set: vi.fn(),
  installedPackages: [{ packageId: 'com.tomni.connector.blender' }],
}));

vi.mock('@/renderer/components/media/attachMenu/useInstalledPlugins', () => ({
  useInstalledPackages: () => mocks.installedPackages,
}));

vi.mock('@/common', () => ({
  ipcBridge: { dialog: { showOpen: { invoke: mocks.showOpen } } },
}));

import BlenderDataFolderPanel from '@/renderer/components/settings/SettingsModal/contents/SystemModalContent/BlenderDataFolderPanel';

const DEFAULT: BlenderDataFolderStatus = { path: 'C:\\Users\\a\\Documents\\Tomni\\Blender', source: 'default' };

beforeEach(() => {
  mocks.installedPackages = [{ packageId: 'com.tomni.connector.blender' }];
  mocks.get.mockResolvedValue({ ok: true, data: DEFAULT });
  mocks.set.mockResolvedValue({ ok: true, data: { status: DEFAULT } });
  mocks.showOpen.mockResolvedValue(undefined);
  (window as unknown as { electronAPI: unknown }).electronAPI = {
    blenderDataFolder: { get: mocks.get, set: mocks.set },
  };
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe('Blender data folder panel', () => {
  it('shows the folder in force and that it is the default', async () => {
    render(<BlenderDataFolderPanel />);
    await waitFor(() => expect(screen.getByTestId('blender-data-folder-path').textContent).toContain(DEFAULT.path));
    expect(screen.getByText('settings.blenderData.source.default')).toBeTruthy();
    expect(screen.getByText('settings.blenderData.title')).toBeTruthy();
    // Nothing was saved, so there is nothing to reset.
    expect((screen.getByText('settings.blenderData.reset').closest('button') as HTMLButtonElement).disabled).toBe(true);
  });

  it('hides the folder setting until the Blender connector package is installed', () => {
    mocks.installedPackages = [];
    const { container } = render(<BlenderDataFolderPanel />);
    expect(container.innerHTML).toBe('');
  });

  it('renders nothing in a window that has no native bridge', () => {
    (window as unknown as { electronAPI: unknown }).electronAPI = {};
    const { container } = render(<BlenderDataFolderPanel />);
    expect(container.innerHTML).toBe('');
  });

  it('sends the chosen folder to Main and says that old files were left alone', async () => {
    mocks.showOpen.mockResolvedValue(['D:\\3D']);
    mocks.set.mockResolvedValue({
      ok: true,
      data: {
        status: { path: 'D:\\3D', source: 'custom', configuredPath: 'D:\\3D' },
        previousPath: DEFAULT.path,
      },
    });
    render(<BlenderDataFolderPanel />);
    await waitFor(() => expect(mocks.get).toHaveBeenCalled());
    await screen.findByText('settings.blenderData.source.default');
    fireEvent.click(screen.getByText('settings.blenderData.choose'));
    await waitFor(() => expect(mocks.set).toHaveBeenCalledWith({ path: 'D:\\3D' }));
    expect(mocks.showOpen).toHaveBeenCalledWith(
      expect.objectContaining({ properties: ['openDirectory', 'createDirectory'], defaultPath: DEFAULT.path })
    );
    await waitFor(() => expect(screen.getByTestId('blender-data-folder-path').textContent).toContain('D:\\3D'));
    expect(screen.getByText('settings.blenderData.source.custom')).toBeTruthy();
    expect(screen.getByTestId('blender-data-folder-moved').textContent).toContain(
      JSON.stringify({ path: DEFAULT.path })
    );
  });

  it('does nothing when the dialog is cancelled', async () => {
    render(<BlenderDataFolderPanel />);
    await screen.findByText('settings.blenderData.source.default');
    fireEvent.click(screen.getByText('settings.blenderData.choose'));
    await waitFor(() => expect(mocks.showOpen).toHaveBeenCalled());
    expect(mocks.set).not.toHaveBeenCalled();
  });

  it('shows a translated message for each refusal from Main and keeps the folder in force', async () => {
    mocks.showOpen.mockResolvedValue(['C:\\Windows']);
    mocks.set.mockResolvedValue({ ok: false, error: 'PROTECTED_LOCATION' });
    render(<BlenderDataFolderPanel />);
    await screen.findByText('settings.blenderData.source.default');
    fireEvent.click(screen.getByText('settings.blenderData.choose'));
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toBe('settings.blenderData.error.PROTECTED_LOCATION');
    expect(screen.getByTestId('blender-data-folder-path').textContent).toContain(DEFAULT.path);
  });

  it('maps a bridge-level denial to the generic message, never to raw text', async () => {
    mocks.showOpen.mockResolvedValue(['D:\\3D']);
    mocks.set.mockResolvedValue({ ok: false, error: 'DENIED' });
    render(<BlenderDataFolderPanel />);
    await screen.findByText('settings.blenderData.source.default');
    fireEvent.click(screen.getByText('settings.blenderData.choose'));
    expect((await screen.findByRole('alert')).textContent).toBe('settings.blenderData.error.FAILED');
  });

  it('resets to the default and explains a notice about an unusable saved folder', async () => {
    mocks.get.mockResolvedValue({
      ok: true,
      data: { ...DEFAULT, configuredPath: 'D:\\gone', notice: 'configuredInvalid' },
    });
    mocks.set.mockResolvedValue({ ok: true, data: { status: DEFAULT } });
    render(<BlenderDataFolderPanel />);
    expect(await screen.findByText('settings.blenderData.notice.configuredInvalid')).toBeTruthy();
    fireEvent.click(screen.getByText('settings.blenderData.reset'));
    await waitFor(() => expect(mocks.set).toHaveBeenCalledWith({ path: null }));
    await waitFor(() => expect(screen.queryByText('settings.blenderData.notice.configuredInvalid')).toBeNull());
  });

  it('tells the person when the default folder could not be created', async () => {
    mocks.get.mockResolvedValue({
      ok: true,
      data: {
        path: 'C:\\Users\\a\\AppData\\Roaming\\Tomni\\connectors\\blender\\data',
        source: 'fallback',
        notice: 'defaultUnavailable',
      },
    });
    render(<BlenderDataFolderPanel />);
    expect(await screen.findByText('settings.blenderData.notice.defaultUnavailable')).toBeTruthy();
    expect(screen.getByText('settings.blenderData.source.fallback')).toBeTruthy();
  });

  it('shows an error when the setting cannot be read', async () => {
    mocks.get.mockResolvedValue({ ok: false, error: 'LAYOUT_FAILED' });
    render(<BlenderDataFolderPanel />);
    expect((await screen.findByRole('alert')).textContent).toBe('settings.blenderData.loadFailed');
    expect((screen.getByText('settings.blenderData.choose').closest('button') as HTMLButtonElement).disabled).toBe(
      true
    );
  });
});
