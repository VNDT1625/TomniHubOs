import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { SecretVault } from '@process/agentRuntime/secretVault';
import { TelegramChannelService } from '@process/services/telegram/service';
import { renderComposedToolGuide } from '@process/toolselect/builtinToolCatalog';
import { createBuiltinSurfaceManifests } from '@process/agentRuntime/surfaceRegistry/defaults';
import { createTelegramNotificationMcpServer, startTelegramNotificationHost } from '@process/services/telegram/agentNotification';

const dirs: string[] = [];
const clients: Client[] = [];
const testCredential = '123456:fixture-only-credential';
const verifiedUser = { id: 'paired-user', platformUserId: '42', platformType: 'telegram', authorizedAt: 1 };
const fixture = async (options: { users?: unknown[]; enabled?: boolean; granted?: boolean; failNetwork?: boolean } = {}) => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'tomny-telegram-notify-'));
  dirs.push(dir);
  const statePath = path.join(dir, 'telegram.json');
  await writeFile(statePath, JSON.stringify({
    version: 1, enabled: options.enabled ?? true, secretHandle: 'secret://telegram', botUsername: 'test_bot',
    offset: 0, pairings: [], users: options.users ?? [verifiedUser], sessions: [],
  }));
  const resolve = vi.fn(async () => ({ token: testCredential }));
  const fetchImpl = vi.fn(async (_url: string | URL | Request, _init?: RequestInit) => {
    if (options.failNetwork) throw new Error(testCredential);
    return new Response(JSON.stringify({ ok: true, result: { message_id: 7 } }));
  });
  const service = new TelegramChannelService({
    statePath, vault: { resolve } as unknown as SecretVault,
    conversations: {} as never,
    events: { pairingRequested: vi.fn(), userAuthorized: vi.fn(), statusChanged: vi.fn() },
    readSettings: async () => ({}),
    requireAuthenticatedAccount: vi.fn(),
    isExternalAuthorityGranted: () => options.granted ?? true,
    fetchImpl: fetchImpl as typeof fetch,
  });
  return { service, fetchImpl, resolve };
};
afterEach(async () => {
  await Promise.all(clients.splice(0).map(client => client.close()));
  await Promise.all(dirs.splice(0).map(dir => rm(dir, { recursive: true, force: true })));
});

describe('native Telegram Agent notifications', () => {
  it('only advertises the tool for an available host and a writable Chat surface', () => {
    const capability = createBuiltinSurfaceManifests().find(s => s.id === 'chat')?.capabilities.find(c => c.id === 'core.telegram-notify');
    expect(capability).toMatchObject({ serverName: 'tomny-telegram-notify', minimumPermissionMode: 'workspace-write', toolPatterns: ['telegram_notify'] });
    const policy = { mode: 'surface' as const, patterns: ['telegram_notify'] };
    expect(renderComposedToolGuide(policy, [])).not.toContain('telegram_notify');
    expect(renderComposedToolGuide(policy, [{ name: 'tomny-telegram-notify', url: 'http://127.0.0.1:1/sse' }])).toContain('telegram_notify');
  });

  it('reports ready only for an enabled and authorized single private pairing', async () => {
    const ready = await fixture();
    const disabled = await fixture({ enabled: false });
    const ambiguous = await fixture({ users: [] });
    expect(await ready.service.notificationReady()).toBe(true);
    expect(await disabled.service.notificationReady()).toBe(false);
    expect(await ambiguous.service.notificationReady()).toBe(false);
  });

  it('rechecks the account scope after resolving the credential', async () => {
    const { service, resolve, fetchImpl } = await fixture();
    let active = true;
    resolve.mockImplementationOnce(async () => {
      active = false;
      return { token: testCredential };
    });
    await expect(service.notifyPairedUser('Done', async () => true, undefined, () => active)).rejects.toThrow();
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('reuses the existing vault and exact private pairing after approval', async () => {
    const { service, fetchImpl, resolve } = await fixture();
    const approve = vi.fn(async () => true);
    await expect(service.notifyPairedUser('Build complete', approve)).resolves.toEqual({ delivered: true });
    expect(approve).toHaveBeenCalledWith('Send Telegram notification to verified private chat 42:\nBuild complete');
    expect(resolve).toHaveBeenCalledOnce();
    expect(fetchImpl).toHaveBeenCalledOnce();
    const [url, init] = fetchImpl.mock.calls[0];
    expect(String(url)).toContain('/sendMessage');
    expect(JSON.parse(String(init?.body))).toEqual({ chat_id: 42, text: 'Build complete' });
    expect(init?.redirect).toBe('error');
  });

  it('never sends or resolves credentials if the owner denies approval', async () => {
    const { service, fetchImpl, resolve } = await fixture();
    await expect(service.notifyPairedUser('Done', async () => false)).rejects.toThrow('TELEGRAM_NOTIFICATION_DENIED');
    expect(resolve).not.toHaveBeenCalled();
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it.each([
    { users: [] },
    { users: [verifiedUser, { ...verifiedUser, id: 'second', platformUserId: '43' }] },
    { enabled: false },
    { granted: false },
  ])('fails closed for an unavailable or ambiguous pairing', async (options) => {
    const { service, fetchImpl } = await fixture(options);
    const approve = vi.fn(async () => true);
    await expect(service.notifyPairedUser('Done', approve)).rejects.toThrow();
    expect(approve).not.toHaveBeenCalled();
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('does not deliver after the channel is disabled during approval', async () => {
    const { service, fetchImpl } = await fixture();
    await expect(service.notifyPairedUser('Done', async () => {
      await service.disable();
      return true;
    })).rejects.toThrow('TELEGRAM_NOT_CONFIGURED');
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('rejects a cancelled request before network activity', async () => {
    const { service, fetchImpl } = await fixture();
    const controller = new AbortController();
    await expect(service.notifyPairedUser('Done', async () => {
      controller.abort();
      return true;
    }, controller.signal)).rejects.toThrow();
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('never echoes credentials in delivery errors', async () => {
    const { service } = await fixture({ failNetwork: true });
    await expect(service.notifyPairedUser('Done', async () => true)).rejects.toThrow(/^TELEGRAM_NOTIFICATION_DELIVERY_FAILED$/u);
  });

  it('discovers the actual MCP tool and sends only through the scoped approval callback', async () => {
    const { service, fetchImpl } = await fixture();
    const approve = vi.fn(async () => true);
    const server = createTelegramNotificationMcpServer({ authorize: approve, active: () => true }, () => service);
    const [ct, st] = InMemoryTransport.createLinkedPair();
    await server.connect(st);
    const client = new Client({ name: 'telegram-test', version: '1.0.0' });
    clients.push(client);
    await client.connect(ct);
    expect((await client.listTools()).tools.map(t => t.name)).toEqual(['telegram_notify']);
    const response = await client.callTool({ name: 'telegram_notify', arguments: { message: 'Done' } });
    expect(response.isError).not.toBe(true);
    expect(response.content).toEqual([{ type: 'text', text: '{"delivered":true}' }]);
    expect(fetchImpl).toHaveBeenCalledOnce();
  });

  it('disallows execution when the scoped account is no longer active', async () => {
    const { service, fetchImpl } = await fixture();
    const approve = vi.fn(async () => true);
    const server = createTelegramNotificationMcpServer({ authorize: approve, active: () => false }, () => service);
    const [ct, st] = InMemoryTransport.createLinkedPair();
    await server.connect(st);
    const client = new Client({ name: 'telegram-denied-test', version: '1.0.0' });
    clients.push(client);
    await client.connect(ct);
    const response = await client.callTool({ name: 'telegram_notify', arguments: { message: 'Done' } });
    expect(response.isError).toBe(true);
    expect(approve).not.toHaveBeenCalled();
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('requires a unique bearer on loopback; another run cannot connect', async () => {
    const a = await startTelegramNotificationHost({ active: () => false });
    const b = await startTelegramNotificationHost({ active: () => false });
    try {
      expect(a.headers[0].value).not.toEqual(b.headers[0].value);
      expect((await fetch(a.url)).status).toBe(401);
      expect((await fetch(a.url, { headers: { Authorization: b.headers[0].value } })).status).toBe(401);
    } finally {
      await Promise.all([a.close(), b.close()]);
    }
  });
});
