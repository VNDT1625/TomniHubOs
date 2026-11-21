import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, useLocation } from 'react-router-dom';
import type { PackageListing } from '@/common/packages';
import { PackageRealtimeWidgets } from '../../../packages/desktop/src/renderer/pages/realtime/widgets/PackageRealtimeWidgets';

const mocks = vi.hoisted(() => ({
  list: vi.fn<() => Promise<PackageListing[]>>(),
  listener: undefined as undefined | (() => void),
}));
vi.mock('@/renderer/pages/hub/packageClient', () => ({
  packageClient: {
    list: mocks.list,
    onContributionsChanged: (handler: () => void) => {
      mocks.listener = handler;
      return () => {
        mocks.listener = undefined;
      };
    },
  },
}));
vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));
const packageListing = (overrides: Record<string, unknown> = {}): PackageListing => {
  const manifest = {
    id: 'com.acme.realtime',
    version: '1.0.0',
    contributions: { version: 1, realtimeWidgets: [{ id: 'weather-card', title: 'Weather Lens', source: 'weather' }] },
    artifact: {},
  };
  return {
    state: 'installed',
    enabled: true,
    compatible: true,
    manifest,
    installedManifest: manifest,
    installedVersion: manifest.version,
    installedTrust: 'signed-store',
    installedPublicationReview: {},
    revoked: false,
    ...overrides,
  } as unknown as PackageListing;
};
const Location = () => (
  <output data-testid='route'>
    {useLocation().pathname}
    {useLocation().search}
  </output>
);

beforeEach(() => {
  window.localStorage.clear();
  mocks.list.mockReset();
  mocks.list.mockResolvedValue([packageListing()]);
  vi.stubGlobal('electronAPI', {
    realtimeContent: { read: vi.fn(async () => ({ ok: false, code: 'UNAVAILABLE' })) },
  });
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('Realtime Store package widgets', () => {
  it('offers only active signed package contributions and routes into the existing central focus', async () => {
    render(
      <MemoryRouter initialEntries={['/realtime']}>
        <PackageRealtimeWidgets editing city='hanoi' />
        <Location />
      </MemoryRouter>
    );
    fireEvent.click(await screen.findByRole('button', { name: /news.hub.custom.add Weather Lens/ }));
    expect(screen.getByTestId('package-realtime-widget-com.acme.realtime/weather-card')).toBeTruthy();
    expect(window.localStorage.getItem('tomni.realtime.packageWidgets.v1')).toContain('com.acme.realtime/weather-card');
    await waitFor(() => expect(window.electronAPI?.realtimeContent?.read).toHaveBeenCalled());
    fireEvent.click(screen.getByRole('button', { name: /Weather Lens/ }));
    expect(screen.getByTestId('route').textContent).toBe('/realtime?view=weather');
  });
  it('removes the previously selected card immediately after the installed package becomes revoked', async () => {
    render(
      <MemoryRouter>
        <PackageRealtimeWidgets editing city='hanoi' />
      </MemoryRouter>
    );
    fireEvent.click(await screen.findByRole('button', { name: /news.hub.custom.add Weather Lens/ }));
    expect(screen.getByTestId('package-realtime-widget-com.acme.realtime/weather-card')).toBeTruthy();
    mocks.list.mockResolvedValue([packageListing({ revoked: true })]);
    mocks.listener?.();
    await waitFor(() => {
      expect(screen.queryByTestId('package-realtime-widget-com.acme.realtime/weather-card')).toBeNull();
    });
  });
});
