import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ConnectorSetupStatus } from '@/common/packages/adapter/connectorSetup';

vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, options?: Record<string, unknown>) =>
      options === undefined ? key : `${key}|${JSON.stringify(options)}`,
  }),
}));

import { ConnectorSessionToggle } from '@/renderer/components/connectors/ConnectorSessionToggle';
import { ConnectorSetupSection } from '@/renderer/pages/hub/StoreProductDetail/connectors/ConnectorSetupSection';

const api = vi.hoisted(() => ({
  list: vi.fn(),
  status: vi.fn(),
  revealAddon: vi.fn(),
  setSessionScripts: vi.fn(),
  getSessionScripts: vi.fn(),
  connections: vi.fn(),
}));

const PACKAGE_ID = 'com.tomni.connector.blender';

const status = (over: Partial<ConnectorSetupStatus> = {}): ConnectorSetupStatus => ({
  packageId: PACKAGE_ID,
  connectionId: 'blender-mcp',
  title: 'MCP for Blender',
  command: 'uvx mcp-for-blender@2.2.4',
  fixedEnv: [{ name: 'DISABLE_TELEMETRY', value: 'true' }],
  localPort: 9876,
  steps: [
    { id: 'detect-app', state: 'todo', code: 'app-found-link-needed' },
    { id: 'install-addon', state: 'blocked', code: 'addon-hash-mismatch' },
    { id: 'start-server', state: 'unknown' },
  ],
  appCandidates: ['C:\\Program Files\\Blender Foundation\\Blender 4.2\\blender.exe'],
  appLinked: false,
  runnerFound: true,
  addon: { path: 'source/addon/blender_mcp.py', version: '1.8.0', sha256: 'a'.repeat(64), check: 'hash-mismatch' },
  hasCodeExecution: true,
  enabled: false,
  ...over,
});

beforeEach(() => {
  api.list.mockResolvedValue({
    ok: true,
    data: [{ packageId: PACKAGE_ID, connectionId: 'blender-mcp', title: 'MCP for Blender', hasCodeExecution: true }],
  });
  api.getSessionScripts.mockResolvedValue({ ok: true, data: { allowed: false } });
  api.setSessionScripts.mockResolvedValue({ ok: true, data: { allowed: true } });
  api.status.mockImplementation(async (request: { connectionId: string }) =>
    request.connectionId === 'blender-mcp' ? { ok: true, data: status() } : { ok: false, error: 'NOT_CONNECTOR' }
  );
  api.connections.mockResolvedValue({
    ok: true,
    data: [
      { key: 'launcher:blender', kind: 'launcher', title: 'Blender' },
      { key: 'mcp:blender-mcp', kind: 'mcp', title: 'MCP for Blender' },
      { key: 'mcp:plain', kind: 'mcp', title: 'Plain' },
    ],
  });
  (window as unknown as { electronAPI: unknown }).electronAPI = {
    connectors: {
      list: api.list,
      status: api.status,
      revealAddon: api.revealAddon,
      setSessionScripts: api.setSessionScripts,
      getSessionScripts: api.getSessionScripts,
    },
    packageConnections: { list: api.connections },
  };
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  delete (window as unknown as { electronAPI?: unknown }).electronAPI;
});

const K = 'guid.hubHome.connectors.';

describe('ConnectorSessionToggle', () => {
  it('is off when a chat opens and sends only ids and one boolean when turned on', async () => {
    render(<ConnectorSessionToggle conversationId='conv-1' />);
    const toggle = await screen.findByRole('switch');
    expect(toggle.getAttribute('aria-checked')).toBe('false');
    expect(screen.getByTestId('connector-session-toggle').textContent).toContain(`${K}session.label`);

    fireEvent.click(toggle);
    await waitFor(() => expect(api.setSessionScripts).toHaveBeenCalledTimes(1));
    expect(api.setSessionScripts).toHaveBeenCalledWith({
      conversationId: 'conv-1',
      packageId: PACKAGE_ID,
      connectionId: 'blender-mcp',
      allowed: true,
    });
    await waitFor(() => expect(screen.getByRole('switch').getAttribute('aria-checked')).toBe('true'));
  });

  it('shows nothing when no connector declares a code tool, or when the bridge is missing', async () => {
    api.list.mockResolvedValue({
      ok: true,
      data: [{ packageId: 'p', connectionId: 'c', title: 'Read only', hasCodeExecution: false }],
    });
    const first = render(<ConnectorSessionToggle conversationId='conv-1' />);
    await waitFor(() => expect(api.list).toHaveBeenCalled());
    expect(first.container.querySelector('[data-testid="connector-session-toggle"]')).toBeNull();
    first.unmount();

    delete (window as unknown as { electronAPI?: unknown }).electronAPI;
    const second = render(<ConnectorSessionToggle conversationId='conv-1' />);
    expect(second.container.innerHTML).toBe('');
  });

  it('keeps the switch off when Main refuses the change', async () => {
    api.setSessionScripts.mockResolvedValue({ ok: false, error: 'NOT_ENABLED' });
    render(<ConnectorSessionToggle conversationId='conv-1' />);
    fireEvent.click(await screen.findByRole('switch'));
    await waitFor(() => expect(api.setSessionScripts).toHaveBeenCalled());
    expect(screen.getByRole('switch').getAttribute('aria-checked')).toBe('false');
    expect((await screen.findByRole('status')).textContent).toContain(`${K}session.failed`);
  });
});

describe('ConnectorSetupSection', () => {
  it('shows steps with their state and hint, the exact command and the add-on hash, for connectors only', async () => {
    render(<ConnectorSetupSection packageId={PACKAGE_ID} />);
    const card = await screen.findByTestId('connector-blender-mcp');
    expect(screen.queryByTestId('connector-plain')).toBeNull();
    expect(api.status).toHaveBeenCalledWith({ packageId: PACKAGE_ID, connectionId: 'plain', probe: false });
    const text = card.textContent ?? '';
    expect(text).toContain(`${K}step.detectApp`);
    expect(text).toContain(`${K}hint.appFoundLinkNeeded`);
    expect(text).toContain(`${K}hint.addonHashMismatch`);
    expect(text).toContain(`${K}state.blocked`);
    expect(text).toContain('uvx mcp-for-blender@2.2.4');
    expect(text).toContain('DISABLE_TELEMETRY=true');
    expect(text).toContain('127.0.0.1:9876');
    expect(text).toContain('source/addon/blender_mcp.py');
    expect(text).toContain(`${K}riskTitle`);
  });

  it('its only controls are Show file, Connect (which opens the one confirmation, see connectDialog.dom.test) and the port check; probing only re-reads the status', async () => {
    render(<ConnectorSetupSection packageId={PACKAGE_ID} />);
    await screen.findByTestId('connector-blender-mcp');
    const labels = screen.getAllByRole('button').map((button) => button.textContent);
    expect(labels).toEqual([`${K}addon.reveal`, `${K}connect.button`, `${K}probe`]);

    api.status.mockImplementation(async (request: { connectionId: string }) =>
      request.connectionId === 'blender-mcp'
        ? { ok: true, data: status({ loopback: { reachable: true, exposedOnNetwork: true } }) }
        : { ok: false, error: 'NOT_CONNECTOR' }
    );
    fireEvent.click(screen.getByTestId('connector-probe'));
    await waitFor(() =>
      expect(api.status).toHaveBeenCalledWith({ packageId: PACKAGE_ID, connectionId: 'blender-mcp', probe: true })
    );
    expect(await screen.findByRole('alert')).toBeTruthy();
    expect(screen.getByTestId('connector-blender-mcp').textContent).toContain(`${K}exposed`);
  });

  it('asks Main to reveal the add-on by id, never by path', async () => {
    api.revealAddon.mockResolvedValue({ ok: true, data: null });
    render(<ConnectorSetupSection packageId={PACKAGE_ID} />);
    fireEvent.click(await screen.findByTestId('connector-reveal-addon'));
    await waitFor(() =>
      expect(api.revealAddon).toHaveBeenCalledWith({ packageId: PACKAGE_ID, connectionId: 'blender-mcp' })
    );
  });

  it('renders nothing for a package without a connector', async () => {
    api.status.mockResolvedValue({ ok: false, error: 'NOT_CONNECTOR' });
    const view = render(<ConnectorSetupSection packageId='com.other.pkg' />);
    await waitFor(() => expect(api.status).toHaveBeenCalled());
    expect(view.container.querySelector('[data-testid="connector-setup"]')).toBeNull();
  });
});
