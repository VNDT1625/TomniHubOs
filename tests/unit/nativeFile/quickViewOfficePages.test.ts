import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import JSZip from 'jszip';
import { afterEach, describe, expect, it } from 'vitest';
import { NativeFileGateway } from '@/process/resources/nativeFileGateway';

const directories: string[] = [];
const makeLargeOffice = async (format: 'docx' | 'pptx'): Promise<string> => {
  const zip = new JSZip();
  zip.file('[Content_Types].xml', '<Types/>');
  zip.file('large-media.bin', Buffer.alloc(9 * 1024 * 1024, 23));
  if (format === 'docx') {
    zip.file('word/document.xml', '<w:document><w:body>' +
      '<w:p><w:r><w:t>Hello &amp; bạn đọc</w:t></w:r></w:p>'.repeat(1600) +
      '</w:body></w:document>');
  } else {
    zip.file('ppt/presentation.xml', '<p:presentation/>');
    zip.file('ppt/slides/slide1.xml', '<p:sld><a:t>First slide</a:t></p:sld>');
    zip.file('ppt/slides/slide2.xml', '<p:sld><a:t>Second slide</a:t></p:sld>');
    zip.file('ppt/slides/slide3.xml', '<p:sld><a:t>Third slide</a:t></p:sld>');
  }
  const data = await zip.generateAsync({ type: 'nodebuffer', compression: 'STORE' });
  expect(data.byteLength).toBeGreaterThan(8 * 1024 * 1024);
  const directory = await mkdtemp(path.join(os.tmpdir(), 'tomny-office-section-'));
  directories.push(directory);
  const target = path.join(directory, 'big.' + format);
  await writeFile(target, data);
  return target;
};
afterEach(async () => {
  await Promise.all(directories.splice(0).map((directory) => rm(directory, { force: true, recursive: true })));
});

describe('large Word / PowerPoint text-only section fallback', () => {
  it('reads large DOCX sections without sending the whole ZIP to renderer', async () => {
    const target = await makeLargeOffice('docx');
    const gateway = new NativeFileGateway();
    const id = gateway.registerAttachmentQuickView(target).id;
    const first = await gateway.attachmentQuickView(id);
    expect(first.kind).toBe('office-page');
    if (first.kind !== 'office-page') return;
    expect(first.format).toBe('docx');
    expect(first.pageCount).toBeGreaterThan(1);
    expect(first.content).toContain('Hello & bạn đọc');
    expect(first).not.toHaveProperty('base64');
    const next = await gateway.attachmentQuickView(id, 1);
    expect(next).toMatchObject({ kind: 'office-page', page: 1 });
    await expect(gateway.attachmentQuickView(id, 999)).rejects.toThrow('Invalid Office preview page');
  });

    it('uses the same bounded spreadsheet reader for chat attachments', async () => {
    const zip = new JSZip();
    zip.file('[Content_Types].xml', '<Types/>');
    zip.file('xl/workbook.xml', '<workbook/>');
    zip.file('xl/worksheets/sheet1.xml', '<worksheet><row><c r="A1"><v>42</v></c></row></worksheet>');
    zip.file('xl/worksheets/sheet2.xml', '<worksheet><row><c r="B2" t="inlineStr"><is><t>Tomny</t></is></c></row></worksheet>');
    const directory = await mkdtemp(path.join(os.tmpdir(), 'tomny-office-section-'));
    directories.push(directory);
    const target = path.join(directory, 'sample.xlsx');
    await writeFile(target, await zip.generateAsync({ type: 'nodebuffer' }));
    const gateway = new NativeFileGateway();
    const id = gateway.registerAttachmentQuickView(target).id;
    await expect(gateway.attachmentQuickView(id)).resolves.toMatchObject({ kind: 'office-page', format: 'xlsx', page: 0, pageCount: 2, content: 'A1: 42' });
    await expect(gateway.attachmentQuickView(id, 1)).resolves.toMatchObject({ kind: 'office-page', format: 'xlsx', page: 1, content: 'B2: Tomny' });
  });

  it('loads one PowerPoint slide text preview at a time', async () => {
    const target = await makeLargeOffice('pptx');
    const gateway = new NativeFileGateway();
    const id = gateway.registerAttachmentQuickView(target).id;
    await expect(gateway.attachmentQuickView(id)).resolves.toMatchObject({
      kind: 'office-page', format: 'pptx', page: 0, pageCount: 3, content: 'First slide',
    });
    await expect(gateway.attachmentQuickView(id, 1)).resolves.toMatchObject({
      kind: 'office-page', page: 1, content: 'Second slide',
    });
    await expect(gateway.attachmentQuickView(id, 2)).resolves.toMatchObject({
      kind: 'office-page', page: 2, content: 'Third slide',
    });
  });
});
