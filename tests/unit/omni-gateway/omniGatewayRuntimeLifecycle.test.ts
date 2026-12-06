import { afterEach, describe, expect, it, vi } from 'vitest';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';

const tunnel = vi.hoisted(() => {
  let url: string | null = null;
  let sequence = 0;
  return {
    start: vi.fn(async () => {
      url = 'https://fixture-' + (++sequence) + '.trycloudflare.com';
      return { ok: true as const, url };
    }),
    stop: vi.fn(() => { url = null; }),
    getUrl: () => url,
  };
});
vi.mock('@/process/omni-gateway/omniGatewayTunnel', () => ({
  startOmniTunnel: tunnel.start,
  stopOmniTunnel: tunnel.stop,
  getOmniTunnelUrl: tunnel.getUrl,
}));
vi.mock('@/process/omni-gateway/omniSessionMonitor', () => ({
  publishOmniSessionMonitor: () => async () => undefined,
}));
vi.mock('@/process/omni-gateway/omniWorkflowBridge', () => ({
  closeOmniWorkflowContexts: async () => undefined,
}));
vi.mock('@/process/omni-gateway/omniGatewayProfile', () => ({
  buildOmniIdeServer: () => new McpServer({ name: 'lifecycle-test', version: '1.0.0' }),
}));
vi.mock('@/process/omni-gateway/omniGatewayDebugBridge', () => ({
  createOmniDebugBridge: () => ({ handle: async () => undefined }),
}));
vi.mock('@/process/omni-gateway/auth/omniGatewayOAuth', () => ({
  createOmniOAuthHandler: () => ({ tryHandle: async () => false }),
}));
import { createOmniGatewayRuntime, type OmniGatewayRuntimeDeps } from '@/process/omni-gateway/omniGatewayRuntime';

let active: ReturnType<typeof createOmniGatewayRuntime> | undefined;
afterEach(async () => {
  await active?.stop();
  active = undefined;
  tunnel.stop();
  vi.clearAllMocks();
});

describe('Agent Connect Quick lifecycle', () => {
  it('keeps a live Quick URL and the bound listener across same-port config changes', async () => {
    const deps = {
      loadSecurityState: async () => ({ sessionTtlMs: 3600000, authMode: 'bearer', toolPermissions: {} }),
      oauth: () => ({ validateAccessToken: async () => undefined }),
      buildIdeDeps: () => ({}),
    } as unknown as OmniGatewayRuntimeDeps;
    active = createOmniGatewayRuntime(deps);
    const cfg = { port: 0, rootPath: process.cwd(), allowDangerous: false,
      externalMode: { enabled: true }, remote: { mode: 'quick' as const } };
    await active.start(cfg, 'fixture-local-credential');
    const first = active.snapshot();
    expect(first.liveExternal?.tunnelUrl).toBeTruthy();
    const port = first.live!.host.port;
    const before = tunnel.start.mock.calls.length;
    const stops = tunnel.stop.mock.calls.length;
    await active.start({ ...cfg, port, allowDangerous: true }, 'fixture-local-credential');
    const second = active.snapshot();
    expect(second.live?.host).toBe(first.live?.host);
    expect(second.liveExternal?.tunnelUrl).toBe(first.liveExternal?.tunnelUrl);
    expect(second.live?.tokenStore).toBe(first.live?.tokenStore);
    expect(tunnel.start).toHaveBeenCalledTimes(before);
    expect(tunnel.stop).toHaveBeenCalledTimes(stops);
    await active.startExternalAccess();
    expect(active.snapshot().liveExternal?.tunnelUrl).not.toBe(first.liveExternal?.tunnelUrl);
    await active.start({ ...cfg, port, remote: { mode: 'setup', stableMcpBaseUrl: 'https://custom.invalid' } }, 'fixture-local-credential');
    expect(active.snapshot().liveExternal).toBeUndefined();
    expect(active.snapshot().live?.host.port).toBe(port);
  });
});
