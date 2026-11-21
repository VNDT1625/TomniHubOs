/**
 * @license
 * Copyright 2025 Tomny (github.com/VNDT1625/OmniAgent)
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * The folder the Blender agent works in (design 3.9 and task T21): where it is by default, how a choice made in
 * Settings is validated, how the sub-folders are created, and the root list handed to the path gate.
 *
 * Defaults need no setup: the first time they are needed Main creates `<Documents>/Tomni/Blender/{exports,references,
 * checkpoints,renders}`. "Documents" is whatever the operating system says it is (a OneDrive or redirected folder is
 * followed, not guessed from the home folder); when that folder is unusable (a network share, read-only, missing) the
 * data folder falls back to `<userData>/connectors/blender/data` and the person is told. Creating a folder is
 * idempotent and never overwrites, moves or deletes anything that exists.
 *
 * Everything with side effects goes through injected ports, so the module is tested without Electron or a real disk.
 */

import fs from 'node:fs';
import path from 'node:path';
import { randomBytes } from 'node:crypto';
import {
  BLENDER_DATA_SUBFOLDERS,
  type BlenderDataFolderErrorCode,
  type BlenderDataFolderNotice,
  type BlenderDataFolderSource,
  type BlenderDataFolderStatus,
  type BlenderDataSubfolder,
} from '@/common/integrations/connectors/blenderDataFolder';
import type { PathResolver } from './pathResolver';
import {
  checkResolvedSyntax,
  isInsidePath,
  parsePathSyntax,
  type PathDenyReason,
  type PathPlatform,
} from './pathSyntax';

/** Folder names under Documents: `Documents/Tomni/Blender`. One folder per app; Unity will add a sibling. */
export const DATA_FOLDER_VENDOR_DIR = 'Tomni';
export const DATA_FOLDER_APP_DIR = 'Blender';
/** Below `<userData>`, used only when the default cannot be created. Not the `runtime/` folder, which is never a root. */
export const FALLBACK_DATA_FOLDER_SEGMENTS = ['connectors', 'blender', 'data'] as const;

/**
 * Longest data-folder path accepted. Windows keeps 60 characters of the 260 limit free for `checkpoints\<name>.blend`
 * because Blender and several exporters still fail on longer paths; POSIX is far more generous.
 */
export const MAX_DATA_FOLDER_CHARS: Readonly<Record<PathPlatform, number>> = { win32: 200, posix: 1024 };

export type DataRootFs = {
  /** `mkdir -p`. Must not fail when the folder exists. */
  mkdirp: (directory: string) => Promise<void>;
  /** Creates and removes one uniquely named empty file inside `directory`; false when that fails. */
  probeWritable: (directory: string) => Promise<boolean>;
};

export type DataRootPorts = Readonly<{
  os: NodeJS.Platform;
  /** The operating system's Documents folder (Electron `app.getPath('documents')`), or undefined when it has none. */
  documentsDir: () => string | undefined;
  homeDir: string;
  userData: string;
  /** Resolved deny zones (`buildDenyZones` then `resolveDenyZones`). */
  zones: readonly string[];
  resolver: PathResolver;
  fs: DataRootFs;
}>;

export const platformOf = (os: NodeJS.Platform): PathPlatform => (os === 'win32' ? 'win32' : 'posix');

/** Real-disk implementation of {@link DataRootFs}. */
export const createNodeDataRootFs = (): DataRootFs => ({
  mkdirp: async (directory) => {
    await fs.promises.mkdir(directory, { recursive: true });
  },
  probeWritable: async (directory) => {
    const probe = path.join(directory, `.tomni-write-probe-${randomBytes(6).toString('hex')}`);
    try {
      const handle = await fs.promises.open(probe, 'wx');
      await handle.close();
      await fs.promises.unlink(probe);
      return true;
    } catch {
      return false;
    }
  },
});

const joiner = (platform: PathPlatform): typeof path.win32 => (platform === 'win32' ? path.win32 : path.posix);

const syntaxError = (reason: PathDenyReason): BlenderDataFolderErrorCode => {
  switch (reason) {
    case 'unc':
    case 'device-namespace':
      return 'NETWORK_PATH';
    case 'relative-no-base':
    case 'drive-relative':
      return 'NOT_ABSOLUTE';
    default:
      return 'INVALID_PATH';
  }
};

const isDriveRoot = (normalized: string, platform: PathPlatform): boolean =>
  platform === 'win32' ? /^[A-Z]:\\$/u.test(normalized) : normalized === '/';

export type DataFolderCheck = { ok: true; path: string } | { ok: false; error: BlenderDataFolderErrorCode };

/**
 * Shared steps of every candidate root: plain absolute local path, resolvable, an existing directory, and not a drive
 * root. Returns the resolved spelling. Does not create or write anything. `maxChars` bounds the length when given.
 */
const resolveExistingDirectory = async (
  raw: unknown,
  ports: DataRootPorts,
  maxChars: number | undefined
): Promise<DataFolderCheck> => {
  const platform = platformOf(ports.os);
  const parsed = parsePathSyntax(raw, platform);
  if (parsed.ok === false) return { ok: false, error: syntaxError(parsed.reason) };
  if (isDriveRoot(parsed.path, platform)) return { ok: false, error: 'DRIVE_ROOT' };
  if (maxChars !== undefined && parsed.path.length > maxChars) return { ok: false, error: 'TOO_LONG' };
  const resolved = await ports.resolver(parsed.path);
  if (resolved === undefined) return { ok: false, error: 'UNRESOLVABLE' };
  if (resolved.exists === 'none') return { ok: false, error: 'NOT_FOUND' };
  if (resolved.exists !== 'dir') return { ok: false, error: 'NOT_A_DIRECTORY' };
  // A link can point at a network share or a drive root; judge the place it really is.
  const real = checkResolvedSyntax(resolved.canonical, platform);
  if (real.ok === false) return { ok: false, error: syntaxError(real.reason) };
  if (isDriveRoot(real.path, platform)) return { ok: false, error: 'DRIVE_ROOT' };
  if (maxChars !== undefined && real.path.length > maxChars) return { ok: false, error: 'TOO_LONG' };
  return { ok: true, path: real.path };
};

/**
 * Whether a folder is too sensitive or too broad to be the data folder: inside a deny zone, or containing one (the home
 * folder, `C:\Users`, `AppData` all contain a zone), or the home folder itself.
 */
const isProtectedLocation = (candidate: string, ports: DataRootPorts): boolean => {
  const platform = platformOf(ports.os);
  if (isInsidePath(ports.homeDir, candidate, platform)) return true;
  return ports.zones.some((zone) => isInsidePath(candidate, zone, platform) || isInsidePath(zone, candidate, platform));
};

/**
 * Creates the sub-folders in an existing data folder. Idempotent. Refuses a sub-folder that is a file, or a link that
 * leads out of the data folder (a swapped-in junction would otherwise turn `exports` into any folder on the disk).
 */
export const ensureDataLayout = async (
  root: string,
  ports: DataRootPorts
): Promise<{ ok: true; folders: Record<BlenderDataSubfolder, string> } | { ok: false; error: 'LAYOUT_FAILED' }> => {
  const platform = platformOf(ports.os);
  const join = joiner(platform).join;
  const folders = {} as Record<BlenderDataSubfolder, string>;
  for (const name of BLENDER_DATA_SUBFOLDERS) {
    const target = join(root, name);
    try {
      const before = await ports.resolver(target);
      if (before === undefined || before.exists === 'file' || before.exists === 'other') {
        return { ok: false, error: 'LAYOUT_FAILED' };
      }
      if (before.exists === 'none') await ports.fs.mkdirp(target);
      const after = await ports.resolver(target);
      if (after === undefined || after.exists !== 'dir' || !isInsidePath(after.canonical, root, platform)) {
        return { ok: false, error: 'LAYOUT_FAILED' };
      }
      folders[name] = after.canonical;
    } catch {
      return { ok: false, error: 'LAYOUT_FAILED' };
    }
  }
  return { ok: true, folders };
};

/**
 * Validates a folder the person chose in Settings (design 3.9): absolute, plain local path, not a drive root, not a
 * network path or device namespace, not too long, not protected, an existing directory, and writable. The sub-folders
 * are created as part of the writable proof. Returns the resolved spelling to store.
 */
export const validateDataFolderChoice = async (raw: unknown, ports: DataRootPorts): Promise<DataFolderCheck> => {
  const existing = await resolveExistingDirectory(raw, ports, MAX_DATA_FOLDER_CHARS[platformOf(ports.os)]);
  if (existing.ok === false) return existing;
  if (isProtectedLocation(existing.path, ports)) return { ok: false, error: 'PROTECTED_LOCATION' };
  if (!(await ports.fs.probeWritable(existing.path))) return { ok: false, error: 'NOT_WRITABLE' };
  const layout = await ensureDataLayout(existing.path, ports);
  if (layout.ok === false) return layout;
  return { ok: true, path: existing.path };
};

/** `<Documents>/Tomni/Blender`, or undefined when the system has no Documents folder. */
export const defaultDataFolderPath = (ports: DataRootPorts): string | undefined => {
  const documents = ports.documentsDir();
  if (documents === undefined) return undefined;
  const platform = platformOf(ports.os);
  if (!parsePathSyntax(documents, platform).ok) return undefined;
  return joiner(platform).join(documents, DATA_FOLDER_VENDOR_DIR, DATA_FOLDER_APP_DIR);
};

export const fallbackDataFolderPath = (ports: DataRootPorts): string =>
  joiner(platformOf(ports.os)).join(ports.userData, ...FALLBACK_DATA_FOLDER_SEGMENTS);

export type DataFolderResolution = Readonly<{
  status: BlenderDataFolderStatus;
  folders: Record<BlenderDataSubfolder, string>;
}>;

/** Creates (idempotently) and checks the default or fallback folder. Returns the resolved root. */
const prepareManagedFolder = async (
  target: string,
  ports: DataRootPorts,
  options: Readonly<{ checkProtected: boolean }>
): Promise<{ ok: true; path: string; folders: Record<BlenderDataSubfolder, string> } | { ok: false }> => {
  try {
    const platform = platformOf(ports.os);
    if (!parsePathSyntax(target, platform).ok) return { ok: false };
    await ports.fs.mkdirp(target);
    const existing = await resolveExistingDirectory(target, ports, MAX_DATA_FOLDER_CHARS[platform]);
    if (existing.ok === false) return { ok: false };
    // The fallback sits inside `<userData>` on purpose; the default must not land in a protected place (a redirected
    // Documents that points at a system folder, for example).
    if (options.checkProtected && isProtectedLocation(existing.path, ports)) return { ok: false };
    if (!(await ports.fs.probeWritable(existing.path))) return { ok: false };
    const layout = await ensureDataLayout(existing.path, ports);
    return layout.ok ? { ok: true, path: existing.path, folders: layout.folders } : { ok: false };
  } catch {
    return { ok: false };
  }
};

/**
 * The folder in force. Order: the person's saved choice if it still validates, else the default under Documents, else
 * the fallback under `<userData>`. Returns `undefined` only when even the fallback cannot be created.
 */
export const resolveDataFolder = async (
  configured: unknown,
  ports: DataRootPorts
): Promise<DataFolderResolution | undefined> => {
  let notice: BlenderDataFolderNotice | undefined;
  const configuredPath = typeof configured === 'string' && configured !== '' ? configured : undefined;
  if (configuredPath !== undefined) {
    const checked = await validateDataFolderChoice(configuredPath, ports);
    if (checked.ok) {
      const layout = await ensureDataLayout(checked.path, ports);
      if (layout.ok) {
        return {
          status: { path: checked.path, source: 'custom', configuredPath },
          folders: layout.folders,
        };
      }
    }
    notice = 'configuredInvalid';
  }
  const withNotice = (
    source: BlenderDataFolderSource,
    prepared: { path: string; folders: Record<BlenderDataSubfolder, string> },
    extra?: BlenderDataFolderNotice
  ): DataFolderResolution => {
    const shown = extra ?? notice;
    return {
      status: {
        path: prepared.path,
        source,
        ...(configuredPath === undefined ? {} : { configuredPath }),
        ...(shown === undefined ? {} : { notice: shown }),
      },
      folders: prepared.folders,
    };
  };
  const preferred = defaultDataFolderPath(ports);
  if (preferred !== undefined) {
    const prepared = await prepareManagedFolder(preferred, ports, { checkProtected: true });
    if (prepared.ok) return withNotice('default', prepared);
  }
  const fallback = await prepareManagedFolder(fallbackDataFolderPath(ports), ports, { checkProtected: false });
  return fallback.ok ? withNotice('fallback', fallback, 'defaultUnavailable') : undefined;
};

export type PathRootKind = 'data' | 'workspace';
export type PathRoot = Readonly<{ kind: PathRootKind; path: string }>;

/**
 * Resolves a conversation's workspace to a root. Looser than the data folder on purpose: the person already chose this
 * folder to work in, and the gate's deny zones still apply to every path inside it. Network paths, device namespaces,
 * drive roots and non-directories are refused.
 */
export const workspaceRoot = async (raw: unknown, ports: DataRootPorts): Promise<PathRoot | undefined> => {
  const checked = await resolveExistingDirectory(raw, ports, undefined);
  return checked.ok ? { kind: 'workspace', path: checked.path } : undefined;
};

/**
 * The roots handed to the path gate and, as `roots.set`, to the bridge: the data folder plus the workspaces in use. The
 * bridge keeps the union as an outer limit; the Main gate applies the one conversation's roots.
 */
export const buildPathRoots = async (
  resolution: DataFolderResolution,
  workspaces: readonly string[],
  ports: DataRootPorts
): Promise<PathRoot[]> => {
  const roots: PathRoot[] = [{ kind: 'data', path: resolution.status.path }];
  const platform = platformOf(ports.os);
  for (const workspace of workspaces) {
    const root = await workspaceRoot(workspace, ports);
    if (root === undefined) continue;
    const duplicate = roots.some(
      (existing) => isInsidePath(root.path, existing.path, platform) && isInsidePath(existing.path, root.path, platform)
    );
    if (!duplicate) roots.push(root);
  }
  return roots;
};
