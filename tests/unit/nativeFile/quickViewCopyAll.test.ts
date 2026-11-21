import { mkdtemp, rm, truncate, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { copyQuickViewTextFile, QUICK_VIEW_COPY_ALL_MAX_BYTES } from '@/process/resources/quickViewCopyAll';
import { NativeFileGateway } from '@/process/resources/nativeFileGateway';

const clipboard = vi.hoisted(() => ({ writeText: vi.fn() }));
vi.mock('electron', () => ({ clipboard }));

const directories: string[] = [];
const fixture = async (name: string, contents: string | Buffer) => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'tomny-copy-quick-view-'));
  directories.push(dir);
  const filePath = path.join(dir, name);
  await writeFile(filePath, contents);
  return filePath;
};
afterEach(async () => {
  clipboard.writeText.mockReset();
  await Promise.all(directories.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

describe('bounded Main Quick View copy-all', () => {
  it('streams the whole Markdown file to Main clipboard with exact Unicode and source syntax', async () => {
    const content = '# README\n\nDữ liệu tiếng Việt 📚\n\n' + 'Long section\n'.repeat(4_000);
    const filePath = await fixture('README.md', content);
    const gateway = new NativeFileGateway();
    const id = gateway.registerAttachmentQuickView(filePath).id;
    const reply = await gateway.attachmentQuickView(id, 0, undefined, true);
    expect(reply).toEqual({ kind: 'copy-result', copiedBytes: Buffer.byteLength(content) });
    expect(clipboard.writeText).toHaveBeenCalledWith(content);
    expect(JSON.stringify(reply)).not.toContain(content.slice(0, 30));
  });

  it('does not allow raw paths, binary extensions, or oversized text', async () => {
    const md = await fixture('giant.md', '# Intro');
    await truncate(md, QUICK_VIEW_COPY_ALL_MAX_BYTES + 1);
    const gateway = new NativeFileGateway();
    const id = gateway.registerAttachmentQuickView(md).id;
    await expect(gateway.attachmentQuickView(id, 0, undefined, true))
      .rejects.toThrow('size limit');
    await expect(gateway.attachmentQuickView(md, 0, undefined, true))
      .rejects.toThrow('Unknown attachment quick-view capability');
    const image = await fixture('photo.jpg', Buffer.from('fake image'));
    await expect(gateway.attachmentQuickView(gateway.registerAttachmentQuickView(image).id, 0, undefined, true))
      .rejects.toThrow('Unsupported quick-view copy');
    expect(clipboard.writeText).not.toHaveBeenCalled();
  });

  it('rejects NUL and invalid UTF-8 without touching clipboard', async () => {
    const bin = await fixture('bad.txt', Buffer.from('hello\0binary'));
    await expect(copyQuickViewTextFile(bin, clipboard.writeText)).rejects.toThrow('binary');
    const invalid = await fixture('invalid.md', Buffer.from([0x61, 0xc3, 0x28]));
    await expect(copyQuickViewTextFile(invalid, clipboard.writeText)).rejects.toThrow();
    expect(clipboard.writeText).not.toHaveBeenCalled();
  });

  it('maintains UTF-8 decoding across chunk boundaries', async () => {
    const content = 'a'.repeat(64 * 1024 - 1) + '🎉' + 'đ'.repeat(150);
    const textFile = await fixture('edge.txt', content);
    const output = vi.fn();
    await copyQuickViewTextFile(textFile, output);
    expect(output).toHaveBeenCalledWith(content);
  });
});
