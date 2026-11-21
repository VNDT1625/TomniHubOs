import { mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createFileSessionStore } from '@process/integrations/fileViewer/fileSessions';

const roots: string[] = [];
const fixture = async (content = 'before') => {
  const root = await realpath(await mkdtemp(path.join(os.tmpdir(), 'tomni-file-session-')));
  roots.push(root);
  const filePath = path.join(root, 'document.docx');
  await writeFile(filePath, content);
  return { root, filePath };
};
afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

describe('Main file-session@1', () => {
  it('opens, reads chunks, stages a complete replacement and returns a persisted receipt', async () => {
    const { root, filePath } = await fixture();
    const audit = path.join(root, 'audit', 'sessions.jsonl');
    const sessions = createFileSessionStore(audit);
    const initial = await sessions.issue(filePath, 7, 'com.tomni.document-studio', 'document');
    expect(initial).toMatchObject({ name: 'document.docx', mode: 'edit', sizeBytes: 6 });
    expect(JSON.stringify(initial)).not.toContain(filePath);
    const before = await sessions.read(initial.sessionRef, 7, 0, 256);
    expect(Buffer.from(before.base64, 'base64').toString()).toBe('before');
    sessions.stage(initial.sessionRef, 7, 0, Buffer.from('after').toString('base64'));
    const receipt = await sessions.commit(initial.sessionRef, 7, initial.revision);
    expect(receipt).toMatchObject({ sizeBytes: 5 });
    expect(receipt.revision).not.toBe(initial.revision);
    expect(await readFile(filePath, 'utf8')).toBe('after');
    expect(await readFile(audit, 'utf8')).toContain(receipt.receiptId);
    expect((await sessions.read(initial.sessionRef, 7, 0, 256)).revision).toBe(receipt.revision);
    expect(sessions.close(initial.sessionRef, 7)).toBeNull();
    await expect(sessions.read(initial.sessionRef, 7, 0, 1)).rejects.toMatchObject({ code: 'DENIED' });
  });

  it('does not let another window use a session ref', async () => {
    const { filePath } = await fixture();
    const sessions = createFileSessionStore();
    const grant = await sessions.issue(filePath, 7, 'com.example.editor', 'editor');
    await expect(sessions.read(grant.sessionRef, 8, 0, 1)).rejects.toMatchObject({ code: 'DENIED' });
    expect(() => sessions.stage(grant.sessionRef, 8, 0, 'YQ==')).toThrow('DENIED');
    expect(() => sessions.close(grant.sessionRef, 8)).toThrow('DENIED');
    expect(await readFile(filePath, 'utf8')).toBe('before');
  });

  it('refuses stale edits without overwriting external changes', async () => {
    const { filePath } = await fixture();
    const sessions = createFileSessionStore();
    const grant = await sessions.issue(filePath, 7, 'com.example.editor', 'editor');
    sessions.stage(grant.sessionRef, 7, 0, Buffer.from('ours').toString('base64'));
    await writeFile(filePath, 'external');
    await expect(sessions.commit(grant.sessionRef, 7, grant.revision)).rejects.toMatchObject({ code: 'CONFLICT' });
    expect(await readFile(filePath, 'utf8')).toBe('external');
    sessions.close(grant.sessionRef, 7);
  });

    it('supports zero-byte edits, abort, status, renewal and idempotent commit receipts', async () => {
    const { filePath } = await fixture('before');
    const sessions = createFileSessionStore();
    const grant = await sessions.issue(filePath, 7, 'com.example.editor', 'editor');
    sessions.stage(grant.sessionRef, 7, 0, Buffer.from('discard').toString('base64'));
    expect(sessions.abort(grant.sessionRef, 7)).toBeNull();
    expect((await sessions.status(grant.sessionRef, 7)).stagedBytes).toBe(0);
    expect((await sessions.renew(grant.sessionRef, 7)).expiresAt).toBeGreaterThan(Date.now());
    sessions.stage(grant.sessionRef, 7, 0, '');
    const receipt = await sessions.commit(grant.sessionRef, 7, grant.revision, 'zero-file-transaction');
    expect(receipt.sizeBytes).toBe(0);
    expect(await readFile(filePath)).toHaveLength(0);
    const repeated = await sessions.commit(grant.sessionRef, 7, grant.revision, 'zero-file-transaction');
    expect(repeated).toEqual(receipt);
  });

  it('rejects invalid offsets, non-canonical base64, and empty commits', async () => {
    const { filePath } = await fixture();
    const sessions = createFileSessionStore();
    const grant = await sessions.issue(filePath, 7, 'com.example.editor', 'editor');
    expect(() => sessions.stage(grant.sessionRef, 7, 1, 'YQ==')).toThrow('INVALID_REQUEST');
    expect(() => sessions.stage(grant.sessionRef, 7, 0, 'a')).toThrow('INVALID_REQUEST');
    await expect(sessions.read(grant.sessionRef, 7, -1, 1)).rejects.toMatchObject({ code: 'INVALID_REQUEST' });
    await expect(sessions.commit(grant.sessionRef, 7, grant.revision)).rejects.toMatchObject({
      code: 'INVALID_REQUEST',
    });
    expect(await readFile(filePath, 'utf8')).toBe('before');
  });
});
