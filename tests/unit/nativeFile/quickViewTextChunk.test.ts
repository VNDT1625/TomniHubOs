/* oxlint-disable no-await-in-loop -- Each page requires the preceding returned offset. */
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { NativeFileGateway } from '@/process/resources/nativeFileGateway';
import { readQuickViewTextChunk } from '@/process/resources/quickViewTextChunk';

const folders: string[] = [];
const fileWith = async (name: string, data: string): Promise<string> => {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'tomny-text-page-test-'));
  folders.push(directory);
  const file = path.join(directory, name);
  await writeFile(file, data);
  return file;
};
afterEach(async () => {
  await Promise.all(folders.splice(0).map((directory) => rm(directory, { recursive: true, force: true })));
});

describe('UTF-8 large text/Markdown paging', () => {
  it('loads a .md much larger than the previous 256 KiB cap in small ordered chunks', async () => {
    const data = '# Chapter\n' + 'nội dung 📚 rất dài\n'.repeat(30_000);
    const target = await fileWith('large.md', data);
    const gateway = new NativeFileGateway();
    const id = gateway.registerAttachmentQuickView(target).id;
    let offset = 0;
    let reassembled = '';
    for (let page = 0; page < 3; page++) {
      const result = await gateway.attachmentQuickView(id, offset);
      expect(result.kind).toBe('text');
      if (result.kind !== 'text') throw new Error('Expected UTF-8 page');
      expect(result.content.length).toBeLessThanOrEqual(16_000);
      expect(result.nextOffset).toBeGreaterThan(offset);
      reassembled += result.content;
      offset = result.nextOffset!;
    }
    expect(data.startsWith(reassembled)).toBe(true);
    expect(Buffer.byteLength(reassembled)).toBe(offset);
    await expect(gateway.attachmentQuickView(id, -1)).rejects.toThrow('Invalid attachment quick-view offset');
    await expect(gateway.attachmentQuickView(target, 16_000)).rejects.toThrow('Unknown attachment quick-view capability');
  });

  it('never breaks UTF-8 code points across 16 KiB boundaries', async () => {
    const data = 'x'.repeat(15_999) + '🎉' + 'đ'.repeat(20_000);
    const target = await fileWith('unicode.md', data);
    const info = Buffer.byteLength(data);
    const first = await readQuickViewTextChunk(target, info);
    if (first.kind !== 'text') throw new Error('Expected text');
    expect(first.content).toBe('x'.repeat(15_999));
    expect(first.nextOffset).toBe(15_999);
    const second = await readQuickViewTextChunk(target, info, first.nextOffset);
    if (second.kind !== 'text') throw new Error('Expected text');
    expect(second.content.startsWith('🎉')).toBe(true);
  });

  it('returns metadata for binary, never reading the entire file', async () => {
    const binary = await fileWith('file.md', 'header\0payload');
    const preview = await readQuickViewTextChunk(binary, Buffer.byteLength('header\0payload'));
    expect(preview).toMatchObject({ kind: 'metadata', reason: 'unsupported' });
  });
});
