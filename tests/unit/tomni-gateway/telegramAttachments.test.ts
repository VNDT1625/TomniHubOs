/**
 * @license
 * Copyright 2026 Tomny
 * SPDX-License-Identifier: Apache-2.0
 */

import { mkdir, mkdtemp, readFile, readdir, rm, utimes, writeFile } from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { SecretVault } from '@process/agentRuntime/secretVault';
import {
    MAX_ATTACHMENT_BYTES,
  STAGED_ATTACHMENT_TTL_MS,
  TELEGRAM_UPLOAD_DIRECTORY,
  pruneExpiredTelegramAttachments,
  pickAttachment,
  safeAttachmentName,
  splitTelegramText,
  storedAttachmentName,
} from '@process/services/telegram/attachments';
import { TelegramChannelService } from '@process/services/telegram/service';

describe('choosing what to take from a Telegram message', () => {
  it('takes the largest photo size that fits', () => {
    const pick = pickAttachment({
      photo: [
        { file_id: 'small', width: 90, height: 90, file_size: 1_000 },
        { file_id: 'big', width: 1280, height: 960, file_size: 200_000 },
        { file_id: 'huge', width: 4000, height: 3000, file_size: MAX_ATTACHMENT_BYTES + 1 },
      ],
    });
    expect(pick).toEqual({ kind: 'file', attachment: { fileId: 'big', name: 'photo.jpg', size: 200_000 } });
  });

  it('accepts documents and short videos; refuses programs, archives and oversized files', () => {
    expect(pickAttachment({ document: { file_id: 'd', file_name: 'Báo cáo Q3.pdf' } })).toMatchObject({
      kind: 'file',
      attachment: { name: 'Báo cáo Q3.pdf' },
    });
    for (const file_name of ['setup.exe', 'tools.zip', 'run.ps1', 'noextension']) {
      expect(pickAttachment({ document: { file_id: 'd', file_name } }).kind).toBe('rejected');
    }
    expect(
      pickAttachment({ document: { file_id: 'd', file_name: 'a.pdf', file_size: MAX_ATTACHMENT_BYTES + 1 } }).kind
    ).toBe('rejected');
    expect(pickAttachment({ video: { file_id: 'v', file_size: 1024 } })).toMatchObject({
      kind: 'file',
      attachment: { fileId: 'v', name: 'video.mp4' },
    });
        expect(pickAttachment({ video: { file_id: 'v', file_size: MAX_ATTACHMENT_BYTES + 1 } }).kind).toBe('rejected');
    expect(pickAttachment({ animation: { file_id: 'gif', mime_type: 'image/gif', file_size: 4096 } })).toEqual({
      kind: 'file', attachment: { fileId: 'gif', name: 'animation.gif', size: 4096 },
    });
    expect(pickAttachment({ animation: { file_id: 'mp4', mime_type: 'video/mp4' } })).toMatchObject({
      kind: 'file', attachment: { name: 'animation.mp4' },
    });
    expect(pickAttachment({ animation: { file_id: 'big', file_size: MAX_ATTACHMENT_BYTES + 1 } }).kind).toBe('rejected');
    expect(pickAttachment({ sticker: { file_id: 's' } })).toMatchObject({ kind: 'rejected' });
    expect(pickAttachment({})).toEqual({ kind: 'none' });
  });

    it('turns any received name into one safe file name', () => {
    expect(safeAttachmentName('../../etc/passwd')).toBe('passwd');
    expect(safeAttachmentName('a<b>:c?.txt')).toBe('a_b__c_.txt');
    expect(safeAttachmentName('...')).toBe('file');
    expect(storedAttachmentName('photo.jpg', new Date(2026, 9, 5, 9, 3, 7), 'abc123')).toBe(
      '20261005-090307-abc123-photo.jpg'
    );
  });

    it('splits a long reply on line breaks and says when it stopped early', () => {
    expect(splitTelegramText('short')).toEqual(['short']);
    const lines = Array.from({ length: 30 }, (_, index) => `${index}`.padEnd(300, 'x')).join(String.fromCharCode(10));
    const parts = splitTelegramText(lines, 1000, 20);
    expect(parts.length).toBeGreaterThan(1);
    expect(parts.every((part) => part.length <= 1000)).toBe(true);
    expect(parts.join('').replaceAll(String.fromCharCode(10), '')).toBe(lines.replaceAll(String.fromCharCode(10), ''));
    const capped = splitTelegramText('y'.repeat(50), 10, 2);
    expect(capped).toHaveLength(2);
    expect(capped[1].length).toBeLessThanOrEqual(10 + 40);
    expect(capped[1]).toContain('còn tiếp');
  });
});

describe('Telegram staging garbage collection', () => {
  let temporaryRoot: string | undefined;
  afterEach(async () => {
    if (temporaryRoot) await rm(temporaryRoot, { recursive: true, force: true });
    temporaryRoot = undefined;
  });

  it('removes only expired generated files, not recent or user-named files', async () => {
    temporaryRoot = await mkdtemp(path.join(os.tmpdir(), 'telegram-prune-'));
    const staging = path.join(temporaryRoot, TELEGRAM_UPLOAD_DIRECTORY);
    await mkdir(staging, { recursive: true });
    const stale = storedAttachmentName('old.gif', new Date(2026, 9, 1), 'a1b2c3');
    const recent = storedAttachmentName('recent.mp4', new Date(2026, 9, 1), 'b2c3d4');
    await writeFile(path.join(staging, stale), 'old');
    await writeFile(path.join(staging, recent), 'new');
    await writeFile(path.join(staging, 'user-notes.gif'), 'user');
    const now = Date.now();
    const oldTime = new Date(now - STAGED_ATTACHMENT_TTL_MS - 60_000);
    await utimes(path.join(staging, stale), oldTime, oldTime);
    expect(await pruneExpiredTelegramAttachments(temporaryRoot, now)).toBe(1);
    expect((await readdir(staging)).toSorted()).toEqual([recent, 'user-notes.gif'].toSorted());
    // A folder outside the workspace is never a valid root.
    expect(await pruneExpiredTelegramAttachments('relative/path', now)).toBe(0);
  });

  it('cleans expired staging from persisted Telegram sessions on bot resume', async () => {
    temporaryRoot = await mkdtemp(path.join(os.tmpdir(), 'telegram-restart-'));
    const workspace = path.join(temporaryRoot, 'work');
    const staging = path.join(workspace, TELEGRAM_UPLOAD_DIRECTORY);
    await mkdir(staging, { recursive: true });
    const stale = storedAttachmentName('old.gif', new Date(2026, 9, 1), 'abcdef');
    await writeFile(path.join(staging, stale), 'old');
    const oldTime = new Date(Date.now() - STAGED_ATTACHMENT_TTL_MS - 60_000);
    await utimes(path.join(staging, stale), oldTime, oldTime);
    const statePath = path.join(temporaryRoot, 'telegram.json');
    await writeFile(statePath, JSON.stringify({
      version: 1, enabled: true, secretHandle: 'vault:tg', offset: 0, pairings: [],
      users: [{ id: 'u1', platformUserId: '42', authorizedAt: 1 }],
      sessions: [{ id: 's1', user_id: 'u1', chatId: '99', conversation_id: 'conv-1', workspace,
        created_at: 1, lastActivity: 1 }],
    }));
    const fetchImpl = vi.fn(async (_url: string | URL | Request, init?: RequestInit): Promise<Response> =>
      new Promise<Response>((_resolve, reject) =>
        init?.signal?.addEventListener('abort', () => reject(new Error('aborted')), { once: true })
      )
    );
    const service = new TelegramChannelService({
      statePath,
      vault: { resolve: async () => ({ token: 'fake' }) } as unknown as SecretVault,
      readSettings: async () => ({}),
      conversations: { get: async () => undefined } as never,
      events: { pairingRequested: vi.fn(), userAuthorized: vi.fn(), statusChanged: vi.fn() },
      fetchImpl: fetchImpl as typeof fetch,
      isExternalAuthorityGranted: () => true,
    });
    try {
      await service.resume();
      await vi.waitFor(async () => {
        expect(await readdir(staging)).not.toContain(stale);
      }, { timeout: 5_000 });
    } finally {
      await service.disable();
    }
  });
});

describe('files sent to the Telegram channel', () => {
  let directory: string | undefined;
  afterEach(async () => {
    if (directory) await rm(directory, { recursive: true, force: true });
    directory = undefined;
  });

  const ok = (result: unknown): Response =>
    new Response(JSON.stringify({ ok: true, result }), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    });

  const harness = async (message: Record<string, unknown>, options: { download?: () => Response } = {}) => {
    directory = await mkdtemp(path.join(os.tmpdir(), 'tomni-telegram-files-'));
    const workspace = path.join(directory, 'work');
    await mkdir(workspace, { recursive: true });
    const statePath = path.join(directory, 'telegram.json');
    await writeFile(
      statePath,
      JSON.stringify({
        version: 1,
        enabled: true,
        secretHandle: 'secret://telegram',
        offset: 0,
        pairings: [],
        users: [{ id: 'u1', platformUserId: '42', platformType: 'telegram', display_name: 'Ada', authorizedAt: 1 }],
        sessions: [],
      })
    );
    const vault = { resolve: vi.fn(async () => ({ token: '1:tok' })) } as unknown as SecretVault;
    const sent: Array<{ method: string; body: Record<string, unknown> }> = [];
    const downloads: string[] = [];
    let delivered = false;
    const fetchImpl = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
      const value = String(url);
      if (value.includes('/file/bot')) {
        downloads.push(value);
        return options.download?.() ?? new Response(new Uint8Array([1, 2, 3, 4]), { status: 200 });
      }
      const method = value.split('/').at(-1) ?? '';
      const body = typeof init?.body === 'string' ? (JSON.parse(init.body) as Record<string, unknown>) : {};
      if (method === 'getUpdates') {
        if (!delivered) {
          delivered = true;
          return ok([{ update_id: 1, message: { chat: { id: 99 }, from: { id: 42, first_name: 'Ada' }, ...message } }]);
        }
        return await new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => reject(new Error('aborted')), { once: true });
        });
      }
      sent.push({ method, body });
      if (method === 'getFile') return ok({ file_path: 'photos/file_7.jpg', file_size: 4 });
      return ok({ message_id: 1 });
    });
    const send = vi.fn(async (_params: { conversation_id: string; input: string; files?: string[] }) => ({}));
    const service = new TelegramChannelService({
      statePath,
      vault,
      resolveWorkspace: async () => workspace,
      conversations: {
        list: vi.fn(async () => ({ items: [{ extra: { workspace } }], total: 1, has_more: false })),
        create: vi.fn(async () => ({ id: 'conv-1' })),
        update: vi.fn(async () => ({})),
        send,
      } as never,
      events: { pairingRequested: vi.fn(), userAuthorized: vi.fn(), statusChanged: vi.fn() },
      fetchImpl: fetchImpl as typeof fetch,
      readSettings: vi.fn(async () => ({ model: { use_model: 'gpt' } as never })),
      isExternalAuthorityGranted: () => true,
    });
    await service.resume();
    return { service, sent, downloads, send, workspace };
  };

  it('saves a photo in the workspace and gives it to the agent with the caption', async () => {
    const { service, send, downloads, workspace } = await harness({
      photo: [{ file_id: 'P', width: 800, height: 600, file_size: 4 }],
      caption: 'What is wrong in this screenshot?',
    });
    await vi.waitFor(() => expect(send).toHaveBeenCalledTimes(1), { timeout: 5_000 });
    expect(downloads[0]).toContain('/file/bot1:tok/photos/file_7.jpg');
    const params = send.mock.calls[0][0];
    expect(params.input).toBe('What is wrong in this screenshot?');
    expect(params.files).toHaveLength(1);
    const stored = params.files?.[0] ?? '';
    expect(path.dirname(stored)).toBe(path.join(workspace, TELEGRAM_UPLOAD_DIRECTORY));
    expect(stored).toMatch(/photo\.jpg$/u);
    expect([...(await readFile(stored))]).toEqual([1, 2, 3, 4]);
    await service.disable();
  });

  it('names the request after the file when there is no caption', async () => {
    const { service, send } = await harness({ document: { file_id: 'D', file_name: 'notes.md', file_size: 4 } });
    await vi.waitFor(() => expect(send).toHaveBeenCalledTimes(1), { timeout: 5_000 });
    expect(send.mock.calls[0][0].input).toMatch(/^📎 .*notes\.md$/u);
    await service.disable();
  });

  it('refuses a program but forwards short Telegram video to the Agent as a file', async () => {
    const program = await harness({ document: { file_id: 'D', file_name: 'setup.exe', file_size: 4 } });
    await vi.waitFor(() => expect(program.sent.some((entry) => entry.method === 'sendMessage')).toBe(true));
    expect(program.downloads).toHaveLength(0);
    expect(program.send).not.toHaveBeenCalled();
    await program.service.disable();

    const video = await harness({ video: { file_id: 'V', file_size: 4 }, caption: 'Tóm tắt đoạn video' });
    await vi.waitFor(() => expect(video.send).toHaveBeenCalledOnce(), { timeout: 5_000 });
    expect(video.send.mock.calls[0][0].input).toBe('Tóm tắt đoạn video');
    expect(video.send.mock.calls[0][0].files?.[0]).toMatch(/video\.mp4$/u);
    await video.service.disable();
  });

  it('forwards a Telegram GIF animation to Agent without making it permanent', async () => {
    const { service, send, workspace, sent } = await harness({
      animation: { file_id: 'GIF', file_size: 4, file_name: 'celebration.gif', mime_type: 'image/gif' },
      caption: 'Describe this GIF',
    });
    await vi.waitFor(() => expect(send).toHaveBeenCalledOnce(), { timeout: 5_000 })
      .catch(() => { throw new Error(`GIF not delivered; Telegram methods: ${JSON.stringify(sent)}`); });
    const request = send.mock.calls[0][0];
    expect(request.input).toBe('Describe this GIF');
    expect(request.files?.[0]).toMatch(/animation\.gif$/u);
    expect(path.dirname(request.files?.[0] ?? '')).toBe(path.join(workspace, TELEGRAM_UPLOAD_DIRECTORY));
    await service.disable();
  });

  it('tells the user when the download fails and stores nothing', async () => {
    const { service, sent, send, workspace } = await harness(
      { photo: [{ file_id: 'P', width: 10, height: 10 }] },
      { download: () => new Response('gone', { status: 404 }) }
    );
    await vi.waitFor(
      () =>
        expect(
          sent.some(
            (entry) => entry.method === 'sendMessage' && String(entry.body.text).includes('Không nhận được tệp')
          )
        ).toBe(true),
      { timeout: 5_000 }
    );
    expect(send).not.toHaveBeenCalled();
    const uploads = await readdir(path.join(workspace, TELEGRAM_UPLOAD_DIRECTORY)).catch((): string[] => []);
    expect(uploads).toHaveLength(0);
    await service.disable();
  });
});