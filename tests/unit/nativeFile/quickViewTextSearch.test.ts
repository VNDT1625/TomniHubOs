import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { NativeFileGateway } from '@/process/resources/nativeFileGateway';
import { searchQuickViewText } from '@/process/resources/quickViewTextSearch';

const roots: string[] = [];
const file = async (name: string, content: string) => {
  const folder = await mkdtemp(path.join(os.tmpdir(), 'tomny-search-reader-'));
  roots.push(folder);
  const target = path.join(folder, name);
  await writeFile(target, content, 'utf8');
  return target;
};
afterEach(async () => { await Promise.all(roots.splice(0).map((root) => rm(root, { force: true, recursive: true }))); });

describe('full-document Quick View streaming search', () => {
  it('finds UTF-8 matches outside the first 16 KB without loading the whole file through IPC', async () => {
    const before = 'đoạn dài 📚\n'.repeat(5_000);
    const target = await file('README.md', before + '\nFIND-UNICODE-NEEDLE\n' + 'tail\n'.repeat(100));
    const gateway = new NativeFileGateway();
    const capability = gateway.registerAttachmentQuickView(target).id;
    const result = await gateway.attachmentQuickView(capability, 0, 'find-unicode-needle');
    expect(result.kind).toBe('search-results');
    if (result.kind !== 'search-results') throw new Error('Expected search');
    expect(result.complete).toBe(true);
    expect(result.matches).toHaveLength(1);
    expect(result.matches[0].offset).toBe(Buffer.byteLength(before + '\n'));
    const jumped = await gateway.attachmentQuickView(capability, result.matches[0].offset);
    expect(jumped.kind).toBe('text');
    if (jumped.kind !== 'text') throw new Error('Expected page');
    expect(jumped.content).toMatch(/^FIND-UNICODE-NEEDLE/);
  });

  it('finds a needle spanning a 64 KB boundary, with case-insensitive matching', async () => {
    const target = await file('document.txt', 'A'.repeat(65_535) + 'SPLIT-NEEDLE\n');
    const result = await searchQuickViewText(target, 'split-needle');
    expect(result.matches[0].offset).toBe(65_535);
  });

  it('enforces the capability and query admission, never a raw renderer path', async () => {
    const target = await file('doc.md', 'content');
    const gateway = new NativeFileGateway();
    await expect(gateway.attachmentQuickView(target, 0, 'content'))
      .rejects.toThrow('Unknown attachment quick-view capability');
    await expect(searchQuickViewText(target, '')).rejects.toThrow('Invalid');
    await expect(searchQuickViewText(target, 'x'.repeat(121))).rejects.toThrow('Invalid');
  });

  it('bounds high-frequency matches and reports that search results are partial', async () => {
    const target = await file('dense.md', ('abc '.repeat(4_000)));
    const result = await searchQuickViewText(target, 'abc');
    expect(result.matches).toHaveLength(80);
    expect(result.complete).toBe(false);
  });
});
