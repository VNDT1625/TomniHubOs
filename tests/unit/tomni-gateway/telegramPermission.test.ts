import { afterEach, describe, expect, it, vi } from 'vitest';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { TelegramChannelService } from '@process/services/telegram/service';
import type { SecretVault } from '@process/agentRuntime/secretVault';

const dirs: string[] = [];
afterEach(async () => {
  await Promise.all(dirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});
const ok = (result: unknown) => new Response(JSON.stringify({ ok: true, result }), { status: 200 });

const harness = async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'tg-perm-'));
  dirs.push(dir);
  const statePath = path.join(dir, 'telegram.json');
  await writeFile(
    statePath,
    JSON.stringify({
      version: 1,
      enabled: true,
      secretHandle: 'vault:t',
      offset: 0,
      pairings: [],
      users: [
        { id: 'u1', platformUserId: '42', display_name: 'Ada', authorizedAt: 1 },
        { id: 'u2', platformUserId: '777', display_name: 'Other', authorizedAt: 1 },
      ],
      sessions: [
        {
          id: 's1',
          user_id: 'u1',
          conversation_id: 'conv-1',
          chatId: '99',
          workspace: dir,
          created_at: 1,
          lastActivity: 1,
        },
      ],
    })
  );
  const sent: Array<{ method: string; body: Record<string, any> }> = [];
  const fetchImpl = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
    const method = String(url).split('/').at(-1) ?? '';
    const body = init?.body ? JSON.parse(String(init.body)) : {};
    sent.push({ method, body });
    return ok({ message_id: 1 });
  });
  const resolvePermission = vi.fn(async () => true);
  const service = new TelegramChannelService({
    statePath,
    vault: { resolve: async () => ({ token: 'fake' }) } as unknown as SecretVault,
    readSettings: async () => ({}),
    conversations: { resolvePermission } as never,
    events: { pairingRequested: vi.fn(), userAuthorized: vi.fn(), statusChanged: vi.fn() },
    fetchImpl: fetchImpl as typeof fetch,
    isExternalAuthorityGranted: () => true,
  });
  return { service, sent, resolvePermission };
};

describe('Telegram native conversation permission relay', () => {
  it('forwards only a mapped native Telegram session, not unrelated desktop/core sessions', async () => {
    const { service, sent } = await harness();
    await service.forwardPermission({
      conversation_id: 'desktop-1',
      type: 'permission',
      data: { native_core_permission_id: 'abc', title: 'terminal' },
    });
    await service.forwardPermission({
      conversation_id: 'conv-1',
      type: 'tool_group',
      data: { native_core_permission_id: 'abc', title: 'terminal' },
    });
    expect(sent).toHaveLength(0);
    await service.forwardPermission({
      conversation_id: 'conv-1',
      type: 'permission',
      data: { native_core_permission_id: 'abc', title: 'terminal', description: 'PRIVATE_SECRET' },
    });
    await service.forwardPermission({
      conversation_id: 'conv-1',
      type: 'permission',
      data: { native_core_permission_id: 'abc', title: 'terminal' },
    });
    expect(sent.filter((entry) => entry.method === 'sendMessage')).toHaveLength(1);
    expect(sent[0].body.chat_id).toBe(99);
    expect(sent[0].body.text).toContain('terminal');
    expect(sent[0].body.text).not.toContain('PRIVATE_SECRET');
  });

  it('requires matching paired sender and chat, resolves allow-once only, and rejects callback replay', async () => {
    const { service, sent, resolvePermission } = await harness();
    await service.forwardPermission({
      conversation_id: 'conv-1',
      type: 'permission',
      data: { native_core_permission_id: 'permission-1', title: 'read-file' },
    });
    const button = sent[0].body.reply_markup.inline_keyboard[0][0].callback_data as string;
    const callback = (userId: number, chatId: number) => ({
      id: String(userId),
      from: { id: userId },
      data: button,
      message: { chat: { id: chatId } },
    });
    const api = service as unknown as { handleCallback: (input: ReturnType<typeof callback>) => Promise<void> };
    await api.handleCallback(callback(777, 99));
    await api.handleCallback(callback(42, 100));
    expect(resolvePermission).not.toHaveBeenCalled();
    await api.handleCallback(callback(42, 99));
    expect(resolvePermission).toHaveBeenCalledOnce();
    expect(resolvePermission).toHaveBeenCalledWith('permission-1', true);
    await api.handleCallback(callback(42, 99));
    expect(resolvePermission).toHaveBeenCalledTimes(1);
  });

  it('does not treat an already resolved runtime permission as successfully approved', async () => {
    const { service, sent, resolvePermission } = await harness();
    resolvePermission.mockResolvedValueOnce(false);
    await service.forwardPermission({
      conversation_id: 'conv-1',
      type: 'permission',
      data: { native_core_permission_id: 'permission-2', title: 'shell' },
    });
    const button = sent[0].body.reply_markup.inline_keyboard[0][0].callback_data as string;
    const api = service as unknown as { handleCallback: (input: unknown) => Promise<void> };
    await api.handleCallback({ id: 'q1', from: { id: 42 }, data: button, message: { chat: { id: 99 } } });
    expect(sent.at(-1)?.body.text).toContain('không còn hiệu lực');
  });
});
