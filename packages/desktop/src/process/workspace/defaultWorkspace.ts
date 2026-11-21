/**
 * @license
 * Copyright 2025 Tomny (github.com/VNDT1625/OmniAgent)
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * Single source of truth for the workspace a new chat starts in when the user did not pick one.
 *
 * Order: the workspace the user attached most recently, then the folder set in Settings, then the
 * built-in stable folder. A remembered or configured folder that no longer exists is skipped, and a
 * stale remembered value is cleared, so new chats never fall back to a per-conversation folder.
 * Conversations that already have a workspace keep it; this module never moves files.
 *
 * Process boundary: Main-process module. Uses only node:path; disk and config access are injected.
 */

import type { DefaultWorkspaceNotice, DefaultWorkspaceStatus } from '@/common/config/storage';
import path from 'node:path';

/** Name of the built-in folder under `<userData>/workspaces/`. Stable across conversations. */
export const DEFAULT_WORKSPACE_DIRNAME = 'default';

const MAX_WORKSPACE_PATH_LENGTH = 2048;

/** True when the value holds an ASCII control character (code point below 0x20). */
const hasControlCharacter = (value: string): boolean => [...value].some((char) => char.charCodeAt(0) < 0x20);

export type DefaultWorkspaceFileSystem = {
  /** Resolves true only for an existing directory. Errors count as missing. */
  isDirectory(target: string): Promise<boolean>;
  /** Creates the folder and its parents; succeeds when it already exists. */
  ensureDirectory(target: string): Promise<void>;
};

export type DefaultWorkspaceStore = {
  readRemembered(): Promise<string | undefined>;
  writeRemembered(value: string | undefined): Promise<void>;
  readConfigured(): Promise<string | undefined>;
  writeConfigured(value: string | undefined): Promise<void>;
};

export type DefaultWorkspaceOptions = {
  store: DefaultWorkspaceStore;
  fs: DefaultWorkspaceFileSystem;
  /** Stable app-owned folder used when nothing else is usable. Created on demand. */
  builtinPath: string;
  /** Folders that hold per-conversation or per-surface scratch data. They are never a workspace. */
  ephemeralRoots: readonly string[];
  /** Called when a stale folder was skipped, so the UI can tell the user once. */
  onNotice?: (status: DefaultWorkspaceStatus) => void;
};

export type DefaultWorkspaceManager = {
  /** Folder for a new chat. Clears stale remembered state and creates the built-in folder when used. */
  resolve(): Promise<DefaultWorkspaceStatus>;
  /** Records a folder the user attached. Ignored unless it is an existing, allowed directory. */
  rememberUsed(folder: string): Promise<void>;
  /** Clears the remembered folder, or only when it matches `folder`. */
  forgetRemembered(folder?: string): Promise<void>;
  /** Sets the Settings default folder, or `null` to return to the built-in folder. */
  setConfigured(folder: string | null): Promise<DefaultWorkspaceStatus>;
};

const comparable = (value: string): string => (process.platform === 'win32' ? value.toLowerCase() : value);

const isSameOrInside = (candidate: string, root: string): boolean => {
  const relative = path.relative(comparable(root), comparable(candidate));
  const first = relative.split(/[\\/]/)[0];
  return relative === '' || (first !== '..' && !path.isAbsolute(relative));
};

/**
 * Returns a canonical absolute folder path, or undefined when the value must not act as a workspace.
 * Rejects non-strings, control characters, relative paths, over-long values, and scratch roots.
 */
export const normalizeWorkspacePath = (value: unknown, ephemeralRoots: readonly string[]): string | undefined => {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > MAX_WORKSPACE_PATH_LENGTH || hasControlCharacter(trimmed)) return undefined;
  if (!path.isAbsolute(trimmed)) return undefined;
  const resolved = path.resolve(trimmed);
  if (ephemeralRoots.some((root) => isSameOrInside(resolved, path.resolve(root)))) return undefined;
  return resolved;
};

/** Creates the resolver with injected disk and config access, so every rule is testable without Electron. */
export const createDefaultWorkspaceManager = (options: DefaultWorkspaceOptions): DefaultWorkspaceManager => {
  const { store, fs, ephemeralRoots } = options;
  const builtinPath = path.resolve(options.builtinPath);
  const normalize = (value: unknown): string | undefined => normalizeWorkspacePath(value, ephemeralRoots);
  const usable = async (value: unknown): Promise<string | undefined> => {
    const normalized = normalize(value);
    return normalized && (await fs.isDirectory(normalized)) ? normalized : undefined;
  };
  // Announce each distinct stale state once; a later resolution without a notice re-arms the announcement.
  let announcedNotice: string | undefined;
  const finish = (status: DefaultWorkspaceStatus): DefaultWorkspaceStatus => {
    const key = status.notice ? `${status.notice}:${status.missingPath ?? ''}` : undefined;
    if (key && key !== announcedNotice) options.onNotice?.(status);
    announcedNotice = key;
    return status;
  };

  const resolve = async (): Promise<DefaultWorkspaceStatus> => {
    const rememberedRaw = await store.readRemembered();
    const configuredRaw = await store.readConfigured();
    const configuredPath = normalize(configuredRaw);
    const missing: { notice?: DefaultWorkspaceNotice; missingPath?: string } = {};

    const remembered = await usable(rememberedRaw);
    if (remembered) {
      return finish({
        path: remembered,
        source: 'remembered',
        builtinPath,
        ...(configuredPath ? { configuredPath } : {}),
      });
    }
    if (rememberedRaw !== undefined) {
      // Clear the stale value so it cannot come back on the next chat.
      await store.writeRemembered(undefined);
      missing.notice = 'rememberedMissing';
      const name = normalize(rememberedRaw);
      if (name) missing.missingPath = name;
    }

    const configured = configuredPath && (await fs.isDirectory(configuredPath)) ? configuredPath : undefined;
    if (configured) {
      return finish({ path: configured, source: 'configured', builtinPath, configuredPath: configured, ...missing });
    }
    if (configuredRaw !== undefined) {
      // A configured value that is missing on disk stays in Settings; an invalid one is cleared.
      missing.notice ??= 'configuredMissing';
      if (configuredPath) missing.missingPath ??= configuredPath;
      else await store.writeConfigured(undefined);
    }

    await fs.ensureDirectory(builtinPath);
    return finish({
      path: builtinPath,
      source: 'builtin',
      builtinPath,
      ...(configuredPath ? { configuredPath } : {}),
      ...missing,
    });
  };

  return {
    resolve,
    rememberUsed: async (folder) => {
      const normalized = await usable(folder);
      if (!normalized) return;
      await store.writeRemembered(normalized);
    },
    forgetRemembered: async (folder) => {
      if (folder !== undefined) {
        const current = normalize(await store.readRemembered());
        const target = normalize(folder);
        if (!current || !target || comparable(current) !== comparable(target)) return;
      }
      await store.writeRemembered(undefined);
    },
    setConfigured: async (folder) => {
      if (folder === null) {
        await store.writeConfigured(undefined);
      } else {
        const normalized = normalize(folder);
        if (!normalized) throw new Error('Choose an absolute folder outside app scratch storage.');
        if (!(await fs.isDirectory(normalized))) throw new Error('The selected folder does not exist.');
        await store.writeConfigured(normalized);
      }
      return resolve();
    },
  };
};
