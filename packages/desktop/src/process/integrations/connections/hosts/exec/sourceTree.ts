/**
 * @license
 * Copyright 2025 Tomny (github.com/VNDT1625/OmniAgent)
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * Content hash of a whole folder of a sealed package (docs/platform/blender-full-control-design.md task T3).
 *
 * A signed connector may ship its own server and add-on under `source/`. The approval must change when any file in
 * that folder changes, not only when the entry script does, so the folder is reduced to one digest that goes into
 * the approval lines (and from there into the approval hash), and into the add-on pin `dirSha256`.
 *
 * Fail closed: the walk refuses a symbolic link or junction (anywhere in the tree or above it inside the package),
 * a path that leaves the package, a missing folder, an entry that is neither a regular file nor a folder, an odd file
 * name, and a tree over the size limits. It never returns a partial digest.
 *
 * Digest format (version 1): SHA-256 over `tomni-source-tree-v1\0` followed, for every entry sorted by the UTF-8
 * bytes of its relative path (forward slashes), by the line `<kind>\0<path>\0<size>\0<sha256 of content>\n` where
 * `kind` is `file` or `dir` and a folder has size 0 and an empty content hash. File mode and timestamps are not part
 * of it. A release script that pins `dirSha256` must use the same format.
 */

import { createHash } from 'node:crypto';
import { constants } from 'node:fs';
import { lstat, open, readdir, realpath } from 'node:fs/promises';
import path from 'node:path';

export const SOURCE_TREE_LIMITS = Object.freeze({
  maxFiles: 2_000,
  maxFolders: 400,
  maxDepth: 12,
  maxFileBytes: 8 * 1024 * 1024,
  maxTotalBytes: 32 * 1024 * 1024,
});

export type SourceTreeResult =
  | Readonly<{ ok: true; digest: string; files: number; folders: number; bytes: number }>
  | Readonly<{ ok: false; reason: string }>;

class SourceTreeRefusal extends Error {}

const refuse = (reason: string): never => {
  throw new SourceTreeRefusal(reason);
};

/** A name with a separator, a control character or a character that Windows treats specially is never accepted. */
// oxlint-disable-next-line no-control-regex -- control characters are exactly what this refuses
const UNSAFE_NAME = /[\\/\u0000-\u001f:*?"<>|]/u;

const samePath = (left: string, right: string): boolean =>
  process.platform === 'win32' ? left.toLowerCase() === right.toLowerCase() : left === right;

const byteOrder = (left: string, right: string): number => Buffer.compare(Buffer.from(left), Buffer.from(right));

type TreeRecord = Readonly<{ kind: 'file' | 'dir'; path: string; size: number; sha256: string }>;

const readRegularFile = async (file: string, expectedSize: number, label: string): Promise<Buffer> => {
  // O_NOFOLLOW is absent on Windows (the constant is undefined there); the lstat above already refused links.
  const handle = await open(file, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
  try {
    const info = await handle.stat();
    if (!info.isFile() || info.size !== expectedSize) return refuse(`The file changed while it was read: ${label}`);
    const content = await handle.readFile();
    return content.length === expectedSize ? content : refuse(`The file changed while it was read: ${label}`);
  } finally {
    await handle.close();
  }
};

/**
 * Digest of the folder `directory` (an absolute path whose last part is not a link). Use `hashPackageDirectory` for a
 * folder of a package; this one is also used for the runnable copy, whose parents are Main's own.
 */
export const hashDirectoryTree = async (directory: string): Promise<SourceTreeResult> => {
  const records: TreeRecord[] = [];
  let files = 0;
  let folders = 0;
  let bytes = 0;
  const visit = async (absolute: string, relative: string, depth: number): Promise<void> => {
    if (depth > SOURCE_TREE_LIMITS.maxDepth) refuse('The source folder is nested too deeply.');
    const names = (await readdir(absolute)).toSorted(byteOrder);
    for (const name of names) {
      const childRelative = relative === '' ? name : `${relative}/${name}`;
      if (name === '' || name === '.' || name === '..' || UNSAFE_NAME.test(name)) {
        refuse(`The source folder has a file name that is not allowed: ${childRelative}`);
      }
      const childAbsolute = path.join(absolute, name);
      // oxlint-disable-next-line no-await-in-loop -- the walk is ordered and bounded
      const info = await lstat(childAbsolute);
      if (info.isSymbolicLink()) refuse(`The source folder contains a link: ${childRelative}`);
      if (info.isDirectory()) {
        folders += 1;
        if (folders > SOURCE_TREE_LIMITS.maxFolders) refuse('The source folder has too many folders.');
        records.push({ kind: 'dir', path: childRelative, size: 0, sha256: '' });
        // oxlint-disable-next-line no-await-in-loop -- depth-first, one folder at a time
        await visit(childAbsolute, childRelative, depth + 1);
        continue;
      }
      if (!info.isFile()) refuse(`The source folder contains an unsupported entry: ${childRelative}`);
      files += 1;
      if (files > SOURCE_TREE_LIMITS.maxFiles) refuse('The source folder has too many files.');
      if (info.size > SOURCE_TREE_LIMITS.maxFileBytes) refuse(`A source file is too large: ${childRelative}`);
      bytes += info.size;
      if (bytes > SOURCE_TREE_LIMITS.maxTotalBytes) refuse('The source folder is too large.');
      // oxlint-disable-next-line no-await-in-loop -- files are read one at a time, bounded
      const content = await readRegularFile(childAbsolute, info.size, childRelative);
      records.push({
        kind: 'file',
        path: childRelative,
        size: info.size,
        sha256: createHash('sha256').update(content).digest('hex'),
      });
    }
  };
  try {
    const root = await lstat(directory);
    if (root.isSymbolicLink() || !root.isDirectory())
      return { ok: false, reason: 'The source folder is not a plain folder.' };
    await visit(directory, '', 0);
  } catch (error) {
    return {
      ok: false,
      reason: error instanceof SourceTreeRefusal ? error.message : 'The source folder cannot be read completely.',
    };
  }
  const hash = createHash('sha256');
  hash.update('tomni-source-tree-v1\u0000');
  for (const item of records.toSorted((left, right) => byteOrder(left.path, right.path))) {
    hash.update(`${item.kind}\u0000${item.path}\u0000${item.size}\u0000${item.sha256}\n`);
  }
  return { ok: true, digest: hash.digest('hex'), files, folders, bytes };
};

/** `source` or a path below it: relative, forward slashes, no `..`, empty or `.` part. */
const isPackageFolderPath = (value: string): boolean =>
  (value === 'source' || value.startsWith('source/')) &&
  !value.includes('\\') &&
  !path.isAbsolute(value) &&
  !/^[A-Za-z]:/u.test(value) &&
  value.split('/').every((part) => part !== '' && part !== '.' && part !== '..');

/**
 * Digest of `relativeDirectory` (`source` or below) of the package at `packageDirectory`. Refuses a path that is not
 * relative to `source`, a folder that is missing, and any link on the way (the real path of the folder must equal the
 * path built from the real package directory, so a junction or symbolic link above or inside it fails).
 */
export const hashPackageDirectory = async (
  packageDirectory: string,
  relativeDirectory: string
): Promise<SourceTreeResult> => {
  if (!isPackageFolderPath(relativeDirectory)) {
    return { ok: false, reason: `The folder is not allowed: ${relativeDirectory}` };
  }
  let target: string;
  try {
    const packageRoot = await realpath(packageDirectory);
    target = path.resolve(packageRoot, relativeDirectory);
    const real = await realpath(target);
    if (!samePath(real, target))
      return { ok: false, reason: `The folder is reached through a link: ${relativeDirectory}` };
  } catch {
    return { ok: false, reason: `The folder is missing: ${relativeDirectory}` };
  }
  return hashDirectoryTree(target);
};
