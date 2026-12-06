import { mkdir, mkdtemp, readFile, realpath, rm, symlink, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import JSZip from 'jszip';
import { setQuickViewMediaOrigin, serveQuickViewMediaRequest } from '@process/resources/quickViewMediaStream';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { FILE_VIEWER_CHANNELS } from '@/common/integrations/library/libraryContracts';
import { readViewerDocument, type FileViewerLimits } from '@process/integrations/fileViewer/fileReader';
import { registerFileViewerBridge } from '@process/integrations/fileViewer/fileViewerBridge';
import { openRegularFile } from '@process/integrations/fileViewer/safeFile';
import { createViewGrants } from '@process/integrations/fileViewer/viewGrants';

const roots: string[] = [];
/** A fresh directory whose own path is already canonical (no 8.3 or /var aliases). */
const temp = async (): Promise<string> => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'tomny-viewer-'));
  roots.push(root);
  return realpath(root);
};
afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

const SMALL: FileViewerLimits = { textBytes: 16, imageBytes: 32, pdfBytes: 64 };
const codeOf = async (action: Promise<unknown>): Promise<string | undefined> =>
  action.then(
    () => undefined,
    (error: unknown) => (error as { code?: string }).code
  );

describe('Main path validation for the file viewer', () => {
  it('refuses relative, traversing, network and stream paths', async () => {
    const dir = await temp();
    await writeFile(path.join(dir, 'a.txt'), 'x');
    const bad: unknown[] = [
      'a.txt',
      '.\\a.txt',
      `${dir}${path.sep}..${path.sep}${path.basename(dir)}${path.sep}a.txt`,
      '\\\\server\\share\\a.txt',
      '//server/share/a.txt',
      `${path.join(dir, 'a.txt')}\u0000.png`,
      `${path.join(dir, 'a.txt')}:stream`,
      '',
      42,
    ];
    const codes = await Promise.all(bad.map((candidate) => codeOf(openRegularFile(candidate))));
    expect(codes).toEqual(bad.map(() => 'DENIED'));
  });

  it('refuses directories and reports a missing file as NOT_FOUND', async () => {
    const dir = await temp();
    expect(await codeOf(openRegularFile(dir))).toBe('DENIED');
    expect(await codeOf(openRegularFile(path.join(dir, 'gone.txt')))).toBe('NOT_FOUND');
  });

  it('refuses a file reached through a linked directory (no symlink escape)', async () => {
    const dir = await temp();
    const outside = await temp();
    await writeFile(path.join(outside, 'secret.txt'), 'secret');
    const link = path.join(dir, 'link');
    await symlink(outside, link, 'junction');
    expect(await codeOf(openRegularFile(path.join(link, 'secret.txt')))).toBe('DENIED');
    expect(await codeOf(readViewerDocument(path.join(link, 'secret.txt')))).toBe('DENIED');
  });

  it('refuses a file that is itself a symbolic link', async (context) => {
    const dir = await temp();
    await writeFile(path.join(dir, 'real.txt'), 'real');
    try {
      await symlink(path.join(dir, 'real.txt'), path.join(dir, 'alias.txt'), 'file');
    } catch {
      context.skip(); // Creating file symlinks needs a privilege this host does not grant.
      return;
    }
    expect(await codeOf(openRegularFile(path.join(dir, 'alias.txt')))).toBe('DENIED');
  });

  it('caps text (cut and flagged) and refuses oversized images and PDFs', async () => {
    const dir = await temp();
    await writeFile(path.join(dir, 'big.txt'), 'a'.repeat(100));
    await writeFile(path.join(dir, 'big.png'), Buffer.alloc(33, 1));
    await writeFile(path.join(dir, 'big.pdf'), Buffer.concat([Buffer.from('%PDF-'), Buffer.alloc(100)]));
    const text = await readViewerDocument(path.join(dir, 'big.txt'), SMALL);
    expect(text.content).toMatchObject({ kind: 'text', truncated: true });
    expect((text.content as { text: string }).text).toHaveLength(SMALL.textBytes);
    expect(text.sizeBytes).toBe(100);
    expect((await readViewerDocument(path.join(dir, 'big.png'), SMALL)).content).toEqual({
      kind: 'too-large',
      limitBytes: 32,
    });
    expect((await readViewerDocument(path.join(dir, 'big.pdf'), SMALL)).content).toEqual({
      kind: 'too-large',
      limitBytes: 64,
    });
  });
});

describe('file viewer content kinds', () => {
  it('reads text, Markdown, code, images and PDF', async () => {
    const dir = await temp();
    await writeFile(path.join(dir, 'n.txt'), '﻿hello');
    await writeFile(path.join(dir, 'r.md'), '# Title');
    await writeFile(path.join(dir, 'c.ts'), 'export const a = 1;');
    await writeFile(path.join(dir, 'i.png'), Buffer.from([1, 2, 3]));
    await writeFile(path.join(dir, 'd.pdf'), '%PDF-1.7 body');
    const read = (name: string) => readViewerDocument(path.join(dir, name));
    expect((await read('n.txt')).content).toEqual({ kind: 'text', text: 'hello', truncated: false });
    expect((await read('r.md')).content).toEqual({ kind: 'markdown', text: '# Title', truncated: false });
    expect((await read('c.ts')).content).toEqual({
      kind: 'code',
      text: 'export const a = 1;',
      language: 'typescript',
      truncated: false,
    });
    expect((await read('i.png')).content).toEqual({ kind: 'image', mime: 'image/png', base64: 'AQID' });
    const pdf = await read('d.pdf');
    expect(pdf.content).toMatchObject({ kind: 'pdf', mime: 'application/pdf' });
    expect(pdf.canOpenExternal).toBe(true);
    expect((await read('c.ts')).canOpenExternal).toBe(false);
  });

    it('reads Office content without a Document Studio installation', async () => {
    const dir = await temp();
    const fixtures = [
      ['docx', { 'word/document.xml': '<w:document><w:p><w:r><w:t>Xin chào &amp; Tomny</w:t></w:r></w:p></w:document>' }, 'Xin chào & Tomny'],
      ['xlsx', { 'xl/workbook.xml': '<workbook/>', 'xl/sharedStrings.xml': '<sst><si><t>Doanh thu</t></si></sst>', 'xl/worksheets/sheet1.xml': '<worksheet><row><c r="A1" t="s"><v>0</v></c><c r="B1"><f>1+1</f><v>2</v></c><c r="C1"/><c r="D1" t="inlineStr"><is><t>OK</t></is></c></row></worksheet>' }, 'A1: Doanh thu\tB1: 2\tC1: \tD1: OK'],
      ['pptx', { 'ppt/presentation.xml': '<presentation/>', 'ppt/slides/slide1.xml': '<p:sld><a:p><a:r><a:t>Tomny slide</a:t></a:r></a:p></p:sld>' }, 'Tomny slide'],
    ] as const;
    for (const [format, entries, expected] of fixtures) {
      const zip = new JSZip();
      zip.file('[Content_Types].xml', '<Types/>');
      for (const [name, xml] of Object.entries(entries)) zip.file(name, xml);
      const bytes = await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
      const filename = path.join(dir, 'sample.' + format);
      await writeFile(filename, bytes);
      const result = await readViewerDocument(filename);
      expect(result.content).toMatchObject({ kind: 'office', format, sections: [{ title: '1', text: expected }] });
      expect(await readFile(filename)).toEqual(bytes);
    }
  });

  it('rejects invalid Office archives, oversized XML, and XML entity declarations', async () => {
    const dir = await temp();
    const filename = path.join(dir, 'unsafe.docx');
    await writeFile(filename, 'not an archive');
    expect((await readViewerDocument(filename)).content).toEqual({ kind: 'unsupported' });
    for (const xml of ['<!DOCTYPE x [<!ENTITY e SYSTEM "file:///secret">]><w:p><w:t>&e;</w:t></w:p>', '<w:p><w:t>' + 'x'.repeat(4 * 1024 * 1024) + '</w:t></w:p>']) {
      const zip = new JSZip();
      zip.file('[Content_Types].xml', '<Types/>');
      zip.file('word/document.xml', xml);
      await writeFile(filename, await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' }));
      expect((await readViewerDocument(filename)).content).toEqual({ kind: 'unsupported' });
    }
  });

  it('issues only local bounded media capabilities and rejects fake media', async () => {
    const dir = await temp();
    setQuickViewMediaOrigin('http://127.0.0.1:34567');
    try {
      const file = path.join(dir, 'audio.wav');
      const bytes = Buffer.concat([Buffer.from('RIFF0000WAVE'), Buffer.alloc(100)]);
      await writeFile(file, bytes);
      const result = await readViewerDocument(file);
      expect(result.content).toMatchObject({ kind: 'media', media: 'audio', mime: 'audio/wav' });
      if (result.content.kind !== 'media') throw new Error('Missing media capability');
      expect(result.content.streamUrl).not.toContain(dir);
      const response = await serveQuickViewMediaRequest(new Request(result.content.streamUrl, { headers: { Range: 'bytes=0-11' } }));
      expect(response.status).toBe(206);
      expect(Buffer.from(await response.arrayBuffer())).toEqual(bytes.subarray(0, 12));
      await writeFile(path.join(dir, 'fake.mp4'), 'not video');
      expect((await readViewerDocument(path.join(dir, 'fake.mp4'))).content).toEqual({ kind: 'unsupported' });
    } finally { setQuickViewMediaOrigin(undefined); }
  });

  it('shows HTML as source, rejects fake PDFs and binary data, and sniffs unknown extensions', async () => {
    const dir = await temp();
    await writeFile(path.join(dir, 'p.html'), '<script>alert(1)</script>');
    await writeFile(path.join(dir, 'fake.pdf'), 'not a pdf');
    await writeFile(path.join(dir, 'blob.bin'), Buffer.from([0x41, 0, 0x42]));
    await writeFile(path.join(dir, 'Dockerfile'), 'FROM node');
    const read = (name: string) => readViewerDocument(path.join(dir, name));
    expect((await read('p.html')).content).toMatchObject({ kind: 'code', language: 'xml' });
    expect((await read('fake.pdf')).content).toEqual({ kind: 'unsupported' });
    expect((await read('blob.bin')).content).toEqual({ kind: 'unsupported' });
    expect((await read('Dockerfile')).content).toMatchObject({ kind: 'text', text: 'FROM node' });
  });
});

describe('view grants', () => {
  it('issues one stable id per path and drops the least recently issued id past the cap', () => {
    let next = 0;
    const grants = createViewGrants({ max: 2, newId: () => `id-${(next += 1)}` });
    const a = grants.issue('/a');
    expect(grants.issue('/a')).toBe(a);
    grants.issue('/b');
    grants.issue('/a'); // refresh a, so b is now the oldest
    grants.issue('/c');
    expect(grants.resolve(a)).toBe('/a');
    expect(grants.resolve('id-2')).toBeUndefined();
    expect(grants.resolve('nope')).toBeUndefined();
  });
});

type Reply = { ok: boolean; code?: string; data?: { viewId: string; name: string } & Record<string, unknown> };
type Handler = (event: { sender: { id: number } }, raw: unknown) => Promise<Reply>;

const bridge = async (options: {
  trusted?: boolean; explorer?: (relative: string) => Promise<string>;
  verifyEditor?: (packageId: string, moduleId: string, extension: string, sizeBytes: number) => Promise<boolean>;
} = {}) => {
  const dir = await temp();
  await writeFile(path.join(dir, 'a.txt'), 'hello');
  await writeFile(path.join(dir, 'run.js'), 'console.log(1)');
  await writeFile(path.join(dir, 'i.png'), Buffer.from([1]));
  await mkdir(path.join(dir, 'folder'));
  const handlers = new Map<string, Handler>();
  const openPath = vi.fn(async (_target: string) => '');
  const libraryPaths = new Map<string, string>([
    ['lib-1', path.join(dir, 'a.txt')],
    ['lib-js', path.join(dir, 'run.js')],
    ['lib-png', path.join(dir, 'i.png')],
  ]);
  const unregister = registerFileViewerBridge({
    ipcMain: {
      handle: (channel: string, handler: unknown) => void handlers.set(channel, handler as Handler),
      removeHandler: (channel: string) => void handlers.delete(channel),
    },
    verifySender: () => options.trusted !== false,
    grants: createViewGrants(),
    resolveExplorerFile: options.explorer ?? (async (_owner, _session, relative) => path.join(dir, relative)),
    resolveLibraryPath: async (id) => libraryPaths.get(id),
        openPath,
    ...(options.verifyEditor ? { verifyEditor: options.verifyEditor } : {}),
  });
  const call = (channel: string, raw: unknown) => handlers.get(channel)!({ sender: { id: 1 } }, raw);
  return { dir, call, openPath, unregister, handlers };
};

const fail = (code: string) => ({ ok: false, code });
const explorerError = (code: string) => async (): Promise<string> => {
  throw Object.assign(new Error(code), { code });
};

describe('file viewer IPC', () => {
  it('opens a signed package handler with a scoped session, not an absolute path', async () => {
    const { call, dir } = await bridge({ verifyEditor: async (id, moduleId, ext) =>
      id === 'com.example.sandbox-editor' && moduleId === 'editor' && ext === '.docx' });
    await writeFile(path.join(dir, 'report.docx'), 'original');
    const opened = await call(FILE_VIEWER_CHANNELS.openFromExplorer, { sessionId: 's', relativePath: 'report.docx' });
    const request = { ref: { kind: 'view', id: opened.data!.viewId },
      packageId: 'com.example.sandbox-editor', moduleId: 'editor' };
    const prepared = await call(FILE_VIEWER_CHANNELS.prepareEditor, request);
    expect(prepared.ok).toBe(true);
    const payload = { launchId: String(prepared.data!.launchId),
      packageId: 'com.example.sandbox-editor', moduleId: 'editor' };
    expect(await call(FILE_VIEWER_CHANNELS.consumeEditor, payload)).toEqual(fail('DENIED'));
    // The legacy path API consumes its token; obtain a new one for a proper file session.
    const newLaunch = await call(FILE_VIEWER_CHANNELS.prepareEditor, request);
    const session = await call(FILE_VIEWER_CHANNELS.sessionOpen, { ...payload,
      launchId: String(newLaunch.data!.launchId) });
    expect(session.ok).toBe(true);
    expect(JSON.stringify(session)).not.toContain(dir);
    const ref = String(session.data!.sessionRef);
    const read = await call(FILE_VIEWER_CHANNELS.sessionRead, { sessionRef: ref, offset: 0, length: 100 });
    expect(Buffer.from(String(read.data!.base64), 'base64').toString()).toBe('original');
    expect(await call(FILE_VIEWER_CHANNELS.sessionStage, { sessionRef: ref, offset: 0,
      base64: Buffer.from('updated').toString('base64') })).toMatchObject({ ok: true });
    const receipt = await call(FILE_VIEWER_CHANNELS.sessionCommit, {
      sessionRef: ref, expectedRevision: String(session.data!.revision),
    });
    expect(receipt).toMatchObject({ ok: true });
        expect(await call(FILE_VIEWER_CHANNELS.sessionStatus, { sessionRef: ref })).toMatchObject({ ok: true });
    expect(await call(FILE_VIEWER_CHANNELS.sessionRenew, { sessionRef: ref })).toMatchObject({ ok: true });
    expect(await call(FILE_VIEWER_CHANNELS.sessionAbort, { sessionRef: ref })).toEqual({ ok: true, data: null });
    expect(await call(FILE_VIEWER_CHANNELS.sessionClose, { sessionRef: ref })).toEqual({ ok: true, data: null });
    expect(await call(FILE_VIEWER_CHANNELS.sessionRead, { sessionRef: ref, offset: 0, length: 1 }))
      .toEqual(fail('DENIED'));
  });

    it('revokes an open session when a package ceases to be admitted', async () => {
    let enabled = true;
    const { call, dir } = await bridge({ verifyEditor: async () => enabled });
    await writeFile(path.join(dir, 'report.docx'), 'before');
    const opened = await call(FILE_VIEWER_CHANNELS.openFromExplorer, { sessionId: 's', relativePath: 'report.docx' });
    const request = { ref: { kind: 'view', id: opened.data!.viewId },
      packageId: 'com.example.editor', moduleId: 'editor' };
    const prepared = await call(FILE_VIEWER_CHANNELS.prepareEditor, request);
    const created = await call(FILE_VIEWER_CHANNELS.sessionOpen, {
      launchId: String(prepared.data!.launchId), packageId: 'com.example.editor', moduleId: 'editor',
    });
    const sessionRef = String(created.data!.sessionRef);
    enabled = false;
    expect(await call(FILE_VIEWER_CHANNELS.sessionRead, { sessionRef, offset: 0, length: 8 })).toEqual(fail('REVOKED'));
    expect(await call(FILE_VIEWER_CHANNELS.sessionStage, { sessionRef, offset: 0, base64: 'YQ==' })).toEqual(fail('REVOKED'));
    expect(await call(FILE_VIEWER_CHANNELS.sessionCommit, {
      sessionRef, expectedRevision: String(created.data!.revision),
    })).toEqual(fail('REVOKED'));
    expect(await readFile(path.join(dir, 'report.docx'), 'utf8')).toBe('before');
    expect(await call(FILE_VIEWER_CHANNELS.sessionClose, { sessionRef })).toEqual({ ok: true, data: null });
  });

  it('serves only the trusted sender', async () => {
    const { call } = await bridge({ trusted: false });
    expect(await call(FILE_VIEWER_CHANNELS.read, { ref: { kind: 'library', id: 'lib-1' } })).toEqual(fail('DENIED'));
  });

  it('rejects any payload that carries a path or extra field', async () => {
    const { call, dir } = await bridge();
    const target = path.join(dir, 'a.txt');
    expect(await call(FILE_VIEWER_CHANNELS.read, { ref: { kind: 'view', id: 'x' }, path: target })).toEqual(
      fail('INVALID_REQUEST')
    );
    expect(await call(FILE_VIEWER_CHANNELS.read, { ref: { kind: 'path', id: target } })).toEqual(
      fail('INVALID_REQUEST')
    );
    expect(await call(FILE_VIEWER_CHANNELS.read, { ref: { kind: 'view', id: 'x'.repeat(200) } })).toEqual(
      fail('INVALID_REQUEST')
    );
    expect(await call(FILE_VIEWER_CHANNELS.openFromExplorer, { sessionId: 's', relativePath: 'a', extra: 1 })).toEqual(
      fail('INVALID_REQUEST')
    );
  });

  it('opens an Explorer file as an opaque id and reads it back', async () => {
    const { call, dir } = await bridge();
    const opened = await call(FILE_VIEWER_CHANNELS.openFromExplorer, { sessionId: 's', relativePath: 'a.txt' });
    expect(opened).toMatchObject({ ok: true, data: { name: 'a.txt' } });
    expect(JSON.stringify(opened)).not.toContain(dir);
    const read = await call(FILE_VIEWER_CHANNELS.read, { ref: { kind: 'view', id: opened.data!.viewId } });
    expect(read).toMatchObject({ ok: true, data: { name: 'a.txt', content: { kind: 'text', text: 'hello' } } });
    expect(JSON.stringify(read)).not.toContain(dir);
  });

  it('maps Explorer refusals to stable codes and never issues an id for a folder', async () => {
    const expired = await bridge({ explorer: explorerError('SESSION_EXPIRED') });
    const request = { sessionId: 's', relativePath: 'a' };
    expect(await expired.call(FILE_VIEWER_CHANNELS.openFromExplorer, request)).toEqual(fail('DENIED'));
    const missing = await bridge({ explorer: explorerError('NOT_FOUND') });
    expect(await missing.call(FILE_VIEWER_CHANNELS.openFromExplorer, request)).toEqual(fail('NOT_FOUND'));
    const { call } = await bridge();
    expect(await call(FILE_VIEWER_CHANNELS.openFromExplorer, { sessionId: 's', relativePath: 'folder' })).toEqual(
      fail('DENIED')
    );
  });

  it('answers NOT_FOUND for an unknown reference and reads a Library entry by id', async () => {
    const { call } = await bridge();
    expect(await call(FILE_VIEWER_CHANNELS.read, { ref: { kind: 'view', id: 'unknown' } })).toEqual(fail('NOT_FOUND'));
    expect(await call(FILE_VIEWER_CHANNELS.read, { ref: { kind: 'library', id: 'lib-1' } })).toMatchObject({
      ok: true,
      data: { content: { kind: 'text', text: 'hello' } },
    });
  });

  it('hands only data types to the operating system, never a script or program', async () => {
    const { call, openPath, dir } = await bridge();
    expect(await call(FILE_VIEWER_CHANNELS.openExternal, { ref: { kind: 'library', id: 'lib-js' } })).toEqual(
      fail('DENIED')
    );
    expect(openPath).not.toHaveBeenCalled();
    expect(await call(FILE_VIEWER_CHANNELS.openExternal, { ref: { kind: 'library', id: 'lib-png' } })).toEqual({
      ok: true,
      data: null,
    });
    expect(openPath).toHaveBeenCalledWith(path.join(dir, 'i.png'));
  });

    it('issues a one-use editor launch without exposing a path in the route', async () => {
    const { call, dir } = await bridge();
    await writeFile(path.join(dir, 'report.docx'), 'office fixture');
    const opened = await call(FILE_VIEWER_CHANNELS.openFromExplorer, {
      sessionId: 's', relativePath: 'report.docx',
    });
    expect(opened.ok).toBe(true);
    const request = {
      ref: { kind: 'view', id: opened.data!.viewId },
      packageId: 'com.tomni.document-studio',
      moduleId: 'document',
    };
    const prepared = await call(FILE_VIEWER_CHANNELS.prepareEditor, request);
    expect(prepared.ok).toBe(true);
    expect(JSON.stringify(prepared)).not.toContain(dir);
    const launchId = prepared.data!.launchId;
    const consumed = await call(FILE_VIEWER_CHANNELS.consumeEditor, {
      launchId, packageId: 'com.tomni.document-studio', moduleId: 'document',
    });
    expect(consumed).toEqual({ ok: true, data: { filePath: path.join(dir, 'report.docx') } });
    expect(await call(FILE_VIEWER_CHANNELS.consumeEditor, {
      launchId, packageId: 'com.tomni.document-studio', moduleId: 'document',
    })).toEqual(fail('DENIED'));
  });

  it('rejects unsupported editors and unrelated file kinds', async () => {
    const { call } = await bridge();
    const opened = await call(FILE_VIEWER_CHANNELS.openFromExplorer, {
      sessionId: 's', relativePath: 'a.txt',
    });
    const ref = { kind: 'view', id: opened.data!.viewId };
    expect(await call(FILE_VIEWER_CHANNELS.prepareEditor, {
      ref, packageId: 'com.other.editor', moduleId: 'document',
        })).toEqual(fail('DENIED'));
    expect(await call(FILE_VIEWER_CHANNELS.prepareEditor, {
      ref, packageId: 'com.tomni.document-studio', moduleId: 'document',
    })).toEqual(fail('DENIED'));
  });

  it('removes its handlers on unregister', async () => {
    const { unregister, handlers } = await bridge();
    expect(handlers.size).toBe(Object.keys(FILE_VIEWER_CHANNELS).length);
    unregister();
    expect(handlers.size).toBe(0);
  });
});
