import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PackageServicesActive } from '@/renderer/pages/guid/HubHome/services/PackageServicesActive';

const mock = vi.hoisted(() => ({
  t: (key: string, options?: { name?: string }) => (options?.name ? `${key}:${options.name}` : key),
  servicesList: vi.fn(),
  servicesStop: vi.fn(),
  servicesLogs: vi.fn(),
}));
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: mock.t }) }));

const pkg = 'user.local.demo';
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
  mock.servicesList.mockReset().mockResolvedValue({ ok: true, data: [] });
  mock.servicesStop.mockReset().mockResolvedValue({ ok: true, data: [] });
  mock.servicesLogs.mockReset().mockResolvedValue({
    ok: true,
    data: [{ stream: 'stdout', text: 'listening on 4201', at: 1 }],
  });
  vi.stubGlobal('electronAPI', { packageConnections: mock });
});
afterEach(() => vi.unstubAllGlobals());

describe('S17 sidebar Active services', () => {
  it('lists running services with a state, shows a log on demand, and stops one', async () => {
    const failed = entry({ connectionId: 'site', kind: 'launcher', title: 'Site', state: 'error', error: 'It stopped.' });
    mock.servicesList.mockResolvedValue({ ok: true, data: [entry(), failed] });
    render(<PackageServicesActive />);
    const bot = await screen.findByTestId(`hub-active-service-service:${pkg}:bot`);
    expect(bot.closest('[data-hub-status]')).toHaveAttribute('data-hub-status', 'idle');
    const site = screen.getByTestId(`hub-active-service-launcher:${pkg}:site`);
    expect(site.closest('[data-hub-status]')).toHaveAttribute('data-hub-status', 'error');

    fireEvent.click(bot);
    expect(await screen.findByTestId('service-log-bot')).toHaveTextContent('listening on 4201');

    fireEvent.click(screen.getByTestId(`hub-active-service-stop-launcher:${pkg}:site`));
    await waitFor(() =>
      expect(mock.servicesStop).toHaveBeenCalledWith({ packageId: pkg, connectionId: 'site', kind: 'launcher' })
    );
  });

  it('draws nothing, and shows no error, when there are no services or the read fails', async () => {
    const { container, rerender } = render(<PackageServicesActive />);
    await waitFor(() => expect(mock.servicesList).toHaveBeenCalled());
    expect(container).toBeEmptyDOMElement();

    mock.servicesList.mockRejectedValue(new Error('ipc down'));
    rerender(<PackageServicesActive key='again' />);
    await waitFor(() => expect(mock.servicesList.mock.calls.length).toBeGreaterThan(1));
    expect(container).toBeEmptyDOMElement();
  });
});
