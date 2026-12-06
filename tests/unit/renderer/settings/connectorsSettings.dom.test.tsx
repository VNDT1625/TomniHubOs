/**
 * @license
 * Copyright 2026 Tomny
 * SPDX-License-Identifier: Apache-2.0
 */
import { cleanup, render, screen, waitFor, fireEvent, act } from '@testing-library/react';
import React from 'react';
import { MemoryRouter } from 'react-router-dom';
import { Modal } from '@arco-design/web-react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const f = vi.hoisted(() => ({
  listings: [] as Array<Record<string, unknown>>,
  connections: {} as Record<string, Array<{ key: string; kind: string; title: string; enabled: boolean }>>,
}));
const pkg = vi.hoisted(() => ({
    list: vi.fn(),
  refresh: vi.fn(),
  install: vi.fn(),
  enable: vi.fn(),
}));
const mockT = vi.hoisted(
  () =>
    (key: string): string =>
      key
);
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: mockT }) }));
vi.mock('@/renderer/pages/hub/packageClient', () => ({ packageClient: pkg }));
vi.mock('@/common/adapter/ipcBridge',()=>({mcpService:{listServers:{invoke:vi.fn(async()=>[])}}}));
vi.mock('@/common/config/configService',()=>({configService:{setLocal:vi.fn()}}));
vi.mock('@/renderer/pages/hub/installedPackageApps', () => ({
  isPackageListingInstalled: (item: { state: string; installedManifest?: unknown }) =>
    item.state === 'installed' && item.installedManifest !== undefined,
}));
vi.mock('@/renderer/pages/hub/StoreProductDetail/permissionConsent', () => ({
  requestPackagePermissionUpdateConsent: vi.fn(async () => undefined),
}));
vi.mock('@/renderer/pages/hub/StoreProductDetail/connections/PackageConnectionsSection', () => ({
  PackageConnectionsSection: ({ packageId }: { packageId: string }) =>
    React.createElement('div', { 'data-testid': 'connections-' + packageId }),
}));
vi.mock('@/renderer/pages/hub/StoreProductDetail/connectors/ConnectDialog', () => ({
  ConnectDialog: ({ onFinished }: { onFinished: (run: { status: string }) => void }) =>
    React.createElement(
      'button',
      { 'data-testid': 'blender-connect-dialog', onClick: () => onFinished({ status: 'succeeded' }) },
      'Complete pairing'
    ),
}));

import ConnectorsSettingsTab from '@/renderer/pages/settings/ToolsSettings/ConnectorsSettingsTab';
const blender = (state: string, enabled = true) => ({
  manifest: { id: 'com.tomni.connector.blender', name: 'Tomny Blender Support', publisherId: 'tomny' },
  ...(state === 'installed'
    ? { installedManifest: { id: 'com.tomni.connector.blender', name: 'Tomny Blender Support' } }
    : {}),
  state,
  enabled,
  trust: 'signed-first-party',
  compatible: true,
  revoked: false,
});
const show = () =>
  render(
    <MemoryRouter>
      <ConnectorsSettingsTab />
    </MemoryRouter>
  );
const gate = {
  list: vi.fn(async ({ packageId }: { packageId: string }) => ({
    ok: true,
    data: f.connections[packageId] ?? [],
  })),
  describe: vi.fn(async () => ({
    ok: true,
    data: { approvalHash: 'signed-hash', lines: [{ label: 'Permission', value: 'Blender scene' }] },
  })),
  enable: vi.fn(async () => ({ ok: true, data: {} })),
};
beforeEach(() => {
  f.listings = [];
  f.connections = {};
    pkg.list.mockImplementation(async () => f.listings);
  pkg.refresh.mockReset().mockImplementation(async () => f.listings);
  pkg.install.mockReset();
  pkg.enable.mockReset();
  gate.list.mockClear();
  gate.describe.mockClear();
  gate.enable.mockClear();
  Object.defineProperty(window, 'electronAPI', {
    configurable: true,
    value: { packageConnections: gate, connectors: {} },
  });
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('App-first connector settings', () => {
    it('shows Blender as unavailable without advertising an installable unpublished package', async () => {
    show();
    await waitFor(() => expect(screen.queryByRole('status')).toBeNull());
        expect(screen.getByTestId('connector-blender')).toHaveTextContent('settings.capabilitiesTab.connectorsNotPublished');
    expect(screen.getByTestId('connector-blender-connect')).toBeDisabled();
    expect(pkg.install).not.toHaveBeenCalled();
    expect(screen.queryByTestId('connectors-empty')).toBeNull();
    expect(screen.queryByText(/MCP server/i)).toBeNull();
    expect(screen.queryByTestId('connectors-custom-mcp')).toBeNull();
    expect(screen.queryByTestId('connectors-external-gateway')).toBeNull();
  });

    it('keeps the Blender identity but disables installation if its catalog entry disappears', async () => {
    f.listings = [blender('available')];
    show();
    await screen.findByTestId('connector-blender');
    f.listings = [];
    fireEvent(window, new Event('tomni-packages-changed'));
        await waitFor(() => expect(screen.getByTestId('connector-blender')).toHaveTextContent('settings.capabilitiesTab.connectorsNotPublished'));
    expect(screen.getByTestId('connector-blender-connect')).toBeDisabled();
    expect(pkg.install).not.toHaveBeenCalled();
  });

    it('refreshes the Store catalog from the Blender card and enables Connect only after the package appears', async () => {
    show();
    await waitFor(() => expect(screen.getByTestId('connector-blender-refresh')).toBeEnabled());
    expect(screen.getByTestId('connector-blender-connect')).toBeDisabled();
    pkg.refresh.mockResolvedValue([blender('available')]);
    fireEvent.click(screen.getByTestId('connector-blender-refresh'));
    await waitFor(() => expect(screen.getByTestId('connector-blender-connect')).toBeEnabled());
    expect(pkg.refresh).toHaveBeenCalledOnce();
    expect(pkg.install).not.toHaveBeenCalled();
  });

  it('does not install on Cancel and uses verified Store installation on explicit approval', async () => {
    f.listings = [blender('available')];
    const capture: { dialog?: Parameters<typeof Modal.confirm>[0] } = {};
    vi.spyOn(Modal, 'confirm').mockImplementation((options) => {
      capture.dialog = options;
      return undefined as never;
    });
    show();
    await screen.findByTestId('connector-blender');
    fireEvent.click(screen.getByTestId('connector-blender-connect'));
    expect(capture.dialog?.title).toBe('settings.capabilitiesTab.connectorsInstallTitle');
    expect(pkg.install).not.toHaveBeenCalled();
    capture.dialog?.onCancel?.();
    expect(pkg.install).not.toHaveBeenCalled();
    fireEvent.click(screen.getByTestId('connector-blender-connect'));
    pkg.install.mockImplementation(async () => {
      const item = blender('installed', false);
      f.listings = [item];
      return item;
    });
    pkg.enable.mockImplementation(async () => {
      f.listings = [blender('installed')];
      return f.listings[0];
    });
    await act(async () => {
      await capture.dialog?.onOk?.();
    });
    expect(pkg.install).toHaveBeenCalledWith('com.tomni.connector.blender', undefined);
    expect(pkg.enable).toHaveBeenCalledWith('com.tomni.connector.blender');
    expect(screen.getByTestId('blender-connect-dialog')).toBeTruthy();
  });

  it('opens Connect directly for an installed package and requests exact Main permission after pairing', async () => {
    f.listings = [blender('installed')];
    f.connections = {
      'com.tomni.connector.blender': [
        { key: 'mcp:blender-mcp', kind: 'mcp', title: 'Tomny Blender Support', enabled: false },
      ],
    };
    const capture: { dialog?: Parameters<typeof Modal.confirm>[0] } = {};
    vi.spyOn(Modal, 'confirm').mockImplementation((options) => {
      capture.dialog = options;
      return undefined as never;
    });
    show();
    await screen.findByTestId('connector-blender');
    await waitFor(() =>
      expect((screen.getByTestId('connector-blender-connect') as HTMLButtonElement).disabled).toBe(false)
    );
    fireEvent.click(screen.getByTestId('connector-blender-connect'));
    fireEvent.click(await screen.findByTestId('blender-connect-dialog'));
    await waitFor(() =>
      expect(gate.describe).toHaveBeenCalledWith({
        packageId: 'com.tomni.connector.blender',
        connectionKey: 'mcp:blender-mcp',
      })
    );
    expect(capture.dialog?.title).toBe('settings.capabilitiesTab.connectorsGrantTitle');
    expect(gate.enable).not.toHaveBeenCalled();
    await act(async () => {
      await capture.dialog?.onOk?.();
    });
    expect(gate.enable).toHaveBeenCalledWith({
      packageId: 'com.tomni.connector.blender',
      connectionKey: 'mcp:blender-mcp',
      approvalHash: 'signed-hash',
    });
  });

  it('shows other installed package connections behind a Manage action', async () => {
    f.listings = [
      blender('available'),
      {
        manifest: { id: 'com.example.editor', name: 'Editor' },
        installedManifest: { id: 'com.example.editor', name: 'Editor' },
        state: 'installed',
        enabled: true,
      },
    ];
    f.connections = {
      'com.example.editor': [{ key: 'mcp:editor', kind: 'mcp', title: 'Editor', enabled: false }],
    };
    show();
    await screen.findByTestId('connector-package-com.example.editor');
    expect(screen.queryByTestId('connections-com.example.editor')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'settings.capabilitiesTab.connectorsManage' }));
    expect(screen.getByTestId('connections-com.example.editor')).toBeTruthy();
  });

    it('never runs install or pairing without the desktop connector API', async () => {
    f.listings = [blender('available')];
    Object.defineProperty(window, 'electronAPI', { configurable: true, value: undefined });
    show();
    await screen.findByTestId('connector-blender');
    fireEvent.click(screen.getByTestId('connector-blender-connect'));
    expect(await screen.findByTestId('connectors-error')).toBeTruthy();
    expect(pkg.install).not.toHaveBeenCalled();
  });
});
