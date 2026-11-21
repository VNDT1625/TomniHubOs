import { afterEach, describe, expect, it } from 'vitest';
import { mkdtemp, readFile, rm, mkdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createDesktopAudit } from '@process/system/desktopAgent/desktopAudit';

const folders: string[] = [];
afterEach(async () => {
  await Promise.all(folders.splice(0).map((folder) => rm(folder, { recursive: true, force: true })));
});
describe('Computer Use durable security receipts', () => {
  it('records window/action/phase but never user-entered text or raw conversation id', async () => {
    const folder = await mkdtemp(join(tmpdir(), 'desktop-audit-test-'));
    folders.push(folder);
    const audit = createDesktopAudit(folder, 'private-conversation-id');
    await Promise.all([audit('type', 'requested', '101'), audit('type', 'completed', '101')]);
    const content = await readFile(join(folder, 'security', 'desktop-control.ndjson'), 'utf8');
    const entries: unknown[] = content
      .trim()
      .split('\n')
      .map((line) => JSON.parse(line));
    expect(entries).toHaveLength(2);
    expect(entries[0]).toMatchObject({ action: 'type', phase: 'requested', windowId: '101' });
    expect(content).not.toContain('private-conversation-id');
  });

  it('fails closed once the bounded audit log has no remaining space', async () => {
    const folder = await mkdtemp(join(tmpdir(), 'desktop-audit-limit-'));
    folders.push(folder);
    await mkdir(join(folder, 'security'), { recursive: true });
    await writeFile(join(folder, 'security', 'desktop-control.ndjson'), Buffer.alloc(4 * 1024 * 1024));
    const audit = createDesktopAudit(folder, 'session');
    await expect(audit('click', 'requested', '101')).rejects.toThrow('DESKTOP_AUDIT_CAPACITY_EXCEEDED');
  });
});
