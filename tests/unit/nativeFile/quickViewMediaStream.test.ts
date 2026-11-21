import { mkdtemp, rm, truncate, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { NativeFileGateway } from '@/process/resources/nativeFileGateway';
import { QUICK_VIEW_MAX_RANGE_BYTES, serveQuickViewMediaRequest, setQuickViewMediaOrigin } from '@/process/resources/quickViewMediaStream';

const folders: string[] = [];
beforeEach(() => setQuickViewMediaOrigin('http://127.0.0.1:48111'));

const makeVideo = async (large = false): Promise<string> => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'tomny-range-test-'));
  folders.push(dir);
  const file = path.join(dir, 'sample.mp4');
  await writeFile(file, Buffer.from('00000018667479706d7034320a0b0c0d', 'hex'));
  if (large) await truncate(file, 32 * 1024 * 1024);
  return file;
};
afterEach(async () => {
    await Promise.all(folders.splice(0).map((dir) => rm(dir, { force: true, recursive: true })));
  setQuickViewMediaOrigin(undefined);
});

describe('capability-scoped large video streaming', () => {
  it('streams a 32 MiB video without passing its bytes over IPC', async () => {
    const file = await makeVideo(true);
    const gateway = new NativeFileGateway();
    const preview = await gateway.attachmentQuickView(gateway.registerAttachmentQuickView(file).id);
    expect(preview).toMatchObject({ kind: 'video', mime: 'video/mp4', streamUrl: expect.any(String) });
    if (preview.kind !== 'video' || !preview.streamUrl) throw new Error('Expected streaming preview');

    const response = await serveQuickViewMediaRequest(new Request(preview.streamUrl, {
      headers: { Range: 'bytes=0-15' },
    }));
    expect(response.status).toBe(206);
    expect(response.headers.get('Content-Range')).toBe(`bytes 0-15/${32 * 1024 * 1024}`);
    expect(Buffer.from(await response.arrayBuffer()).toString('hex')).toBe('00000018667479706d7034320a0b0c0d');

    const seek = await serveQuickViewMediaRequest(new Request(preview.streamUrl, {
      headers: { Range: 'bytes=12-20' },
    }));
    expect(seek.status).toBe(206);
    expect(seek.headers.get('Content-Length')).toBe('9');
    expect((await seek.arrayBuffer()).byteLength).toBe(9);
  });

  it('caps each fetch, rejects invalid ranges and never accepts raw paths', async () => {
    const file = await makeVideo(true);
    const gateway = new NativeFileGateway();
    const preview = await gateway.attachmentQuickView(gateway.registerAttachmentQuickView(file).id);
    if (preview.kind !== 'video' || !preview.streamUrl) throw new Error('Expected streaming preview');
    const data = await serveQuickViewMediaRequest(new Request(preview.streamUrl));
    expect(data.status).toBe(206);
    expect(Number(data.headers.get('Content-Length'))).toBe(QUICK_VIEW_MAX_RANGE_BYTES);
    await data.body?.cancel();
    const invalid = await serveQuickViewMediaRequest(new Request(preview.streamUrl, {
      headers: { Range: 'bytes=999999999999-' },
    }));
    expect(invalid.status).toBe(416);
    const unsafe = await serveQuickViewMediaRequest(new Request('http://127.0.0.1:48111/quick-view-media/C%3A%5CWindows%5Csecret.mp4'));
    expect(unsafe.status).toBe(404);
    const unsupported = await serveQuickViewMediaRequest(new Request(preview.streamUrl, { method: 'POST' }));
    expect(unsupported.status).toBe(405);
  });

  it('serves a valid suffix range and denies replaced files', async () => {
    const file = await makeVideo();
    const gateway = new NativeFileGateway();
    const preview = await gateway.attachmentQuickView(gateway.registerAttachmentQuickView(file).id);
    if (preview.kind !== 'video' || !preview.streamUrl) throw new Error('Expected streaming preview');
    const suffix = await serveQuickViewMediaRequest(new Request(preview.streamUrl, {
      headers: { Range: 'bytes=-4' },
    }));
    expect(Buffer.from(await suffix.arrayBuffer()).toString('hex')).toBe('0a0b0c0d');
    await writeFile(file, Buffer.from('different contents after registration'));
    const replaced = await serveQuickViewMediaRequest(new Request(preview.streamUrl, {
      headers: { Range: 'bytes=0-4' },
    }));
    expect(replaced.status).toBe(410);
  });
});
