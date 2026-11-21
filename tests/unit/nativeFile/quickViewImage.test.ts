import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import sharp from 'sharp';
import { afterEach, describe, expect, it } from 'vitest';
import { createQuickViewImage } from '@/process/resources/quickViewImage';
import { NativeFileGateway } from '@/process/resources/nativeFileGateway';

const roots: string[] = [];
const make = async (name: string, data: Buffer): Promise<string> => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'tomny-large-image-'));
  roots.push(root);
  const target = path.join(root, name);
  await writeFile(target, data);
  return target;
};
afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

describe('Main image preview keeps originals and bounds decoded size', () => {
  it('creates a 2048px thumbnail of a large PNG without modifying its original', async () => {
        // A valid small PNG with a large trailing payload exercises the large-file
    // path without spending minutes encoding random megapixel fixtures on CI.
    const originalPng = await sharp({ create: {
      width: 3000, height: 30, channels: 3, background: { r: 41, g: 83, b: 117 },
    } }).png().toBuffer();
    const input = Buffer.concat([originalPng, Buffer.alloc(3 * 1024 * 1024)]);
    expect(input.byteLength).toBeGreaterThan(2 * 1024 * 1024);
    const target = await make('photo.png', input);
    const gateway = new NativeFileGateway();
    const preview = await gateway.attachmentQuickView(gateway.registerAttachmentQuickView(target).id);
    expect(preview.kind).toBe('image');
    if (preview.kind !== 'image') return;
    expect(preview.dataUrl).toMatch(/^data:image\/webp;base64,/);
    expect(Math.max(preview.width, preview.height)).toBeLessThanOrEqual(2048);
    expect(Buffer.from(preview.dataUrl.split(',')[1], 'base64').byteLength).toBeLessThan(2 * 1024 * 1024);
        expect(await readFile(target)).toEqual(input);
  }, 30_000);

  it('refuses decompression bombs and unreasonable input lengths', async () => {
    const input = await sharp({ create: {
      width: 100, height: 100, channels: 3, background: 'white',
    } }).png().toBuffer();
    const target = await make('legitimate.png', input);
    await expect(createQuickViewImage(target, 100 * 1024 * 1024)).resolves.toMatchObject({
      kind: 'metadata', reason: 'too-large',
    });
  });
});
