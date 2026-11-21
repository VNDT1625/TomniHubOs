import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { SecretVault } from '@process/agentRuntime/secretVault';
import { TelegramChannelService } from '@process/services/telegram/service';

const TOKEN = '123456:secret-token';
let directory: string | undefined;

const telegramResponse = (result: unknown): Response =>
  new Response(JSON.stringify({ ok: true, result }), {
    status: 200,
    headers: { 'content-type': 'application/json' },
  });

afterEach(async () => {
  if (directory) await rm(directory, { recursive: true, force: true });
  directory = undefined;
});

describe('native Telegram channel', () => {
  it('tests getMe, encrypts the token capability, polls pairing, and authorizes a user', async () => {
    directory = await mkdtemp(path.join(os.tmpdir(), 'tomni-telegram-'));
    const secrets = new Map<string, string>();
    const vault: SecretVault = {
      put: vi.fn(async (_input, payload) => {
        secrets.set('secret://telegram', payload.token);
        return {
          handle: 'secret://telegram',
          label: 'Telegram',
          kind: 'token',
          fields: ['token'],
          binding: { surfaces: ['telegram'], purposes: ['telegram-bot'], targets: ['telegram'] },
          createdAt: 1,
          updatedAt: 1,
        };
      }),
      list: vi.fn(async () => []),
      resolve: vi.fn(async () => ({ token: secrets.get('secret://telegram') ?? '' })),
      remove: vi.fn(async () => true),
    };
    let updateCalls = 0;
    const fetchImpl = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
      const value = String(url);
      if (value.endsWith('/getMe')) return telegramResponse({ id: 7, username: 'tomni_bot' });
      if (value.endsWith('/sendMessage')) return telegramResponse({ message_id: 2 });
      if (value.endsWith('/getUpdates')) {
        updateCalls += 1;
        if (updateCalls === 1) {
          return telegramResponse([
            {
              update_id: 10,
              message: { chat: { id: 42 }, from: { id: 42, first_name: 'Ada' }, text: '/start' },
            },
          ]);
        }
        return await new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => reject(new Error('aborted')), { once: true });
        });
      }
      throw new Error(`Unexpected Telegram request: ${value}`);
    });
    const pairingRequested = vi.fn();
    const userAuthorized = vi.fn();
    const service = new TelegramChannelService({
      statePath: path.join(directory, 'telegram.json'),
      vault,
      conversations: {
        list: vi.fn(async () => ({ items: [], total: 0, has_more: false })),
      } as never,
      events: { pairingRequested, userAuthorized, statusChanged: vi.fn() },
      fetchImpl: fetchImpl as typeof fetch,
      readSettings: vi.fn(async () => ({})),
      isExternalAuthorityGranted: () => true,
    });

    await expect(service.test(TOKEN)).resolves.toEqual({ success: true, bot_username: 'tomni_bot' });
    await service.enable(TOKEN);
    await vi.waitFor(() => expect(pairingRequested).toHaveBeenCalledOnce());
    const pairings = await service.pendingPairings();
    expect(pairings[0]).toMatchObject({ platformUserId: '42', display_name: 'Ada' });
    expect(await readFile(path.join(directory, 'telegram.json'), 'utf8')).not.toContain(TOKEN);

        const challenge = await service.approve(pairings[0].code);
    expect(challenge.verificationCode).toMatch(/^\d{6}$/u);
    expect(userAuthorized).not.toHaveBeenCalled();
        expect(await service.authorizedUsers()).toHaveLength(0);
    expect(await service.pendingVerificationRequests()).toEqual([
      { platformUserId: '42', display_name: 'Ada', expiresAt: challenge.expiresAt },
    ]);
    expect(await service.revealVerification('42')).toEqual(challenge);
    await expect(service.revealVerification('99')).rejects.toThrow(/hết hạn/u);
    expect(await readFile(path.join(directory, 'telegram.json'), 'utf8'))
      .not.toContain(challenge.verificationCode);
        const internal = service as unknown as { handleUpdate: (update: unknown) => Promise<void> };
    await internal.handleUpdate({
      update_id: 19,
      message: { chat: { id: 42 }, from: { id: 42, first_name: 'Ada' }, text: '000000', message_id: 49 },
    });
    expect(await service.authorizedUsers()).toHaveLength(0);
    await internal.handleUpdate({
      update_id: 20,
      message: { chat: { id: 42 }, from: { id: 42, first_name: 'Ada' }, text: challenge.verificationCode, message_id: 50 },
    });
    expect(userAuthorized).toHaveBeenCalledWith(
      expect.objectContaining({ platformUserId: '42', platformType: 'telegram' })
    );
        expect(await service.authorizedUsers()).toHaveLength(1);
    expect(await service.pendingVerificationRequests()).toHaveLength(0);
    await expect(service.revealVerification('42')).rejects.toThrow(/hết hạn/u);
    await service.disable();
  });

    it('recovers an approved OTP after renderer close and rotates its hash after Main restart', async () => {
    directory = await mkdtemp(path.join(os.tmpdir(), 'tomni-telegram-'));
    const statePath = path.join(directory, 'telegram.json');
    await writeFile(statePath, JSON.stringify({
      version: 1, enabled: false, secretHandle: 'secret://telegram', offset: 0,
      pairings: [{ code: '654321', platformUserId: '42', platformType: 'telegram', display_name: 'Ada',
        requestedAt: Date.now(), expiresAt: Date.now() + 60_000 }], users: [], sessions: [],
    }));
    const deps = {
      statePath,
      vault: { resolve: vi.fn(async () => ({ token: TOKEN })) } as unknown as SecretVault,
      conversations: {} as never,
      events: { pairingRequested: vi.fn(), userAuthorized: vi.fn(), statusChanged: vi.fn() },
      fetchImpl: vi.fn(async () => telegramResponse({ message_id: 1 })) as typeof fetch,
      readSettings: vi.fn(async () => ({})),
      isExternalAuthorityGranted: () => true,
    };
    const first = new TelegramChannelService(deps);
    const original = await first.approve('654321');
    expect(await first.revealVerification('42')).toEqual(original);
    expect(await readFile(statePath, 'utf8')).not.toContain(original.verificationCode);

    const restarted = new TelegramChannelService(deps);
    const replacement = await restarted.revealVerification('42');
    expect(replacement.expiresAt).toBe(original.expiresAt);
    expect(replacement.verificationCode).toMatch(/^\d{6}$/u);
    expect(await restarted.revealVerification('42')).toEqual(replacement);
    const state = JSON.parse(await readFile(statePath, 'utf8'));
    expect(state.pendingVerifications[0]).toMatchObject({ attempts: 0, expiresAt: original.expiresAt });
    expect(JSON.stringify(state)).not.toContain(replacement.verificationCode);

    const internal = restarted as unknown as { handleUpdate: (update: unknown) => Promise<void> };
    await internal.handleUpdate({ update_id: 1,
      message: { chat: { id: 42 }, from: { id: 42, first_name: 'Ada' }, text: replacement.verificationCode, message_id: 1 } });
    expect(await restarted.authorizedUsers()).toHaveLength(1);
    expect(await restarted.pendingVerificationRequests()).toHaveLength(0);
  });

  it('fails closed when Telegram rejects the token', async () => {
    directory = await mkdtemp(path.join(os.tmpdir(), 'tomni-telegram-'));
    const service = new TelegramChannelService({
      statePath: path.join(directory, 'telegram.json'),
      vault: {} as SecretVault,
      conversations: {} as never,
      events: { pairingRequested: vi.fn(), userAuthorized: vi.fn(), statusChanged: vi.fn() },
      fetchImpl: vi.fn(
        async () => new Response(JSON.stringify({ ok: false, description: 'Unauthorized' }), { status: 401 })
      ),
      readSettings: vi.fn(async () => ({})),
      isExternalAuthorityGranted: () => true,
    });
    await expect(service.test('bad')).resolves.toEqual({ success: false, error: 'Unauthorized' });
    await expect(service.status()).resolves.toMatchObject({ enabled: false, hasToken: false });
  });

  it('suspends polling without persisting a disabled state, then resumes it', async () => {
    directory = await mkdtemp(path.join(os.tmpdir(), 'tomni-telegram-'));
    const aborts: AbortSignal[] = [];
    let online = false;
    const fetchImpl = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
      const value = String(url);
      if (value.endsWith('/getUpdates')) {
        const signal = init?.signal;
        if (signal) aborts.push(signal);
        return await new Promise<Response>((_resolve, reject) => {
          signal?.addEventListener('abort', () => reject(new Error('aborted')), { once: true });
        });
      }
      throw new Error(`Unexpected Telegram request: ${value}`);
    });
    const statePath = path.join(directory, 'telegram.json');
    await (
      await import('node:fs/promises')
    ).writeFile(
      statePath,
      JSON.stringify({
        version: 1,
        enabled: true,
        secretHandle: 'secret://telegram',
        offset: 0,
        pairings: [],
        users: [],
        sessions: [],
      })
    );
    const service = new TelegramChannelService({
      statePath,
      vault: { resolve: vi.fn(async () => ({ token: TOKEN })) } as SecretVault,
      conversations: {} as never,
      events: { pairingRequested: vi.fn(), userAuthorized: vi.fn(), statusChanged: vi.fn() },
      fetchImpl: fetchImpl as typeof fetch,
      readSettings: vi.fn(async () => ({})),
      requireAuthenticatedAccount: () => {
        if (!online) throw new Error('ACCOUNT_SESSION_ONLINE_REQUIRED');
      },
      isExternalAuthorityGranted: () => true,
    });

    await expect(service.resume()).rejects.toThrow('ACCOUNT_SESSION_ONLINE_REQUIRED');
    expect(aborts).toEqual([]);
    online = true;
    await service.resume();
    await vi.waitFor(() => expect(aborts).toHaveLength(1));
    await service.suspendPolling();
    expect(aborts[0]?.aborted).toBe(true);
    expect(await service.status()).toMatchObject({ enabled: true });
    expect(JSON.parse(await readFile(statePath, 'utf8'))).toMatchObject({ enabled: true });

    await service.resume();
    await vi.waitFor(() => expect(aborts).toHaveLength(2));
    await service.suspendPolling();
  });

  it('keeps a saved enabled channel inert until Main grants external authority', async () => {
    directory = await mkdtemp(path.join(os.tmpdir(), 'tomni-telegram-'));
    const statePath = path.join(directory, 'telegram.json');
    await (
      await import('node:fs/promises')
    ).writeFile(
      statePath,
      JSON.stringify({
        version: 1,
        enabled: true,
        secretHandle: 'secret://telegram',
        offset: 0,
        pairings: [],
        users: [],
        sessions: [],
      })
    );
    const resolve = vi.fn(async () => ({ token: TOKEN }));
    const fetchImpl = vi.fn();
    const service = new TelegramChannelService({
      statePath,
      vault: { resolve } as SecretVault,
      conversations: {} as never,
      events: { pairingRequested: vi.fn(), userAuthorized: vi.fn(), statusChanged: vi.fn() },
      fetchImpl: fetchImpl as typeof fetch,
      readSettings: vi.fn(async () => ({})),
      requireAuthenticatedAccount: () => undefined,
    });

    await service.resume();
    expect(resolve).not.toHaveBeenCalled();
    expect(fetchImpl).not.toHaveBeenCalled();
    expect(await service.status()).toMatchObject({ enabled: true, hasToken: true });
  });

  it('aborts an active poll when the Main authority is revoked', async () => {
    directory = await mkdtemp(path.join(os.tmpdir(), 'tomni-telegram-'));
    const statePath = path.join(directory, 'telegram.json');
    await (
      await import('node:fs/promises')
    ).writeFile(
      statePath,
      JSON.stringify({
        version: 1,
        enabled: true,
        secretHandle: 'secret://telegram',
        offset: 0,
        pairings: [],
        users: [],
        sessions: [],
      })
    );
    let revoke: (() => void) | undefined;
    let admitted = true;
    const signals: AbortSignal[] = [];
    const service = new TelegramChannelService({
      statePath,
      vault: { resolve: vi.fn(async () => ({ token: TOKEN })) } as SecretVault,
      conversations: {} as never,
      events: { pairingRequested: vi.fn(), userAuthorized: vi.fn(), statusChanged: vi.fn() },
      fetchImpl: vi.fn(async (_url: string | URL | Request, init?: RequestInit) => {
        const signal = init?.signal;
        if (signal) signals.push(signal);
        return await new Promise<Response>((_resolve, reject) => {
          signal?.addEventListener('abort', () => reject(new Error('aborted')), { once: true });
        });
      }) as typeof fetch,
      readSettings: vi.fn(async () => ({})),
      requireAuthenticatedAccount: () => undefined,
      isExternalAuthorityGranted: () => admitted,
      subscribeExternalAuthorityRevocation: (listener) => {
        revoke = listener;
        return () => undefined;
      },
    });

    await service.resume();
    await vi.waitFor(() => expect(signals).toHaveLength(1));
    admitted = false;
    revoke?.();
    await vi.waitFor(() => expect(signals[0]?.aborted).toBe(true));
  });
});
