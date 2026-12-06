import React from 'react';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => {
  const status = {
    enabled: true, running: true, port: 47821, rootPath: 'C:/workspace',
    ideMcpUrl: 'http://127.0.0.1:47821/ide/mcp',
    ideSseUrl: 'http://127.0.0.1:47821/ide/sse',
    allowDangerous: false, hasToken: true, remote: { mode: 'quick' },
    auth: { mode: 'bearer', sessionTtlMs: 21600000, toolPermissions: {}, oauthClients: [] },
    externalMode: { enabled: true, running: true, debugTokenCount: 0, mcpUrl: 'https://example.invalid/ide/mcp' },
  };
  return {
    status,
    getStatus: vi.fn(async () => status),
    openMonitor: vi.fn(async () => undefined),
    writeText: vi.fn(async (_value: string) => undefined),
    setRemoteAccess: vi.fn(async (patch: { mode: string }) => ({
      ...status, remote: { ...status.remote, ...patch },
    })),
  };
});

// Arco's imperative toast renderer needs the app-level React compatibility layer.
vi.mock('@arco-design/web-react', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@arco-design/web-react')>();
  return { ...actual, Message: { ...actual.Message, success: vi.fn(), warning: vi.fn(), error: vi.fn() } };
});

vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string, options?: { defaultValue?: string }) =>
    options?.defaultValue ?? key }),
}));
vi.mock('@/common/adapter/ipcBridge', () => ({
  dialog: { showOpen: { invoke: vi.fn() } },
  mcpService: { listServers: { invoke: vi.fn(async () => []) } },
  omniGateway: {
    getStatus: { invoke: mocks.getStatus },
    getProgress: { invoke: vi.fn(async () => undefined) },
    progress: { on: vi.fn(() => () => undefined) },
    openMonitor: { invoke: mocks.openMonitor },
    setRemoteAccess: { invoke: mocks.setRemoteAccess },
    revealToken: { invoke: vi.fn(async () => 'fixture-local') },
  },
}));

import ExternalMcpGatewaySettings from '@/renderer/pages/settings/ToolsSettings/ExternalMcpGatewaySettings';

beforeEach(() => {
  mocks.getStatus.mockResolvedValue(mocks.status);
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: mocks.writeText } });
});
afterEach(() => { cleanup(); vi.clearAllMocks(); });

const renderSettings = async () => {
  const { container } = render(<ExternalMcpGatewaySettings />);
  await waitFor(() => expect(screen.getByText('externalMcp.status.running')).toBeTruthy());
  const section = (title: string) => Array.from(container.querySelectorAll('details'))
    .find((node) => node.querySelector('summary')?.textContent?.startsWith(title))!;
  return { section, actions: within(screen.getByTestId('agent-connect-actions')), overview: within(screen.getByTestId('agent-connect-overview')) };
};

describe('Agent Connect dashboard', () => {
  it('keeps settings collapsed, opens each from dashboard shortcuts, and retains Monitor', async () => {
    const { section, actions, overview } = await renderSettings();
    for (const title of ['Connection', 'Local settings', 'Security & permissions', 'externalMcp.auth.tools.title', 'Advanced']) {
      expect(section(title).open).toBe(false);
    }
    expect(within(actions.getByRole('group', { name: 'Remote MCP URL' })).getByTestId('agent-connect-value')).toHaveTextContent('https://example.invalid/ide/mcp');
    expect(actions.getByText('externalMcp.web.rotate')).toBeTruthy();
    expect(actions.getByText('externalMcp.web.stop')).toBeTruthy();
    expect(overview.getByText('47821')).toBeTruthy();
    fireEvent.click(overview.getByText('47821'));
    expect(section('Local settings').open).toBe(true);
    expect(within(section('Local settings')).getByText('C:/workspace')).toBeTruthy();
    fireEvent.click(actions.getByText('Debug access'));
    expect(section('Advanced').open).toBe(true);
    expect(within(section('Advanced')).getByText('externalMcp.web.createDebug')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Open Monitor' }));
    await waitFor(() => expect(mocks.openMonitor).toHaveBeenCalledOnce());
    fireEvent.click(actions.getByText('Connection settings'));
    expect(section('Connection').open).toBe(true);
    fireEvent.click(within(section('Connection')).getByText('Custom Domain'));
    await waitFor(() => expect(mocks.setRemoteAccess).toHaveBeenCalledWith({ mode: 'setup' }));
    await waitFor(() => expect(screen.getByText('externalMcp.remote.setup.mcpBaseUrl')).toBeTruthy());
    expect(within(actions.getByRole('group', { name: 'Remote MCP URL' })).getByTestId('agent-connect-value')).toHaveTextContent('No remote URL yet');
    expect(actions.getByRole('button', { name: 'Copy remote MCP JSON' })).toHaveProperty('disabled', true);
    expect(actions.getByRole('button', { name: 'Copy local MCP JSON' })).toHaveProperty('disabled', false);
  });

  it('copies the selected Quick URL and matching remote JSON without leaking local credentials', async () => {
    const { actions } = await renderSettings();
    fireEvent.click(actions.getByLabelText('Copy remote URL'));
    await waitFor(() => expect(mocks.writeText).toHaveBeenCalledWith('https://example.invalid/ide/mcp'));
    fireEvent.click(actions.getByText('Copy remote MCP JSON'));
    await waitFor(() => expect(mocks.writeText.mock.calls.length).toBe(2));
    expect(JSON.parse(mocks.writeText.mock.calls[1][0]).mcpServers['tomny-omni-ide']).toEqual({
      transport: 'http', url: 'https://example.invalid/ide/mcp', headers: { Authorization: 'Bearer <PASTE_TOKEN>' },
    });
    expect(actions.getByRole('button', { name: 'Copy web session token' })).toHaveProperty('disabled', true);
        expect(actions.queryByText('Copy local token')).toBeNull();
    expect(actions.queryByText('Tomny Cloud')).toBeNull();
    expect(screen.getByText('Tomny Cloud')).toBeTruthy();
  });

  it('uses the saved Setup URL with No Auth, not the previous Quick URL', async () => {
    mocks.getStatus.mockResolvedValue({
      ...mocks.status,
      remote: { mode: 'setup', stableMcpBaseUrl: 'https://setup.invalid' },
      auth: { ...mocks.status.auth, mode: 'none' },
    } as typeof mocks.status);
    const { actions } = await renderSettings();
    expect(within(actions.getByRole('group', { name: 'Remote MCP URL' })).getByTestId('agent-connect-value')).toHaveTextContent('https://setup.invalid/ide/mcp');
    expect(actions.getByText('Saved public URL (reachability not verified)')).toBeTruthy();
    expect(actions.queryByText('Copy web session token')).toBeNull();
    expect(actions.getByRole('button', { name: 'Debug access' })).toHaveProperty('disabled', true);
    fireEvent.click(actions.getByText('Copy remote MCP JSON'));
    await waitFor(() => expect(mocks.writeText).toHaveBeenCalledOnce());
    expect(JSON.parse(mocks.writeText.mock.calls[0][0]).mcpServers['tomny-omni-ide']).toEqual({
      transport: 'http', url: 'https://setup.invalid/ide/mcp',
    });
  });

    it('renders system values as text, preserves real editable fields, and masks local credentials', async () => {
    const { section, actions, overview } = await renderSettings();
    expect(actions.queryByRole('textbox')).toBeNull();
    fireEvent.click(overview.getByText('47821'));
    const local = within(section('Local settings'));
    const folder = local.getByRole('group', { name: 'externalMcp.rootPath.label' });
    expect(within(folder).getByText('C:/workspace')).toBeTruthy();
    expect(within(folder).getByRole('button', { name: 'externalMcp.rootPath.pick' })).toBeEnabled();
    const credential = within(local.getByRole('group', { name: 'externalMcp.token.label' }));
    expect(credential.getByTestId('agent-connect-value')).toHaveTextContent('••••••••');
    expect(credential.queryByText('fixture-local')).toBeNull();
    fireEvent.click(credential.getByRole('button', { name: 'externalMcp.token.reveal' }));
    await waitFor(() => expect(credential.getByTestId('agent-connect-value')).toHaveTextContent('fixture-local'));
    fireEvent.click(credential.getByRole('button', { name: 'externalMcp.token.hide' }));
    expect(credential.queryByText('fixture-local')).toBeNull();
    const port = local.getByLabelText('externalMcp.port') as HTMLInputElement;
    expect(port.readOnly).toBe(false);
    expect(port.disabled).toBe(false);
    for (const display of screen.getAllByTestId('agent-connect-display')) {
      expect(display.querySelector('input, textarea, [contenteditable="true"]')).toBeNull();
    }
    fireEvent.click(actions.getByText('Connection settings'));
    fireEvent.click(within(section('Connection')).getByText('Custom Domain'));
    await waitFor(() => expect(screen.getByLabelText('externalMcp.remote.setup.mcpBaseUrl')).toBeTruthy());
    const domain = screen.getByLabelText('externalMcp.remote.setup.mcpBaseUrl') as HTMLInputElement;
    const webui = screen.getByLabelText('externalMcp.remote.setup.webuiBaseUrl') as HTMLInputElement;
    expect(domain.readOnly).toBe(false);
    expect(webui.readOnly).toBe(false);
    fireEvent.change(domain, { target: { value: 'https://new.example.invalid' } });
    fireEvent.change(webui, { target: { value: 'https://web.example.invalid' } });
    expect(domain).toHaveValue('https://new.example.invalid');
    expect(webui).toHaveValue('https://web.example.invalid');
  });

  it('retains the tool permission table in its own searchable section', async () => {
    const { section } = await renderSettings();
    const tools = section('externalMcp.auth.tools.title');
    tools.open = true;
    const search = within(tools).getByLabelText('Search tools');
    expect(within(tools).getAllByRole('row').length).toBeGreaterThan(1);
    fireEvent.change(search, { target: { value: 'nonexistent-tool-xyz-123' } });
    await waitFor(() => expect(tools.querySelectorAll('tbody tr').length).toBeLessThanOrEqual(1));
    fireEvent.change(search, { target: { value: '' } });
    await waitFor(() => expect(within(tools).getAllByRole('row').length).toBeGreaterThan(1));
  });
});
