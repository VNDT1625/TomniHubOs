import { afterEach, describe, expect, it } from 'vitest';
import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { readTelegramArtifact, splitOutputArtifactManifest } from '@process/services/telegram/outgoingArtifacts';

const dirs: string[] = [];
afterEach(async () => {
  await Promise.all(dirs.splice(0).map((p) => rm(p, { recursive: true, force: true })));
});
const workspace = async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'tg-artifact-'));
  dirs.push(root);
  await mkdir(path.join(root, 'artifacts'));
  return root;
};

describe('Telegram model-generated outgoing file contract', () => {
  it('shares the desktop [[TOMNY_FILES]] manifest and sends only explicitly marked references', () => {
    expect(splitOutputArtifactManifest('Hello')).toEqual({ message: 'Hello', references: [] });
    expect(splitOutputArtifactManifest('Đây là ảnh\n[[TOMNY_FILES]]\nartifacts/chart.png\nartifacts/data.pdf')).toEqual(
      { message: 'Đây là ảnh', references: ['artifacts/chart.png', 'artifacts/data.pdf'] }
    );
    expect(splitOutputArtifactManifest('[[TOMNY_FILES]]\nartifacts/chart.png')).toEqual({
      message: '',
      references: ['artifacts/chart.png'],
    });
  });

  it('allows only bounded image/video/document outputs created inside generated-artifact directories', async () => {
    const root = await workspace();
    await writeFile(path.join(root, 'artifacts', 'chart.png'), new Uint8Array([1, 2, 3]));
    await writeFile(path.join(root, 'artifacts', 'clip.mp4'), new Uint8Array([4, 5]));
    await writeFile(path.join(root, 'artifacts', 'animation.gif'), new Uint8Array([71, 73, 70, 56, 57, 97]));
    expect(await readTelegramArtifact(root, 'artifacts/chart.png')).toMatchObject({ kind: 'photo', name: 'chart.png' });
    expect(await readTelegramArtifact(root, 'artifacts/clip.mp4')).toMatchObject({ kind: 'video', name: 'clip.mp4' });
    expect(await readTelegramArtifact(root, 'artifacts/animation.gif')).toMatchObject({ kind: 'animation', name: 'animation.gif' });
    expect(await readTelegramArtifact(root, 'artifacts/chart.png')).toMatchObject({ bytes: new Uint8Array([1, 2, 3]) });
    expect(await readTelegramArtifact(root, 'artifacts/missing.jpg')).toBeUndefined();
  });

  it('delivers a generated photo in the same Agent turn to the paired chat, not just a local file path', async () => {
    const root = await workspace();
    await writeFile(path.join(root, 'artifacts', 'chart.png'), new Uint8Array([1, 2, 3, 4]));
    const { TelegramChannelService } = await import('@process/services/telegram/service');
    const statePath = path.join(root, 'telegram-state.json');
    await writeFile(
      statePath,
      JSON.stringify({
        version: 1,
        enabled: true,
        secretHandle: 'telegram-secret',
        offset: 0,
        pairings: [],
        users: [{ id: 'u1', platformUserId: '42', authorizedAt: 1 }],
        sessions: [
          {
            id: 's1',
            user_id: 'u1',
            chatId: '99',
            conversation_id: 'c1',
            workspace: root,
            created_at: 1,
            lastActivity: 1,
          },
        ],
      })
    );
    const sent: Array<{ method: string; body: unknown }> = [];
    const fetchImpl = async (url: string | URL | Request, init?: RequestInit) => {
      const method = String(url).split('/').at(-1) ?? '';
      sent.push({ method, body: init?.body });
      return new Response(JSON.stringify({ ok: true, result: { message_id: 1 } }), { status: 200 });
    };
    const service = new TelegramChannelService({
      statePath,
      vault: { resolve: async () => ({ token: 'fake' }) } as never,
      readSettings: async () => ({}),
      conversations: { history: async () => ({ items: [] }), get: async () => undefined } as never,
      events: { pairingRequested: () => {}, userAuthorized: () => {}, statusChanged: () => {} },
      fetchImpl: fetchImpl as typeof fetch,
      isExternalAuthorityGranted: () => true,
    });
    await service.forwardCompleted({
      session_id: 'c1',
      state: 'ai_waiting_input',
      last_message: {
        id: 'reply-1',
        type: 'text',
        content: { content: 'Đây là ảnh\n[[TOMNY_FILES]]\nartifacts/chart.png' },
      },
    });
    expect(sent.map((item) => item.method)).toContain('sendPhoto');
    const photo = sent.find((item) => item.method === 'sendPhoto')?.body as FormData;
    expect(photo?.get('chat_id')).toBe('99');
    expect(photo?.get('photo')).toBeInstanceOf(Blob);
    expect(sent.some((item) => item.method === 'sendMessage' && String(item.body).includes('TOMNY_FILES'))).toBe(false);
    await service.forwardCompleted({
      session_id: 'c1',
      state: 'ai_waiting_input',
      last_message: { id: 'reply-1', type: 'text', content: { content: 'Duplicate' } },
    });
    expect(sent.filter((item) => item.method === 'sendPhoto')).toHaveLength(1);

    // File-only replies must still upload the GIF as a playable animation.
    await writeFile(path.join(root, 'artifacts', 'animation.gif'), new Uint8Array([71, 73, 70, 56, 57, 97]));
    const before = sent.length;
    await service.forwardCompleted({
      session_id: 'c1', state: 'ai_waiting_input',
      last_message: { id: 'reply-2', type: 'text', content: { content: '[[TOMNY_FILES]]\nartifacts/animation.gif' } },
    });
    expect(sent.slice(before).map((item) => item.method)).toEqual(['sendAnimation']);
    const gif = sent.find((item) => item.method === 'sendAnimation')?.body as FormData;
    expect(gif.get('chat_id')).toBe('99');
    expect(gif.get('animation')).toBeInstanceOf(Blob);
    expect((gif.get('animation') as Blob).type).toBe('image/gif');
  });

  it('rejects absolute paths, traversal, sensitive files, giant payloads and symlinks outside workspace', async () => {
    const root = await workspace();
    await writeFile(path.join(root, '.env'), 'TOKEN=secret');
    await writeFile(path.join(root, 'artifacts', 'oversize.pdf'), new Uint8Array(51 * 1024 * 1024));
    expect(await readTelegramArtifact(root, '.env')).toBeUndefined();
    expect(await readTelegramArtifact(root, '../other/artifacts/secret.txt')).toBeUndefined();
    expect(await readTelegramArtifact(root, path.join(root, '.env'))).toBeUndefined();
    expect(await readTelegramArtifact(root, 'artifacts/oversize.pdf')).toBeUndefined();
    await symlink(path.join(root, '.env'), path.join(root, 'artifacts', 'leak.txt'));
    expect(await readTelegramArtifact(root, 'artifacts/leak.txt')).toBeUndefined();
  });
});