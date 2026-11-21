/** User-selected, opaque file handles for desktop Computer Use. No model-authored filesystem paths. */
import { randomUUID } from 'node:crypto';
import { constants } from 'node:fs';
import { copyFile, lstat, mkdir, readFile, realpath, rename, rm, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { TOMNY_FILES_MARKER } from '@/common/config/constants';

const STAGE_EXT = /\.(?:png|jpe?g|gif|webp|pdf|txt|md|csv|json|docx|xlsx|pptx|mp4|webm|mov)$/iu;
const EDIT_EXT = /\.(?:txt|md|csv|json)$/iu;
const MAX_STAGE_BYTES = 20 * 1024 * 1024;
const MAX_TEXT_BYTES = 1024 * 1024;
const TTL_MS = 10 * 60_000;
const MAX_HANDLES = 20;

type Selected = { path: string; name: string; size: number; mtimeMs: number; validUntil: number };
export type DesktopFileChoice = {
  select: () => Promise<string | undefined>;
  approve: (operation: 'edit' | 'send', name: string, summary: string) => Promise<boolean>;
};
export type DesktopFileResult = { handle: string; name: string; bytes: number; expiresAt: number };
const isWithin = (root: string, candidate: string): boolean => {
  const relative = path.relative(root, candidate);
  return relative === '' || (!relative.startsWith('..') && !path.isAbsolute(relative));
};

export const createDesktopFiles = (choice: DesktopFileChoice, workspace?: string, clock: () => number = Date.now) => {
  const selected = new Map<string, Selected>();
  let queue: Promise<unknown> = Promise.resolve();
  const serial = <T>(fn: () => Promise<T>): Promise<T> => {
    const next = queue.then(fn, fn);
    queue = next.catch((): void => undefined);
    return next;
  };
  const verify = async (handle: string): Promise<Selected> => {
    const item = selected.get(handle);
    if (!item || clock() >= item.validUntil) {
      selected.delete(handle);
      throw new Error('DESKTOP_FILE_GRANT_EXPIRED');
    }
    const actual = await realpath(item.path);
    const info = await lstat(item.path);
    if (
      actual !== item.path ||
      !info.isFile() ||
      info.isSymbolicLink() ||
      info.size !== item.size ||
      info.mtimeMs !== item.mtimeMs
    ) {
      selected.delete(handle);
      throw new Error('DESKTOP_FILE_CHANGED');
    }
    return item;
  };
  const filePath = async (): Promise<string> => {
    const chosen = await choice.select();
    if (!chosen) throw new Error('DESKTOP_FILE_PICK_CANCELLED');
    const canonical = await realpath(chosen);
    const info = await lstat(canonical);
    if (!info.isFile() || info.size === 0 || info.size > MAX_STAGE_BYTES) throw new Error('DESKTOP_FILE_SIZE_DENIED');
    return canonical;
  };
  return {
    pick: (): Promise<DesktopFileResult> =>
      serial(async () => {
        const canonical = await filePath();
        const info = await stat(canonical);
        if (selected.size >= MAX_HANDLES) throw new Error('DESKTOP_FILE_HANDLE_LIMIT');
        const handle = randomUUID();
        const file: Selected = {
          path: canonical,
          name: path.basename(canonical),
          size: info.size,
          mtimeMs: info.mtimeMs,
          validUntil: clock() + TTL_MS,
        };
        selected.set(handle, file);
        return { handle, name: file.name, bytes: file.size, expiresAt: file.validUntil };
      }),
    read: (handle: string): Promise<{ name: string; text: string }> =>
      serial(async () => {
        const file = await verify(handle);
        if (file.size > MAX_TEXT_BYTES || !EDIT_EXT.test(file.name)) throw new Error('DESKTOP_FILE_NOT_TEXT');
        const bytes = await readFile(file.path);
        let content: string;
        try {
          content = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
        } catch {
          throw new Error('DESKTOP_FILE_NOT_UTF8');
        }
        if (content.length > 80_000) throw new Error('DESKTOP_FILE_TEXT_LIMIT');
        return { name: file.name, text: content };
      }),
    edit: (handle: string, before: string, after: string): Promise<{ saved: boolean; backup: string }> =>
      serial(async () => {
        const file = await verify(handle);
        if (!EDIT_EXT.test(file.name) || file.size > MAX_TEXT_BYTES) throw new Error('DESKTOP_FILE_EDIT_DENIED');
        if (!before || before.length > 4000 || after.length > 10000) throw new Error('DESKTOP_EDIT_SIZE_DENIED');
        if (workspace) {
          const workspaceRoot = await realpath(workspace).catch(() => '');
          if (workspaceRoot && isWithin(workspaceRoot, file.path)) {
            throw new Error('DESKTOP_WORKSPACE_EDIT_REQUIRES_MTUI');
          }
        }
        const original = new TextDecoder('utf-8', { fatal: true }).decode(await readFile(file.path));
        const at = original.indexOf(before);
        if (at < 0 || original.indexOf(before, at + before.length) >= 0) {
          throw new Error('DESKTOP_EDIT_ANCHOR_NOT_UNIQUE');
        }
        if (
          !(await choice.approve(
            'edit',
            file.name,
            'Replace one exact text fragment; keep a backup beside the original file.'
          ))
        ) {
          throw new Error('DESKTOP_FILE_EDIT_DENIED');
        }
        await verify(handle);
        const updated = original.slice(0, at) + after + original.slice(at + before.length);
        if (Buffer.byteLength(updated, 'utf8') > MAX_TEXT_BYTES) throw new Error('DESKTOP_FILE_EDIT_TOO_LARGE');
        const backupPath = file.path + '.tomny-backup-' + randomUUID();
        const tempPath = file.path + '.tomny-new-' + randomUUID();
        await copyFile(file.path, backupPath, constants.COPYFILE_EXCL);
        try {
          await writeFile(tempPath, updated, { flag: 'wx', mode: 0o600 });
          await verify(handle);
          await rename(tempPath, file.path);
        } catch (error) {
          await rm(tempPath, { force: true }).catch((): void => undefined);
          throw error;
        }
        selected.delete(handle);
        return { saved: true, backup: path.basename(backupPath) };
      }),
    stageForConversation: (handle: string): Promise<{ name: string; relativePath: string; manifest: string }> =>
      serial(async () => {
        const file = await verify(handle);
        if (!workspace) throw new Error('DESKTOP_CONVERSATION_WORKSPACE_REQUIRED');
        if (!STAGE_EXT.test(file.name)) throw new Error('DESKTOP_FILE_TYPE_DENIED');
        if (
          !(await choice.approve(
            'send',
            file.name,
            'Copy this selected file into the conversation outputs folder. The assistant may attach it to its response.'
          ))
        ) {
          throw new Error('DESKTOP_FILE_SEND_DENIED');
        }
        await verify(handle);
        const root = await realpath(workspace);
        const output = path.join(root, 'outputs');
        await mkdir(output, { recursive: true });
        if (!isWithin(root, await realpath(output))) throw new Error('DESKTOP_OUTPUT_PATH_DENIED');
        const safeName = file.name.replace(/[^A-Za-z0-9._-]/gu, '_').slice(-100);
        const outputName = 'agent-' + randomUUID() + '-' + safeName;
        const destination = path.join(output, outputName);
        await copyFile(file.path, destination, constants.COPYFILE_EXCL);
        const relativePath = 'outputs/' + outputName;
        return { name: file.name, relativePath, manifest: TOMNY_FILES_MARKER + '\n' + relativePath };
      }),
    revokeAll: (): void => selected.clear(),
  };
};
export type DesktopFiles = ReturnType<typeof createDesktopFiles>;
