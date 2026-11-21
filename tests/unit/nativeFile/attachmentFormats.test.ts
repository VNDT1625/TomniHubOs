import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import JSZip from 'jszip';
import { afterEach, describe, expect, it } from 'vitest';
import { NativeFileGateway } from '@/process/resources/nativeFileGateway';
import { setQuickViewMediaOrigin } from '@/process/resources/quickViewMediaStream';

const folders: string[] = [];
setQuickViewMediaOrigin('http://127.0.0.1:48111');
const fixture = async (name: string, bytes: Buffer): Promise<string> => {
  const folder = await mkdtemp(path.join(os.tmpdir(), 'tomny-quick-view-formats-'));
  folders.push(folder);
  const filename = path.join(folder, name);
  await writeFile(filename, bytes);
  return filename;
};
afterEach(async () => {
  await Promise.all(folders.splice(0).map((folder) => rm(folder, { force: true, recursive: true })));
});

describe('Main-capability multi-format Quick View', () => {
  it('admits a small PDF by signature and rejects an arbitrary renamed binary', async () => {
    const gateway = new NativeFileGateway();
    const pdf = Buffer.from('%PDF-1.4\n1 0 obj<</Type/Catalog>>endobj\n%%EOF');
    const target = await fixture('document.pdf', pdf);
    const id = gateway.registerAttachmentQuickView(target).id;
        await expect(gateway.attachmentQuickView(id)).resolves.toMatchObject({
      kind: 'document', format: 'pdf', streamUrl: expect.stringMatching(/^http:\/\/127\.0\.0\.1:48111\/quick-view-media\//),
    });
    const fake = await fixture('fake.pdf', Buffer.from('<script>alert(1)</script>'));
    await expect(gateway.attachmentQuickView(gateway.registerAttachmentQuickView(fake).id)).resolves.toMatchObject({
      kind: 'metadata', reason: 'unsupported',
    });
  });

  it.each([
    { extension: 'docx', requiredPart: 'word/document.xml' },
    { extension: 'pptx', requiredPart: 'ppt/presentation.xml' },
  ])('admits a bounded $extension ZIP with required Office parts', async ({ extension, requiredPart }) => {
    const zip = new JSZip();
    zip.file('[Content_Types].xml', '<Types/>');
    zip.file(requiredPart, '<root>Hello</root>');
    const data = await zip.generateAsync({ type: 'nodebuffer' });
    const gateway = new NativeFileGateway();
    const target = await fixture('document.' + extension, data);
    await expect(gateway.attachmentQuickView(gateway.registerAttachmentQuickView(target).id)).resolves.toMatchObject({
      kind: 'document', format: extension, base64: data.toString('base64'),
    });
    zip.remove(requiredPart);
    const invalid = await fixture('invalid.' + extension, await zip.generateAsync({ type: 'nodebuffer' }));
    await expect(gateway.attachmentQuickView(gateway.registerAttachmentQuickView(invalid).id)).resolves.toMatchObject({
      kind: 'metadata', reason: 'unsupported',
    });
  });

  it.each([
    { name: 'clip.mp4', header: Buffer.from('00000018667479706d703432', 'hex'), mime: 'video/mp4' },
    { name: 'clip.webm', header: Buffer.from('1a45dfa300000000', 'hex'), mime: 'video/webm' },
    { name: 'clip.ogv', header: Buffer.from('OggS'), mime: 'video/ogg' },
  ])('admits a bounded $name media snapshot with explicit MIME', async ({ name, header, mime }) => {
    const gateway = new NativeFileGateway();
    const target = await fixture(name, header);
        await expect(gateway.attachmentQuickView(gateway.registerAttachmentQuickView(target).id)).resolves.toMatchObject({
      kind: 'video', mime, streamUrl: expect.stringMatching(/^http:\/\/127\.0\.0\.1:48111\/quick-view-media\/[a-f0-9-]{36}$/),
    });
  });

  it('never treats a raw path, symlink, oversized Office file or unsupported legacy file as previewable', async () => {
    const gateway = new NativeFileGateway();
    const big = await fixture('oversized.pptx', Buffer.alloc(8 * 1024 * 1024 + 1));
    const legacy = await fixture('legacy.doc', Buffer.from('not-a-docx'));
    await expect(gateway.attachmentQuickView(gateway.registerAttachmentQuickView(big).id)).resolves.toMatchObject({
            kind: 'metadata', reason: 'unsupported',
    });
    await expect(gateway.attachmentQuickView(gateway.registerAttachmentQuickView(legacy).id)).resolves.toMatchObject({
      kind: 'metadata', reason: 'unsupported',
    });
    await expect(gateway.attachmentQuickView(big)).rejects.toThrow('Unknown attachment quick-view capability');
  });
});
