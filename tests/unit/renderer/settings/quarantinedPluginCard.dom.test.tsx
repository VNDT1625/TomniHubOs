/**
 * @license
 * Copyright 2026 Tomny
 * SPDX-License-Identifier: Apache-2.0
 */

import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import React from 'react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';

const fixtures = vi.hoisted(() => ({
  packages: [] as unknown[],
  uninstalled: [] as string[],
  installed: [] as string[],
  confirm: vi.fn(),
}));

vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));

vi.mock('@arco-design/web-react', async () => {
  const actual = await vi.importActual<typeof import('@arco-design/web-react')>('@arco-design/web-react');
  return { ...actual, Modal: { ...actual.Modal, confirm: (config: unknown) => fixtures.confirm(config) } };
});

vi.mock('@/renderer/hooks/mcp', () => ({
  useMcpServers: () => ({ mcpServers: [], saveMcpServers: vi.fn() }),
}));

vi.mock('@/renderer/pages/hub/packageClient', () => ({
  packageClient: {
    list: vi.fn(async () => fixtures.packages),
    install: vi.fn(async (id: string) => {
      fixtures.installed.push(id);
      return {};
    }),
    uninstall: vi.fn(async (id: string) => {
      fixtures.uninstalled.push(id);
      return {};
    }),
  },
}));

vi.mock('@/renderer/pages/hub/StoreProductDetail/permissionConsent', () => ({
  requestPackagePermissionUpdateConsent: vi.fn(async () => undefined),
}));

vi.mock('@/renderer/pages/hub/installedPackageApps', () => ({
  isPackageListingInstalled: (item: { state: string }) => item.state === 'installed',
}));

vi.mock('@/renderer/components/settings/SettingsModal/contents/ToolsModalContent', async () => {
  const { createElement } = await vi.importActual<typeof import('react')>('react');
  return { default: () => createElement('div', null, 'tools') };
});

vi.mock('@/renderer/pages/settings/ToolsSettings/ExternalMcpGatewaySettings', async () => {
  const { createElement } = await vi.importActual<typeof import('react')>('react');
  return { default: () => createElement('div', null, 'gateway') };
});

vi.mock('@/renderer/components/skills/SkillDocumentModal', async () => {
  const { createElement } = await vi.importActual<typeof import('react')>('react');
  return { default: () => createElement('div', null, 'skill') };
});

vi.mock('@/common', () => ({
  ipcBridge: {
    fs: {
      listAvailableSkills: { invoke: vi.fn(async () => []) },
    },
  },
}));

import { packageClient } from '@/renderer/pages/hub/packageClient';
import PluginsSettingsTab from '@/renderer/pages/settings/ToolsSettings/PluginsSettingsTab';

const QUARANTINED_ID = 'com.community.context-mode';
const QUARANTINED = {
  manifest: { id: QUARANTINED_ID, name: 'Context Mode', description: 'Context tools', type: 'agent-capsule' },
  installedManifest: { id: QUARANTINED_ID, name: 'Context Mode', description: 'Context tools', type: 'agent-capsule' },
  state: 'quarantined',
  enabled: false,
  lastError: 'PACKAGE_PAYLOAD_INCONSISTENT',
  delivery: 'downloaded-package',
  trust: 'signed-store',
};

/** Renders the hub and opens its Installed tab, where the quarantined card is listed. */
const renderInstalledTab = async () => {
  render(
    <MemoryRouter>
      <PluginsSettingsTab />
    </MemoryRouter>
  );
  fireEvent.click(screen.getByTestId('plugin-hub-tab-installed'));
  return waitFor(() => screen.getByTestId(`plugin-quarantined-${QUARANTINED_ID}`));
};

afterEach(() => {
  cleanup();
  fixtures.packages = [];
  fixtures.uninstalled = [];
  fixtures.installed = [];
  fixtures.confirm.mockReset();
  Reflect.deleteProperty(window, 'electronAPI');
});

describe('quarantined package card in the Installed tab', () => {
  it('shows the warning badge, the reason, and no enable switch', async () => {
    fixtures.packages = [QUARANTINED];
    const card = await renderInstalledTab();

    expect(within(card).getByTestId(`plugin-quarantined-badge-${QUARANTINED_ID}`).textContent).toBe(
      'settings.capabilitiesTab.quarantinedBadge'
    );
    expect(within(card).getByTestId(`plugin-quarantined-reason-${QUARANTINED_ID}`).textContent).toBe(
      'settings.capabilitiesTab.quarantineReasonPayload'
    );
    expect(screen.queryByTestId(`plugin-enable-${QUARANTINED_ID}`)).toBeNull();
    expect(within(card).queryByTestId(`plugin-quarantine-reinstall-${QUARANTINED_ID}`)).toBeNull();
  });

  it('does not list a quarantined app package, which belongs to the app area', async () => {
    fixtures.packages = [
      {
        ...QUARANTINED,
        manifest: { id: 'com.tomni.calculator', name: 'Calculator', type: 'app' },
        installedManifest: { id: 'com.tomni.calculator', name: 'Calculator', type: 'app' },
      },
    ];
    render(
      <MemoryRouter>
        <PluginsSettingsTab />
      </MemoryRouter>
    );
    fireEvent.click(screen.getByTestId('plugin-hub-tab-installed'));
    await waitFor(() => expect(packageClient.list).toHaveBeenCalled());
    await act(async () => {
      await Promise.resolve();
    });
    expect(screen.queryByTestId('plugin-quarantined-com.tomni.calculator')).toBeNull();
    expect(screen.getByText('settings.capabilitiesTab.packagesEmpty')).toBeTruthy();
  });

  it('offers exactly one action, Remove, which confirms and then uninstalls the package', async () => {
    fixtures.packages = [QUARANTINED];
    fixtures.confirm.mockImplementation(() => undefined);
    const card = await renderInstalledTab();

    const buttons = within(card).getAllByRole('button');
    expect(buttons.map((button) => button.textContent)).toEqual(['settings.capabilitiesTab.quarantineRemove']);

    fireEvent.click(within(card).getByTestId(`plugin-quarantine-remove-${QUARANTINED_ID}`));
    expect(fixtures.confirm).toHaveBeenCalledTimes(1);
    expect(fixtures.uninstalled).toEqual([]);

    const config = fixtures.confirm.mock.calls[0][0] as { onOk: () => Promise<void> };
    await config.onOk();
    expect(fixtures.uninstalled).toEqual([QUARANTINED_ID]);
  });
});

describe('needs-download package card in the Installed tab', () => {
  const NEEDS_DOWNLOAD = { ...QUARANTINED, state: 'needs-download', lastError: 'PACKAGE_PAYLOAD_MISSING' };

  it('shows a download action and Remove, and no quarantine warning', async () => {
    fixtures.packages = [NEEDS_DOWNLOAD];
    render(
      <MemoryRouter>
        <PluginsSettingsTab />
      </MemoryRouter>
    );
    fireEvent.click(screen.getByTestId('plugin-hub-tab-installed'));
    const card = await waitFor(() => screen.getByTestId(`plugin-needs-download-${QUARANTINED_ID}`));

    expect(screen.queryByTestId(`plugin-quarantined-${QUARANTINED_ID}`)).toBeNull();
    expect(within(card).getByTestId(`plugin-needs-download-badge-${QUARANTINED_ID}`).textContent).toBe(
      'settings.capabilitiesTab.needsDownloadBadge'
    );
    expect(
      within(card)
        .getAllByRole('button')
        .map((button) => button.textContent)
    ).toEqual(['settings.capabilitiesTab.needsDownloadAction', 'settings.capabilitiesTab.quarantineRemove']);
  });

  it('downloads the package again through the Store install call', async () => {
    fixtures.packages = [NEEDS_DOWNLOAD];
    render(
      <MemoryRouter>
        <PluginsSettingsTab />
      </MemoryRouter>
    );
    fireEvent.click(screen.getByTestId('plugin-hub-tab-installed'));
    const card = await waitFor(() => screen.getByTestId(`plugin-needs-download-${QUARANTINED_ID}`));

    fireEvent.click(within(card).getByTestId(`plugin-redownload-${QUARANTINED_ID}`));

    await waitFor(() => expect(fixtures.installed).toEqual([QUARANTINED_ID]));
    expect(packageClient.install).toHaveBeenCalledWith(QUARANTINED_ID);
  });
});
