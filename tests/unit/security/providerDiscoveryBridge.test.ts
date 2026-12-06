import { describe, expect, it, vi } from 'vitest';
import http from 'node:http';
import {
  assertProviderDiscoveryDestination,
  registerProviderDiscoveryBridge,
  createPinnedProviderDiscoveryFetch,
} from '@/process/services/security/providerDiscovery/providerDiscoveryBridge';

type Handler = (event: unknown, payload: unknown) => Promise<unknown>;

const registeredBridge = (options?: {
  trusted?: boolean;
  authenticated?: boolean;
  provider?: { id: string; api_key: string; base_url: string };
}) => {
  const handlers = new Map<string, Handler>();
  const get = vi.fn().mockResolvedValue(options?.provider);
  const fetchModels = vi.fn().mockResolvedValue(['gpt-5.6']);
  const accountSession = {
    requireOnlineSession: vi.fn(() => {
      if (options?.authenticated === false) throw new Error('account required');
      return { accountId: 'account-1' };
    }),
  };
  registerProviderDiscoveryBridge({
    ipcMain: {
      handle: (channel, handler) => handlers.set(channel, handler as Handler),
      removeHandler: vi.fn(),
    },
    accountSession: accountSession as never,
    providerStore: { get },
    verifySender: () => options?.trusted !== false,
    fetchModels,
  });
  const handler = handlers.get('provider-discovery.fetch-models');
  if (!handler) throw new Error('provider discovery handler was not registered');
  return { handler, get, fetchModels, accountSession };
};

describe('native provider discovery bridge', () => {
  it('sends a bounded POST body over the pinned connection without following redirects', async () => {
    const seen: string[] = [];
    const server = http.createServer((req, res) => {
      const chunks: Buffer[] = [];
      req.on('data', (c) => chunks.push(Buffer.from(c)));
      req.on('end', () => {
        seen.push(Buffer.concat(chunks).toString());
        res.writeHead(302, { location: '/unexpected' });
        res.end();
      });
    });
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    try {
      const addr = server.address();
      if (!addr || typeof addr === 'string') throw new Error('no port');
      const url = 'http://127.0.0.1:' + addr.port + '/direct';
      const fetch = createPinnedProviderDiscoveryFetch();
      expect((await fetch(url, { method: 'POST', body: '{}' })).status).toBe(302);
      expect(seen).toEqual(['{}']);
      await expect(fetch(url, { method: 'POST', body: 'x'.repeat(131073) })).rejects.toThrow(
        'PROVIDER_DISCOVERY_REQUEST_REJECTED'
      );
      await expect(fetch(url, { method: 'GET', body: '{}' })).rejects.toThrow('PROVIDER_DISCOVERY_REQUEST_REJECTED');
      expect(seen).toHaveLength(1);
    } finally {
      await new Promise<void>((r, j) => server.close((e) => (e ? j(e) : r())));
    }
  });
  it('denies untrusted, pre-authenticated, and malformed requests before provider access or egress', async () => {
    const untrusted = registeredBridge({ trusted: false });
    await expect(untrusted.handler({}, { providerId: 'provider-1' })).resolves.toEqual({
      ok: false,
      code: 'PROVIDER_DISCOVERY_SENDER_UNTRUSTED',
    });
    expect(untrusted.get).not.toHaveBeenCalled();
    expect(untrusted.fetchModels).not.toHaveBeenCalled();

    const preauth = registeredBridge({ authenticated: false });
    await expect(preauth.handler({}, { providerId: 'provider-1' })).resolves.toEqual({
      ok: false,
      code: 'PROVIDER_DISCOVERY_ACCOUNT_REQUIRED',
    });
    expect(preauth.get).not.toHaveBeenCalled();
    expect(preauth.fetchModels).not.toHaveBeenCalled();

    const malformed = registeredBridge();
    await expect(malformed.handler({}, { providerId: 'provider-1', api_key: 'renderer-secret' })).resolves.toEqual({
      ok: false,
      code: 'PROVIDER_DISCOVERY_REQUEST_INVALID',
    });
    expect(malformed.get).not.toHaveBeenCalled();
    expect(malformed.fetchModels).not.toHaveBeenCalled();
  });

  it('accepts only an opaque provider identifier and never returns the stored credential', async () => {
    const bridge = registeredBridge({
      provider: { id: 'provider-1', api_key: 'stored-secret-must-not-leak', base_url: 'https://api.example.test/v1' },
    });
    const result = await bridge.handler({}, { providerId: 'provider-1' });
    expect(result).toEqual({ ok: true, models: ['gpt-5.6'] });
    expect(bridge.fetchModels).toHaveBeenCalledWith(expect.objectContaining({ id: 'provider-1' }));
    expect(JSON.stringify(result)).not.toContain('stored-secret-must-not-leak');
  });

  it('pins the exact localhost alias to loopback without DNS and rejects aliases to other hosts', async () => {
    const resolve = vi.fn(async () => ['203.0.113.10']);
    await expect(
      assertProviderDiscoveryDestination('http://localhost:20128/v1/models', resolve)
    ).resolves.toMatchObject({ addresses: ['127.0.0.1'] });
    expect(resolve).not.toHaveBeenCalled();
    await expect(
      assertProviderDiscoveryDestination('http://localhost.example.test:20128/v1/models', resolve)
    ).rejects.toThrow('PROVIDER_DISCOVERY_DESTINATION_REJECTED');
  });

  it('rejects credentialed URLs, private/DNS-rebound destinations, and non-loopback HTTP before egress', async () => {
    await expect(assertProviderDiscoveryDestination('https://user:secret@api.example.test/v1')).rejects.toThrow(
      'PROVIDER_DISCOVERY_DESTINATION_REJECTED'
    );
    await expect(assertProviderDiscoveryDestination('http://10.0.0.9/v1')).rejects.toThrow(
      'PROVIDER_DISCOVERY_DESTINATION_REJECTED'
    );
    await expect(
      assertProviderDiscoveryDestination('https://api.example.test/v1', async () => ['127.0.0.1'])
    ).rejects.toThrow('PROVIDER_DISCOVERY_DESTINATION_REJECTED');
    await expect(
      assertProviderDiscoveryDestination('https://api.example.test/v1', async () => ['203.0.113.10'])
    ).resolves.toMatchObject({
      url: expect.any(URL),
      addresses: ['203.0.113.10'],
    });
    await expect(assertProviderDiscoveryDestination('http://127.0.0.1:11434/v1')).resolves.toMatchObject({
      addresses: ['127.0.0.1'],
    });
  });
});
