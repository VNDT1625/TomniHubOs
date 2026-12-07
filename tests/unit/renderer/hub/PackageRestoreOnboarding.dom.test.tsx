import type { PackageListing } from '@/common/packages';
import type { LibraryRow } from '@/common/packages/libraryContract';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const packageMocks = vi.hoisted(() => ({ list: vi.fn(), install: vi.fn(), enable: vi.fn(), refresh: vi.fn() }));
const consentMocks = vi.hoisted(() => ({ request: vi.fn(), install: vi.fn() }));

vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, options?: Record<string, unknown>) =>
      options && 'count' in options ? `${key}|${String(options.count)}` : key,
  }),
}));
vi.mock('@/renderer/pages/hub/packageClient', () => ({ packageClient: packageMocks }));
vi.mock('@/renderer/components/settings/SettingsModal/contents/SystemModalContent/LocalVoicePanel', () => ({ default: () => <div data-testid='setup-voice-models' /> }));
vi.mock('@/renderer/components/settings/ComponentSetup', () => ({ ComponentCenter: ({ compact }: { compact?: boolean }) => <div data-testid='setup-inventory'>{compact ? 'read-only' : 'optional-ai-controls'}</div> }));
vi.mock('@/renderer/pages/hub/StoreProductDetail/permissionConsent', () => ({
  requestPackagePermissionUpdateConsent: consentMocks.request,
}));
vi.mock('@/renderer/pages/hub/StoreProductDetail/packageInstallConsent', () => ({
  requestPackageInstallPermissionConsent: consentMocks.install,
}));

import { PackageRestoreOnboarding } from '@/renderer/pages/hub/PackageRestoreOnboarding';

const USER = 'user-1';
const CALC = 'com.tomni.calculator';
const NOTES = 'org.example.notes';
const EXTRA = 'org.example.extra';
const DEFAULTS = ['com.tomni.browser', 'com.tomni.ide', 'com.tomni.document-studio', 'com.tomni.automation-studio', CALC];

const row = (packageId: string, name: string): LibraryRow => ({
  userId: USER,
  packageId,
  name,
  state: 'installed',
  installedVersion: null,
  trust: 'signed-store',
  entitlement: 'free',
  intentAt: '2026-10-16T00:00:00.000Z',
  deviceId: 'device-a',
  removedAt: null,
  updatedAt: null,
});

/** A verified, compatible Store app. `installed` adds the durable manifest that makes it a device record. */
const listing = (id: string, installed = false): PackageListing =>
  ({
    manifest: { id, name: id, type: 'app', permissions: ['workspace.read'] },
    ...(installed ? { installedManifest: { id, name: id, type: 'app' } } : {}),
    delivery: 'downloaded-package',
    trust: 'signed-store',
    installedTrust: 'signed-store',
    state: installed ? 'installed' : 'available',
    enabled: true,
    compatible: true,
    revoked: false,
    updateAvailable: false,
  }) as unknown as PackageListing;

const snapshotOk = (overrides: Partial<{ onboarding: unknown; rows: LibraryRow[]; declinedIds: string[] }> = {}) => ({
  ok: true as const,
  data: {
    onboarding: 'onboarding' in overrides ? overrides.onboarding : { decision: 'installed', decidedAt: '2026-10-01T00:00:00.000Z' },
    rows: overrides.rows ?? [],
    declinedIds: overrides.declinedIds ?? [],
  },
});

const bridge = {
  snapshot: vi.fn(),
  decline: vi.fn(),
  restore: vi.fn(),
};

const setBridge = (): void => {
  (window as unknown as { electronAPI: unknown }).electronAPI = { accountLibrary: bridge };
};

beforeEach(() => {
  vi.clearAllMocks();
  window.localStorage.clear();
  setBridge();
  bridge.decline.mockResolvedValue({ ok: true });
  packageMocks.install.mockResolvedValue({});
  packageMocks.enable.mockResolvedValue({ enabled: true });
  consentMocks.request.mockResolvedValue('consent-1');
  consentMocks.install.mockResolvedValue(true);
});

afterEach(() => {
  cleanup();
  delete (window as unknown as { electronAPI?: unknown }).electronAPI;
});

describe('PackageRestoreOnboarding (account library prompts)', () => {
  it('suggests account apps missing on this device and declines the unchecked ones on confirm', async () => {
    bridge.snapshot.mockResolvedValue(snapshotOk({ rows: [row(CALC, 'Calculator'), row(NOTES, 'Notes')] }));
    packageMocks.list.mockResolvedValue([listing(CALC), listing(NOTES)]);

    render(<PackageRestoreOnboarding userId={USER} ready />);

    await screen.findByText('guid.hubHome.sync.suggestTitle');
    const boxes = screen.getAllByRole('checkbox');
    expect(boxes).toHaveLength(2);
    expect(boxes.every((box) => (box as HTMLInputElement).checked)).toBe(true);

    fireEvent.click(boxes[1]);
    fireEvent.click(screen.getByText('guid.hubHome.sync.suggestConfirm'));

    await waitFor(() => expect(packageMocks.install).toHaveBeenCalledWith(CALC, 'consent-1'));
    expect(consentMocks.install).toHaveBeenCalledWith(['workspace.read'], expect.any(Function));
    expect(bridge.decline).toHaveBeenCalledWith({ packageIds: [NOTES] });
    expect(packageMocks.install).not.toHaveBeenCalledWith(NOTES, expect.anything());
  });

  it('reports an enable failure for the installed app without reinstalling it', async () => {
    bridge.snapshot.mockResolvedValue(snapshotOk({ rows: [row(CALC, 'Calculator')] }));
    packageMocks.list.mockResolvedValue([listing(CALC)]);
    packageMocks.enable.mockRejectedValue(new Error('ENABLE_CHECK_FAILED'));

    render(<PackageRestoreOnboarding userId={USER} ready />);

    fireEvent.click(await screen.findByText('guid.hubHome.sync.suggestConfirm'));

    await screen.findByText('guid.hubHome.layout.packageNotEnabled');
    expect(packageMocks.install).toHaveBeenCalledTimes(1);
    expect(packageMocks.enable).toHaveBeenCalledWith(CALC);
    expect(screen.getByRole('alert')).toHaveTextContent('guid.hubHome.layout.packageNotEnabled');
  });

  it('declines every suggested app on "Not now" and installs nothing', async () => {
    bridge.snapshot.mockResolvedValue(snapshotOk({ rows: [row(CALC, 'Calculator')] }));
    packageMocks.list.mockResolvedValue([listing(CALC)]);

    render(<PackageRestoreOnboarding userId={USER} ready />);

    fireEvent.click(await screen.findByText('guid.hubHome.sync.suggestDecline'));

    await waitFor(() => expect(bridge.decline).toHaveBeenCalledWith({ packageIds: [CALC] }));
    expect(packageMocks.install).not.toHaveBeenCalled();
  });

  it('does not suggest apps the device already declined for this account', async () => {
    bridge.snapshot.mockResolvedValue(snapshotOk({ rows: [row(CALC, 'Calculator')], declinedIds: [CALC] }));
    packageMocks.list.mockResolvedValue([listing(CALC)]);

    render(<PackageRestoreOnboarding userId={USER} ready />);

    await waitFor(() => expect(bridge.snapshot).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(packageMocks.list).toHaveBeenCalled());
    expect(screen.queryByText('guid.hubHome.sync.suggestTitle')).toBeNull();
    expect(bridge.decline).not.toHaveBeenCalled();
  });

  it('shows the extras notice as a status line only, with no question and no removal', async () => {
    bridge.snapshot.mockResolvedValue(snapshotOk({ rows: [] }));
    packageMocks.list.mockResolvedValue([listing(EXTRA, true)]);

    render(<PackageRestoreOnboarding userId={USER} ready />);

    const notice = await screen.findByTestId('hub-library-extras-notice');
    expect(notice).toHaveTextContent('guid.hubHome.sync.extrasNotice|1');
    expect(screen.queryByRole('checkbox')).toBeNull();
    expect(screen.queryByText('guid.hubHome.sync.suggestTitle')).toBeNull();
    expect(bridge.decline).not.toHaveBeenCalled();
    expect(packageMocks.install).not.toHaveBeenCalled();

    fireEvent.click(notice.querySelector('button') as HTMLButtonElement);
    expect(screen.queryByTestId('hub-library-extras-notice')).toBeNull();
  });

  it('shows the five-app chooser for a brand-new account and remembers a skip on this device', async () => {
    bridge.snapshot.mockResolvedValue(snapshotOk({ onboarding: null }));
    packageMocks.list.mockResolvedValue(DEFAULTS.map((id) => listing(id)));

    render(<PackageRestoreOnboarding userId={USER} ready />);

    await screen.findByText('guid.hubHome.layout.firstLoginTitle');
        expect(screen.getAllByRole('radio')).toHaveLength(2);
    expect(screen.getAllByRole('checkbox')).toHaveLength(5);
    expect(screen.getAllByRole('checkbox').every(box => (box as HTMLInputElement).disabled)).toBe(true);
    expect(screen.getByTestId('setup-inventory')).toHaveTextContent('read-only');
    fireEvent.click(screen.getByText('guid.hubHome.layout.skip'));

    await waitFor(() => expect(screen.queryByText('guid.hubHome.layout.firstLoginTitle')).toBeNull());
    expect(window.localStorage.getItem(`tomni.hub.package-restore-handled.${USER}`)).toBe('1');
    expect(bridge.decline).not.toHaveBeenCalled();
  });

    it('Quick Setup downloads and enables the five available defaults after confirmation', async () => {
    bridge.snapshot.mockResolvedValue(snapshotOk({ onboarding: null }));
    packageMocks.list.mockResolvedValue(DEFAULTS.map(id => listing(id)));
    render(<PackageRestoreOnboarding userId={USER} ready />);
    await screen.findByText('guid.hubHome.layout.firstLoginTitle');
    expect(packageMocks.install).not.toHaveBeenCalled();
    fireEvent.click(screen.getByText('guid.hubHome.layout.installSelected'));
    await waitFor(() => expect(packageMocks.enable).toHaveBeenCalledTimes(5));
    expect(packageMocks.install.mock.calls.map(call => call[0])).toEqual(DEFAULTS);
    await waitFor(() => expect(window.localStorage.getItem(`tomni.hub.package-restore-handled.${USER}`)).toBe('1'));
  });

  it('Custom Setup exposes optional component actions and installs only the selected apps', async () => {
    bridge.snapshot.mockResolvedValue(snapshotOk({ onboarding: null }));
    packageMocks.list.mockResolvedValue(DEFAULTS.map(id => listing(id)));
    render(<PackageRestoreOnboarding userId={USER} ready />);
    await screen.findByText('guid.hubHome.layout.firstLoginTitle');
    fireEvent.click(screen.getAllByRole('radio')[1]);
    expect(screen.getByTestId('setup-inventory')).toHaveTextContent('optional-ai-controls');
    const boxes = screen.getAllByRole('checkbox');
    expect(boxes.every(box => !(box as HTMLInputElement).disabled)).toBe(true);
    boxes.slice(1).forEach(box => fireEvent.click(box));
    fireEvent.click(screen.getByText('guid.hubHome.layout.installSelected'));
    await waitFor(() => expect(window.localStorage.getItem(`tomni.hub.package-restore-handled.${USER}`)).toBe('1'));
    expect(packageMocks.install.mock.calls.map(call => call[0])).toEqual([DEFAULTS[0]]);
  });

  it('shows nothing when the account list cannot be read, and never treats that as a new account', async () => {
    bridge.snapshot.mockResolvedValue({ ok: false, error: 'UNAVAILABLE' });
    packageMocks.list.mockResolvedValue(DEFAULTS.map((id) => listing(id)));

    render(<PackageRestoreOnboarding userId={USER} ready />);

    await waitFor(() => expect(bridge.snapshot).toHaveBeenCalled());
    await waitFor(() => expect(packageMocks.list).toHaveBeenCalled());
    expect(screen.queryByText('guid.hubHome.layout.firstLoginTitle')).toBeNull();
    expect(screen.queryByTestId('hub-library-extras-notice')).toBeNull();
    expect(bridge.decline).not.toHaveBeenCalled();
  });

  it('reads nothing before sign-in or before the package state is ready', async () => {
    const { rerender } = render(<PackageRestoreOnboarding ready />);
    rerender(<PackageRestoreOnboarding userId={USER} ready={false} />);

    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(bridge.snapshot).not.toHaveBeenCalled();
    expect(packageMocks.list).not.toHaveBeenCalled();
  });
});
