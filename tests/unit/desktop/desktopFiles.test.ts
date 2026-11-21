import { afterEach, describe, expect, it, vi } from 'vitest';
import { mkdtemp, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createDesktopFiles } from '@process/system/desktopAgent/desktopFiles';
import { readTelegramArtifact, splitOutputArtifactManifest } from '@process/services/telegram/outgoingArtifacts';

const folders: string[] = [];
afterEach(async () => {
  await Promise.all(folders.splice(0).map((folder) => rm(folder, { recursive: true, force: true })));
});
const fixture = async () => {
  const workspace = await mkdtemp(path.join(tmpdir(), 'tomny-file-workspace-'));
  const outside = await mkdtemp(path.join(tmpdir(), 'tomny-file-selected-'));
  folders.push(workspace, outside);
  const source = path.join(outside, 'example.txt');
  await writeFile(source, 'Hello original text', 'utf8');
  const choice = {
    select: vi.fn(async () => source),
    approve: vi.fn(async () => true),
  };
  return { workspace, outside, source, choice, files: createDesktopFiles(choice, workspace) };
};

describe('Desktop selected file capabilities', () => {
  it('uses opaque short-lived handles and allows a user-chosen read without exposing the path', async () => {
    const f = await fixture();
    const picked = await f.files.pick();
    expect(picked.handle).toMatch(/^[a-f0-9-]{36}$/u);
    expect(picked.name).toBe('example.txt');
    expect(JSON.stringify(picked)).not.toContain(f.outside);
    expect(await f.files.read(picked.handle)).toMatchObject({ text: 'Hello original text' });
    f.files.revokeAll();
    await expect(f.files.read(picked.handle)).rejects.toThrow('DESKTOP_FILE_GRANT_EXPIRED');
  });

  it('rejects sharing if the person denies approval', async () => {
    const f = await fixture();
    const picked = await f.files.pick();
    f.choice.approve.mockResolvedValue(false);
    await expect(f.files.stageForConversation(picked.handle)).rejects.toThrow('DESKTOP_FILE_SEND_DENIED');
    await expect(readdir(f.workspace)).resolves.toEqual([]);
  });

  it('stages an explicitly approved output in the conversation outputs folder', async () => {
    const f = await fixture();
    const picked = await f.files.pick();
    const result = await f.files.stageForConversation(picked.handle);
    expect(result.relativePath).toMatch(/^outputs\/agent-[a-f0-9-]+-example\.txt$/u);
    expect(result.manifest).toContain(result.relativePath);
    expect(await readFile(path.join(f.workspace, result.relativePath), 'utf8')).toBe('Hello original text');
    expect(f.choice.approve).toHaveBeenCalledWith('send', 'example.txt', expect.any(String));
    const parsed = splitOutputArtifactManifest('Attached file\n' + result.manifest);
    expect(parsed.references).toEqual([result.relativePath]);
    const attached = await readTelegramArtifact(f.workspace, parsed.references[0]);
    expect(attached).toMatchObject({ name: path.basename(result.relativePath), size: 19, kind: 'document' });
  });

  it('requires a unique replacement and explicit confirmation before updating selected text', async () => {
    const f = await fixture();
    const picked = await f.files.pick();
    await expect(f.files.edit(picked.handle, 'missing', 'new')).rejects.toThrow('DESKTOP_EDIT_ANCHOR_NOT_UNIQUE');
    f.choice.approve.mockResolvedValue(false);
    await expect(f.files.edit(picked.handle, 'original', 'new')).rejects.toThrow('DESKTOP_FILE_EDIT_DENIED');
    expect(await readFile(f.source, 'utf8')).toBe('Hello original text');
    f.choice.approve.mockResolvedValue(true);
    const outcome = await f.files.edit(picked.handle, 'original', 'revised');
    expect(outcome.saved).toBe(true);
    expect(await readFile(f.source, 'utf8')).toBe('Hello revised text');
    expect(await readFile(path.join(f.outside, outcome.backup), 'utf8')).toBe('Hello original text');
    await expect(f.files.read(picked.handle)).rejects.toThrow('DESKTOP_FILE_GRANT_EXPIRED');
  });

  it('refuses editing inside the authorized workspace and detects file replacement', async () => {
    const f = await fixture();
    const internal = path.join(f.workspace, 'inside.txt');
    await writeFile(internal, 'Workspace body');
    f.choice.select.mockResolvedValue(internal);
    const item = await f.files.pick();
    await expect(f.files.edit(item.handle, 'Workspace', 'Changed')).rejects.toThrow(
      'DESKTOP_WORKSPACE_EDIT_REQUIRES_MTUI'
    );
    const external = path.join(f.outside, 'different.txt');
    await writeFile(external, 'A different file content');
    f.choice.select.mockResolvedValue(external);
    const another = await f.files.pick();
    await writeFile(external, 'A changed file content instead');
    await expect(f.files.read(another.handle)).rejects.toThrow('DESKTOP_FILE_CHANGED');
    expect((await stat(internal)).size).toBeGreaterThan(0);
  });
});
