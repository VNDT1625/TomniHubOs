import { afterEach, describe, expect, it } from 'vitest';
import { mkdtemp, mkdir, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {
  copyLocalTelegramFile, resolveTelegramTransferPolicy, streamTelegramResponseToFile,
  telegramDownloadUrl, TELEGRAM_LOCAL_MAX_BYTES,
} from '@process/services/telegram/fileTransfer';
import { pickAttachment } from '@process/services/telegram/attachments';
import { readTelegramArtifact, splitOutputArtifactManifest } from '@process/services/telegram/outgoingArtifacts';
import { TelegramChannelService } from '@process/services/telegram/service';

const directories: string[] = [];
const temp = async () => {
  const folder = await mkdtemp(path.join(os.tmpdir(), 'telegram-transfer-'));
  directories.push(folder);
  return folder;
};
afterEach(async () => { await Promise.all(directories.splice(0).map((folder) => rm(folder, { recursive: true, force: true }))); });

describe('Telegram large file transport', () => {
  it('enforces the official Bot API limits and refuses non-loopback local servers', () => {
    const cloud = resolveTelegramTransferPolicy();
    expect(cloud.maxIncomingBytes).toBe(20 * 1024 * 1024);
    expect(cloud.maxOutgoingBytes).toBe(50 * 1024 * 1024);
    expect(pickAttachment({ document: { file_id: '1', file_name: 'a.pdf', file_size: 15 * 1024 * 1024 } }, cloud.maxIncomingBytes).kind).toBe('file');
    expect(pickAttachment({ document: { file_id: '1', file_name: 'a.pdf', file_size: 21 * 1024 * 1024 } }, cloud.maxIncomingBytes).kind).toBe('rejected');
    const local = resolveTelegramTransferPolicy({ mode: 'local', localApiUrl: 'http://127.0.0.1:8081' });
    expect(local.maxOutgoingBytes).toBe(TELEGRAM_LOCAL_MAX_BYTES);
    expect(pickAttachment({ video: { file_id: 'v', file_size: 100 * 1024 * 1024 } }, local.maxIncomingBytes).kind).toBe('file');
    for (const localApiUrl of ['https://example.com', 'http://10.1.1.2:8081', 'http://127.0.0.1:8081/other', 'http://127.0.0.1:8081?x=1']) {
      expect(() => resolveTelegramTransferPolicy({ mode: 'local', localApiUrl })).toThrow();
    }
    expect(() => telegramDownloadUrl(cloud, 'fake', '../.env')).toThrow();
  });

  it('streams to disk with an enforced byte limit, cleans partial downloads, and leaves no large RAM array', async () => {
    const folder = await temp();
    const destination = path.join(folder, 'received.bin');
    const response = new Response(new Uint8Array(128 * 1024));
    const progress: number[] = [];
    expect(await streamTelegramResponseToFile(response, destination, 200 * 1024, (bytes) => progress.push(bytes))).toBe(128 * 1024);
    expect((await readFile(destination)).byteLength).toBe(128 * 1024);
    expect(progress.length).toBeGreaterThan(0);
    const rejected = path.join(folder, 'rejected.bin');
    await expect(streamTelegramResponseToFile(new Response(new Uint8Array(5000)), rejected, 1000)).rejects.toThrow();
    await expect(readFile(rejected)).rejects.toThrow();
  });

  it('copies local getFile output only from explicitly selected local server data folder', async () => {
    const folder = await temp();
    const serverRoot = path.join(folder, 'server');
    await mkdir(serverRoot);
    const source = path.join(serverRoot, 'telegram.mp4');
    await writeFile(source, new Uint8Array(100 * 1024));
    const target = path.join(folder, 'result.mp4');
    expect(await copyLocalTelegramFile(source, serverRoot, target, 200 * 1024)).toBe(100 * 1024);
    await expect(copyLocalTelegramFile(source, serverRoot, path.join(folder, 'blocked.mp4'), 100)).rejects.toThrow();
    await writeFile(path.join(folder, 'private.txt'), 'secret');
    await symlink(path.join(folder, 'private.txt'), path.join(serverRoot, 'unsafe.txt'));
    await expect(copyLocalTelegramFile(path.join(serverRoot, 'unsafe.txt'), serverRoot, path.join(folder, 'leak.txt'), 1000)).rejects.toThrow();
  });

    it('routes a generated file through the local Bot API as a file URI, not an in-memory multipart blob', async () => {
    const folder = await temp();
    const artifacts = path.join(folder, 'artifacts');
    await mkdir(artifacts);
    const file = path.join(artifacts, 'video.mp4');
    await writeFile(file, new Uint8Array(12 * 1024 * 1024));
    const statePath = path.join(folder, 'state.json');
    await writeFile(statePath, JSON.stringify({
      version: 1, enabled: true, secretHandle: 'secret-handle', offset: 0, pairings: [],
      users: [{ id: 'user-1', platformUserId: '42', authorizedAt: 1 }],
      sessions: [{ id: 'session-1', user_id: 'user-1', chatId: '99', conversation_id: 'conversation-1',
        workspace: folder, created_at: 1, lastActivity: 1 }],
    }));
    const requests: Array<{ url: string; body: unknown }> = [];
    const fetchImpl = async (url: string | URL | Request, init?: RequestInit) => {
      requests.push({ url: String(url), body: init?.body });
      return new Response(JSON.stringify({ ok: true, result: { message_id: 1 } }), { status: 200 });
    };
    const service = new TelegramChannelService({
      statePath, vault: { resolve: async () => ({ token: 'fake' }) } as never,
      conversations: { history: async () => ({ items: [] }) } as never,
      events: { pairingRequested: () => {}, userAuthorized: () => {}, statusChanged: () => {} },
      readSettings: async () => ({}),
      readFileTransferSettings: async () => ({ mode: 'local', localApiUrl: 'http://127.0.0.1:8081' }),
      fetchImpl: fetchImpl as typeof fetch, isExternalAuthorityGranted: () => true,
    });
    await service.forwardCompleted({
      session_id: 'conversation-1', state: 'ai_waiting_input',
      last_message: { id: 'reply-local', type: 'text', content: { content: '[[TOMNY_FILES]]\nartifacts/video.mp4' } },
    });
    expect(requests).toHaveLength(1);
    expect(requests[0].url).toMatch(/^http:\/\/127\.0\.0\.1:8081\/botfake\/sendVideo$/u);
    const body = JSON.parse(String(requests[0].body)) as { video: string; chat_id: number };
    expect(body.chat_id).toBe(99);
    expect(body.video.startsWith('file:///')).toBe(true);
  });

  it('accepts more than 3 manifested files, keeps a 12 MB output on disk and rejects excess', async () => {
    const folder = await temp();
    await mkdir(path.join(folder, 'artifacts'));
    await writeFile(path.join(folder, 'artifacts', 'big.pdf'), new Uint8Array(12 * 1024 * 1024));
    const large = await readTelegramArtifact(folder, 'artifacts/big.pdf');
    expect(large?.size).toBe(12 * 1024 * 1024);
    expect(large?.bytes).toBeUndefined();
    const references = Array.from({ length: 25 }, (_, i) => `artifacts/file${i}.pdf`).join('\n');
    expect(splitOutputArtifactManifest('[[TOMNY_FILES]]\n' + references).references).toHaveLength(20);
  });
});
