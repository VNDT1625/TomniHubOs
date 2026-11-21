import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PackageConnectionsSection } from '@/renderer/pages/hub/StoreProductDetail/connections/PackageConnectionsSection';

const mock = vi.hoisted(() => ({
  t: (key: string, options?: { name?: string }) => (options?.name ? `${key}:${options.name}` : key),
  list: vi.fn(),
  servicesList: vi.fn(),
  servicesStart: vi.fn(),
  servicesStop: vi.fn(),
  servicesLogs: vi.fn(),
}));
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: mock.t }) }));

const pkg = 'user.local.demo';
const K = 'guid.hubHome.connections.';
const row = (key: string, kind: string, extra: Record<string, unknown> = {}) => ({
  key,
  kind,
  title: `Title ${key}`,
  status: 'on',
  enabled: true,
  runsCode: true,
  ...extra,
});
const entry = (extra: Record<string, unknown> = {}) => ({
  packageId: pkg,
  connectionId: 'bot',
  kind: 'service',
  title: 'Discord bot',
  state: 'running',
  programs: [{ id: 'bot', state: 'ready' }],
  ...extra,
});

beforeEach(() => {
  mock.list.mockReset().mockResolvedValue({ ok: true, data: [] });
  mock.servicesList.mockReset().mockResolvedValue({ ok: true, data: [] });
  mock.servicesStart.mockReset().mockResolvedValue({ ok: true, data: [entry()] });
  mock.servicesStop.mockReset().mockResolvedValue({ ok: true, data: [] });
  mock.servicesLogs.mockReset().mockResolvedValue({
    ok: true,
    data: [{ stream: 'stdout', text: 'listening on 4201', at: 1 }],
  });
  vi.stubGlobal('electronAPI', { packageConnections: mock });
});
afterEach(() => vi.unstubAllGlobals());

const asked = (connectionId: string, kind: string) => ({ packageId: pkg, connectionId, kind });
/** A group opens by itself only when something needs attention; the person opens the others. */
const openGroup = async (kind: string): Promise<void> => {
  fireEvent.click(within(await screen.findByTestId(`package-group-${kind}`)).getByRole('button'));
};

describe('S4 service controls on the package page', () => {
  it('starts only on the press, then shows Stop and a log that is read from Main', async () => {
    mock.list.mockResolvedValue({ ok: true, data: [row('service:bot', 'service')] });
    render(<PackageConnectionsSection packageId={pkg} />);
    await openGroup('service');
    const controls = await screen.findByTestId('service-controls-service:bot');
    expect(mock.servicesStart).not.toHaveBeenCalled();
    expect(controls).toHaveTextContent(K + 'serviceState.stopped');

    mock.servicesList.mockResolvedValue({ ok: true, data: [entry()] });
    fireEvent.click(screen.getByRole('button', { name: K + 'serviceStart' }));
    await waitFor(() => expect(mock.servicesStart).toHaveBeenCalledWith(asked('bot', 'service')));
    await waitFor(() =>
      expect(screen.getByTestId('service-state-service:bot')).toHaveTextContent(K + 'serviceState.running')
    );
    expect(screen.queryByRole('button', { name: K + 'serviceStart' })).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: K + 'serviceLogs' }));
    expect(await screen.findByTestId('service-log-bot')).toHaveTextContent('listening on 4201');
    expect(mock.servicesLogs).toHaveBeenCalledWith({ ...asked('bot', 'service'), serviceId: 'bot' });

    mock.servicesList.mockResolvedValue({ ok: true, data: [] });
    fireEvent.click(screen.getByRole('button', { name: K + 'serviceStop' }));
    await waitFor(() => expect(mock.servicesStop).toHaveBeenCalledWith(asked('bot', 'service')));
    await waitFor(() =>
      expect(screen.getByTestId('service-state-service:bot')).toHaveTextContent(K + 'serviceState.stopped')
    );
  });

  it('offers no Start for a connection that is off, and says to turn it on first', async () => {
    mock.list.mockResolvedValue({ ok: true, data: [row('service:bot', 'service', { enabled: false, status: 'off' })] });
    render(<PackageConnectionsSection packageId={pkg} />);
    await openGroup('service');
    expect(await screen.findByText(K + 'serviceTurnOnFirst')).toBeTruthy();
    expect(screen.queryByRole('button', { name: K + 'serviceStart' })).toBeNull();
  });

  it('runs a source or compose launcher like a service, and keeps Open for an installed app only', async () => {
    mock.list.mockResolvedValue({
      ok: true,
      data: [
        row('launcher:stack', 'launcher', { launch: 'compose' }),
        row('launcher:site', 'launcher', { launch: 'source' }),
        row('launcher:app', 'launcher', { launch: 'installed' }),
      ],
    });
    render(<PackageConnectionsSection packageId={pkg} />);
    await openGroup('launcher');
    const stack = await screen.findByTestId('service-controls-launcher:stack');
    expect(screen.getByTestId('service-controls-launcher:site')).toBeTruthy();
    expect(screen.queryByTestId('service-controls-launcher:app')).toBeNull();
    expect(screen.getAllByRole('button', { name: K + 'openApp' })).toHaveLength(1);

    fireEvent.click(within(stack).getByRole('button', { name: K + 'serviceStart' }));
    await waitFor(() => expect(mock.servicesStart).toHaveBeenCalledWith(asked('stack', 'launcher')));
  });

  it('words an unsupported start (Docker missing) instead of failing silently', async () => {
    mock.servicesStart.mockResolvedValue({ ok: false, error: 'UNSUPPORTED' });
    mock.list.mockResolvedValue({ ok: true, data: [row('launcher:stack', 'launcher', { launch: 'compose' })] });
    render(<PackageConnectionsSection packageId={pkg} />);
    await openGroup('launcher');
    fireEvent.click(await screen.findByRole('button', { name: K + 'serviceStart' }));
    expect(await screen.findByText(K + 'serviceUnsupported')).toBeTruthy();
  });
});
