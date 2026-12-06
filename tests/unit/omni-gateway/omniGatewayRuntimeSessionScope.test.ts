import { afterEach, describe, expect, it, vi } from 'vitest';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { createOmniGatewayRuntime, type OmniGatewayRuntimeDeps } from '@/process/omni-gateway/omniGatewayRuntime';
import type { OmniAuthMode } from '@/process/omni-gateway/auth/authTypes';

vi.mock('@/process/omni-gateway/omniSessionMonitor', () => ({
  publishOmniSessionMonitor: () => async () => undefined,
}));
vi.mock('@/process/omni-gateway/omniWorkflowBridge', () => ({
  closeOmniWorkflowContexts: async () => undefined,
  registerOmniWorkflowTools: () => undefined,
}));
vi.mock('@/process/omni-gateway/omniGatewayDebugBridge', () => ({
  createOmniDebugBridge: () => ({ handle: async () => undefined }),
}));
vi.mock('@/process/omni-gateway/auth/omniGatewayOAuth', () => ({
  createOmniOAuthHandler: () => ({ tryHandle: async () => false }),
}));

let active: ReturnType<typeof createOmniGatewayRuntime> | undefined;
const clients: Client[] = [];

afterEach(async () => {
  await Promise.allSettled(clients.splice(0).map((client) => client.close()));
  await active?.stop();
  active = undefined;
  vi.clearAllMocks();
});

const connectMcp = async (url: string, bearer?: string): Promise<Client> => {
  const client = new Client({ name: 'test-http-client', version: '1.0.0' });
  const transport = new StreamableHTTPClientTransport(new URL(url), {
    ...(bearer ? { requestInit: { headers: { authorization: `Bearer ${bearer}` } } } : {}),
  });
  await client.connect(transport);
  clients.push(client);
  return client;
};

const textOf = (res: unknown): string => {
  const content = (res as { content?: Array<{ text?: string }> }).content ?? [];
  return content.map((part) => part.text ?? '').join('\n');
};

const startRuntime = async (authMode: OmniAuthMode) => {
  const tokens: Record<string, string> = {
    'oauth-a-1': 'client-a',
    'oauth-a-2': 'client-a',
    'oauth-b-1': 'client-b',
  };
  const deps = {
    loadSecurityState: async () => ({ sessionTtlMs: 3600000, authMode, toolPermissions: {} }),
    oauth: () => ({
      validateAccessToken: async (presented: string) =>
        tokens[presented] ? { clientId: tokens[presented] } : undefined,
      getClient: async (clientId: string) => ({ clientId }),
    }),
    buildCapabilityBridge: () => ({
      list: async () => [],
      call: async () => ({ content: [{ type: 'text' as const, text: 'ok' }] }),
      close: async () => undefined,
    }),
    buildIdeDeps: () => ({
      ide: {
        readFile: vi.fn(),
        writeFile: vi.fn(),
        search: vi.fn(),
        glob: vi.fn(),
        listDir: vi.fn(),
        stat: vi.fn(),
        mkdir: vi.fn(),
        remove: vi.fn(),
        rename: vi.fn(),
        copy: vi.fn(),
        runCommand: vi.fn(),
      },
    }),
  } as unknown as OmniGatewayRuntimeDeps;
  active = createOmniGatewayRuntime(deps);
  await active.start({ port: 0, rootPath: process.cwd(), allowDangerous: false }, 'local-secret');
  return active.snapshot().live!;
};

describe('OmniGatewayRuntime HTTP session scoping', () => {
  it('preserves sessionId across Streamable HTTP reconnects and token refresh in OAuth mode while isolating other OAuth clients', async () => {
    const live = await startRuntime('oauth');
    const c1 = await connectMcp(live.host.ideMcpUrl, 'oauth-a-1');
    const boot = await c1.callTool({ name: 'omni_bootstrap_session', arguments: { clientName: 'ChatGPT', chatName: 'Session test' } });
    const { sessionId } = JSON.parse(textOf(boot)) as { sessionId: string };
    expect(sessionId).toMatch(/^omni-/);

    const c2 = await connectMcp(live.host.ideMcpUrl, 'oauth-a-2');
    const ctx = await c2.callTool({ name: 'omni_get_project_context', arguments: { sessionId } });
    expect((ctx as { isError?: boolean }).isError).not.toBe(true);
    const groups = await c2.callTool({ name: 'omni_capability_groups', arguments: { sessionId } });
    expect((groups as { isError?: boolean }).isError).not.toBe(true);

    const other = await connectMcp(live.host.ideMcpUrl, 'oauth-b-1');
    const stolenCtx = await other.callTool({ name: 'omni_get_project_context', arguments: { sessionId } });
    expect((stolenCtx as { isError?: boolean }).isError).toBe(true);
    expect(textOf(stolenCtx)).toContain('Unknown or expired sessionId');
    const stolenGroups = await other.callTool({ name: 'omni_capability_groups', arguments: { sessionId } });
    expect((stolenGroups as { isError?: boolean }).isError).toBe(true);
    expect(textOf(stolenGroups)).toContain('CAPABILITY_ACCESS_DENIED');
  });

  it('preserves sessionId across Streamable HTTP reconnects in Bearer mode while isolating local clients', async () => {
    const live = await startRuntime('bearer');
    const externalToken = live.tokenStore.mintExternalToken(60_000).token;

    const c1 = await connectMcp(live.host.ideMcpUrl, externalToken);
    const boot = await c1.callTool({ name: 'omni_bootstrap_session', arguments: { clientName: 'ChatGPT', chatName: 'Bearer test' } });
    const { sessionId } = JSON.parse(textOf(boot)) as { sessionId: string };

    const c2 = await connectMcp(live.host.ideMcpUrl, externalToken);
    const ctx = await c2.callTool({ name: 'omni_get_project_context', arguments: { sessionId } });
    expect((ctx as { isError?: boolean }).isError).not.toBe(true);
    const groups = await c2.callTool({ name: 'omni_capability_groups', arguments: { sessionId } });
    expect((groups as { isError?: boolean }).isError).not.toBe(true);

    const local = await connectMcp(live.host.ideMcpUrl, 'local-secret');
    const crossCtx = await local.callTool({ name: 'omni_get_project_context', arguments: { sessionId } });
    expect((crossCtx as { isError?: boolean }).isError).toBe(true);
  });

  it('preserves sessionId across Streamable HTTP reconnects in No Auth mode while keeping capabilities denied', async () => {
    const live = await startRuntime('none');

    const c1 = await connectMcp(live.host.ideMcpUrl);
    const boot = await c1.callTool({ name: 'omni_bootstrap_session', arguments: { clientName: 'ChatGPT', chatName: 'NoAuth test' } });
    const { sessionId } = JSON.parse(textOf(boot)) as { sessionId: string };

    const c2 = await connectMcp(live.host.ideMcpUrl);
    const ctx = await c2.callTool({ name: 'omni_get_project_context', arguments: { sessionId } });
    expect((ctx as { isError?: boolean }).isError).not.toBe(true);

    const groups = await c2.callTool({ name: 'omni_capability_groups', arguments: { sessionId } });
    expect((groups as { isError?: boolean }).isError).toBe(true);
    expect(textOf(groups)).toContain('CAPABILITY_ACCESS_DENIED');
  });
});
