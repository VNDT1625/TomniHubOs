import { mkdtemp, rm, truncate, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { NativeFileGateway } from '@/process/resources/nativeFileGateway';
import { startQuickViewMediaServer, stopQuickViewMediaServer } from '@/process/resources/quickViewMediaServer';

describe('real Chromium-compatible loopback media transport', () => {
  let dir: string;
  let video: string;
  let origin: string;
  beforeAll(async () => {
    origin = await startQuickViewMediaServer();
    dir = await mkdtemp(path.join(os.tmpdir(), 'tomny-media-http-test-'));
    video = path.join(dir, 'video.mp4');
    await writeFile(video, Buffer.from('00000018667479706d703432', 'hex'));
    await truncate(video, 40 * 1024 * 1024);
  });
  afterAll(async () => {
    await stopQuickViewMediaServer();
    if (dir) await rm(dir, { recursive: true, force: true });
  });

  it('serves valid HTTP Range / seek responses from real loopback for a 40 MiB video', async () => {
    const gateway = new NativeFileGateway();
    const preview = await gateway.attachmentQuickView(gateway.registerAttachmentQuickView(video).id);
    expect(preview.kind).toBe('video');
    if (preview.kind !== 'video' || !preview.streamUrl) return;
    expect(preview.streamUrl.startsWith(origin + '/quick-view-media/')).toBe(true);
    const response = await fetch(preview.streamUrl, { headers: { Range: 'bytes=0-11' } });
    expect(response.status).toBe(206);
    expect(response.headers.get('content-range')).toBe(`bytes 0-11/${40 * 1024 * 1024}`);
    expect(Buffer.from(await response.arrayBuffer()).toString('hex')).toBe('00000018667479706d703432');
    const seek = await fetch(preview.streamUrl, { headers: { Range: 'bytes=30000000-30000031' } });
    expect(seek.status).toBe(206);
    expect((await seek.arrayBuffer()).byteLength).toBe(32);
  });

  it('rejects missing capability, malformed path, bad Host and unsupported HTTP method', async () => {
    expect((await fetch(origin + '/quick-view-media/' + '1'.repeat(36))).status).toBe(404);
    expect((await fetch(origin + '/../../private', { redirect: 'manual' })).status).toBe(404);
    expect((await fetch(origin + '/quick-view-media/' + '1'.repeat(36), {
      method: 'POST',
    })).status).toBe(403);
        const { request } = await import('node:http');
    const blockedHost = await new Promise<number>((resolve, reject) => {
      const probe = request(origin + '/quick-view-media/' + '1'.repeat(36),
        { headers: { Host: 'attacker.example' } }, (response) => {
          response.resume();
          resolve(response.statusCode ?? 0);
        });
      probe.once('error', reject);
      probe.end();
    });
    expect(blockedHost).toBe(403);
  });
});
