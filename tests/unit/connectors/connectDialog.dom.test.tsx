import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ConnectorPlan, ConnectorRunState } from '@/common/packages/adapter/connectorSetup';

vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, options?: Record<string, unknown>) =>
      options === undefined ? key : `${key}|${JSON.stringify(options)}`,
  }),
}));

import { ConnectDialog } from '@/renderer/pages/hub/StoreProductDetail/connectors/ConnectDialog';
import { ConnectorSetupSection } from '@/renderer/pages/hub/StoreProductDetail/connectors/ConnectorSetupSection';

const api = vi.hoisted(() => ({
  connectCheck: vi.fn(),
  connectStart: vi.fn(),
  connectProgress: vi.fn(),
  connectCancel: vi.fn(),
}));

const PACKAGE_ID = 'com.tomni.connector.blender';
const K = 'guid.hubHome.connectors.connect.';

const plan = (over: Partial<ConnectorPlan> = {}): ConnectorPlan => ({
  planId: 'plan-12345678',
  packageId: PACKAGE_ID,
  connectionId: 'blender-mcp',
  title: 'MCP for Blender',
  blockers: [],
  runner: { command: 'uvx', found: true },
  serverPackage: 'mcp-for-blender@2.1.9',
  blender: { path: 'C:\\Program Files\\Blender Foundation\\Blender 4.2\\blender.exe', version: '4.2' },
  blenderRunning: false,
  addon: {
    version: '1.8+7a0373e',
    sha256: 'e'.repeat(64),
    folder: 'C:\\Blender\\4.2\\scripts\\addons',
    state: 'missing',
  },
  port: { number: 9876, busy: false },
  ...over,
});

const run = (over: Partial<ConnectorRunState> = {}): ConnectorRunState => ({
  runId: 'run-12345678',
  status: 'running',
  steps: [
    { id: 'check', state: 'done' },
    { id: 'download', state: 'running' },
    { id: 'install-addon', state: 'pending' },
    { id: 'enable-addon', state: 'pending' },
    { id: 'start-server', state: 'pending' },
    { id: 'verify', state: 'pending' },
  ],
  ...over,
});

beforeEach(() => {
  api.connectCheck.mockResolvedValue({ ok: true, data: plan() });
  api.connectStart.mockResolvedValue({ ok: true, data: { runId: 'run-12345678' } });
  api.connectProgress.mockResolvedValue({ ok: true, data: run({ status: 'succeeded', blenderVersion: '4.2.3' }) });
  api.connectCancel.mockResolvedValue({ ok: true, data: null });
  (window as unknown as { electronAPI: unknown }).electronAPI = { connectors: { ...api } };
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  delete (window as unknown as { electronAPI?: unknown }).electronAPI;
});

const open = (props: Partial<React.ComponentProps<typeof ConnectDialog>> = {}) =>
  render(<ConnectDialog packageId={PACKAGE_ID} connectionId='blender-mcp' onClose={vi.fn()} {...props} />);

describe('ConnectorSetupSection: Connect button', () => {
  it('opens the confirmation dialog, which only reads until Continue is pressed', async () => {
    const status = vi.fn(async () => ({
      ok: true,
      data: {
        packageId: PACKAGE_ID,
        connectionId: 'blender-mcp',
        title: 'MCP for Blender',
        command: 'uvx mcp-for-blender@2.1.9',
        fixedEnv: [],
        localPort: 9876,
        steps: [{ id: 'detect-app', state: 'todo' }],
        appCandidates: [],
        appLinked: false,
        runnerFound: true,
        addon: { path: 'source/addon/blender_mcp.py', version: '1.8', sha256: 'e'.repeat(64), check: 'ok' },
        hasCodeExecution: true,
        enabled: false,
      },
    }));
    (window as unknown as { electronAPI: unknown }).electronAPI = {
      connectors: { ...api, status, revealAddon: vi.fn() },
      packageConnections: {
        list: async () => ({ ok: true, data: [{ key: 'mcp:blender-mcp', kind: 'mcp', title: 'MCP for Blender' }] }),
      },
    };
    render(<ConnectorSetupSection packageId={PACKAGE_ID} />);
    expect(screen.queryByTestId('connector-connect-dialog')).toBeNull();
    fireEvent.click(await screen.findByTestId('connector-connect'));
    expect(await screen.findByTestId('connector-connect-dialog')).toBeTruthy();
    await screen.findByTestId('connect-plan');
    expect(api.connectCheck).toHaveBeenCalledTimes(1);
    expect(api.connectStart).not.toHaveBeenCalled();
    fireEvent.click(screen.getByTestId('connect-cancel'));
    await waitFor(() => expect(screen.queryByTestId('connector-connect-dialog')).toBeNull());
    expect(api.connectStart).not.toHaveBeenCalled();
  });
});

describe('ConnectDialog', () => {
  it('reads the environment first and changes nothing: Cancel closes without ever starting a run', async () => {
    const onClose = vi.fn();
    open({ onClose });
    const list = await screen.findByTestId('connect-plan');
    expect(api.connectCheck).toHaveBeenCalledWith({ packageId: PACKAGE_ID, connectionId: 'blender-mcp' });
    const text = list.textContent ?? '';
    expect(text).toContain('mcp-for-blender@2.1.9');
    expect(text).toContain('blender.exe');
    expect(text).toContain('9876');
    expect(text).toContain('C:\\\\Blender\\\\4.2\\\\scripts\\\\addons');
    expect(text).toContain(`${K}dialog.consent`);

    fireEvent.click(screen.getByTestId('connect-cancel'));
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(api.connectStart).not.toHaveBeenCalled();
    expect(api.connectProgress).not.toHaveBeenCalled();
    expect(api.connectCancel).not.toHaveBeenCalled();
  });

  it('Continue sends only the plan id, then shows each step and the success message', async () => {
    api.connectProgress
      .mockResolvedValueOnce({ ok: true, data: run() })
      .mockResolvedValue({ ok: true, data: run({ status: 'succeeded', blenderVersion: '4.2.3' }) });
    const onFinished = vi.fn();
    open({ onFinished });
    fireEvent.click(await screen.findByTestId('connect-continue'));
    await waitFor(() => expect(api.connectStart).toHaveBeenCalledTimes(1));
    expect(api.connectStart).toHaveBeenCalledWith({
      packageId: PACKAGE_ID,
      connectionId: 'blender-mcp',
      planId: 'plan-12345678',
    });
    const steps = await screen.findByTestId('connect-steps');
    expect(steps.textContent).toContain(`${K}step.download`);
    expect(steps.textContent).toContain(`${K}state.running`);
    await waitFor(() => expect(screen.getByRole('status').textContent).toContain(`${K}success|{"version":"4.2.3"}`), {
      timeout: 4000,
    });
    expect(onFinished).toHaveBeenCalledTimes(1);
    expect(screen.queryByTestId('connect-stop')).toBeNull();
  });

  it('shows a clear failure message for the failing step and keeps the manual fallback in it', async () => {
    api.connectProgress.mockResolvedValue({
      ok: true,
      data: run({
        status: 'failed',
        steps: [
          { id: 'check', state: 'done' },
          { id: 'download', state: 'failed' },
          { id: 'install-addon', state: 'pending' },
          { id: 'enable-addon', state: 'pending' },
          { id: 'start-server', state: 'pending' },
          { id: 'verify', state: 'pending' },
        ],
        failure: { step: 'download', code: 'download-failed' },
      }),
    });
    open();
    fireEvent.click(await screen.findByTestId('connect-continue'));
    const failure = await screen.findByTestId('connect-failure');
    expect(failure.textContent).toBe(`${K}failure.downloadFailed`);
    expect(screen.getByTestId('connect-steps').textContent).toContain(`${K}state.failed`);
    expect(screen.getByTestId('connect-close')).toBeTruthy();
  });

  it('lists blockers and keeps Continue disabled; a click starts nothing', async () => {
    api.connectCheck.mockResolvedValue({ ok: true, data: plan({ blockers: ['runner-missing', 'blender-running'] }) });
    open();
    expect((await screen.findByTestId('connect-blocker-runner-missing')).textContent).toBe(`${K}failure.runnerMissing`);
    expect(screen.getByTestId('connect-blocker-blender-running').textContent).toBe(`${K}failure.blenderRunning`);
    const button = screen.getByTestId('connect-continue') as HTMLButtonElement;
    expect(button.disabled).toBe(true);
    fireEvent.click(button);
    expect(api.connectStart).not.toHaveBeenCalled();
  });

  it('tells the person when something is already listening on the port and when the add-on is already installed', async () => {
    api.connectCheck.mockResolvedValue({
      ok: true,
      data: plan({ port: { number: 9876, busy: true }, addon: { ...plan().addon, state: 'current' } }),
    });
    open();
    const text = (await screen.findByTestId('connect-plan')).textContent ?? '';
    expect(text).toContain(`${K}dialog.portBusy`);
    expect(text).toContain(`${K}dialog.installCurrent`);
    expect(text).not.toContain(`${K}dialog.install|`);
  });

  it('shows an error when the check or the start is refused, and when the bridge is missing', async () => {
    api.connectCheck.mockResolvedValue({ ok: false, error: 'NOT_CONNECTOR' });
    const first = open();
    expect((await screen.findByRole('alert')).textContent).toContain('NOT_CONNECTOR');
    first.unmount();
    cleanup();

    api.connectCheck.mockResolvedValue({ ok: true, data: plan() });
    api.connectStart.mockResolvedValue({ ok: false, error: 'PLAN_EXPIRED' });
    open();
    fireEvent.click(await screen.findByTestId('connect-continue'));
    expect((await screen.findByRole('alert')).textContent).toContain('PLAN_EXPIRED');
    cleanup();

    (window as unknown as { electronAPI: unknown }).electronAPI = {};
    open();
    expect((await screen.findByRole('alert')).textContent).toContain('UNAVAILABLE');
  });

  it('Stop asks Main to cancel the live run by id', async () => {
    api.connectProgress.mockResolvedValue({ ok: true, data: run() });
    open();
    fireEvent.click(await screen.findByTestId('connect-continue'));
    fireEvent.click(await screen.findByTestId('connect-stop'));
    await waitFor(() => expect(api.connectCancel).toHaveBeenCalledWith({ runId: 'run-12345678' }));
  });
});
