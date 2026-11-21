/**
 * @license
 * Copyright 2025 Tomny (github.com/VNDT1625/OmniAgent)
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * File-system half of the Blender path gate (design 3.9, task T6): turns a normalised absolute path into its canonical
 * spelling with every symlink, junction and 8.3 short name resolved, even when the file does not exist yet.
 *
 * Method: resolve the deepest ancestor that exists with the operating system's own resolver, then append the missing
 * tail unchanged. A dangling link is refused instead of treated as "missing", because writing through it would create
 * the target wherever it points. Nothing is created, written or deleted here.
 *
 * Residual risk, stated plainly: the answer is a snapshot. A link swapped in after the check is not seen; the add-on
 * checks again with its own copy right before it touches the file, and hard links cannot be detected at all.
 */

import fs from 'node:fs';
import { promisify } from 'node:util';
import { separatorOf, stripExtendedPrefix, type PathPlatform } from './pathSyntax';

export type ResolvedPath = {
  /** Resolved spelling, absolute. Hand this, not the model's spelling, to Blender. */
  canonical: string;
  /** What the full path is now; `none` when the tail does not exist yet. */
  exists: 'file' | 'dir' | 'other' | 'none';
};

/** `undefined` means "cannot be resolved safely" and the gate refuses the path. */
export type PathResolver = (normalized: string) => Promise<ResolvedPath | undefined>;

const realpathNative = promisify(fs.realpath.native);

const isNotFound = (error: unknown): boolean =>
  typeof error === 'object' && error !== null && (error as { code?: unknown }).code === 'ENOENT';

const MAX_TAIL_SEGMENTS = 64;

const parentAndName = (value: string, platform: PathPlatform): { parent: string; name: string } | undefined => {
  const sep = separatorOf(platform);
  const trimmed = value.length > 1 && value.endsWith(sep) ? value.slice(0, -1) : value;
  const cut = trimmed.lastIndexOf(sep);
  if (cut < 0) return undefined;
  const name = trimmed.slice(cut + 1);
  if (name === '') return undefined;
  const parent = cut === 0 ? sep : trimmed.slice(0, cut);
  // `C:` alone is not an absolute directory on Windows; keep the trailing separator of a drive root.
  return { parent: platform === 'win32' && /^[A-Za-z]:$/u.test(parent) ? `${parent}${sep}` : parent, name };
};

const joinTail = (base: string, tail: readonly string[], platform: PathPlatform): string => {
  if (tail.length === 0) return base;
  const sep = separatorOf(platform);
  return `${base.endsWith(sep) ? base : base + sep}${tail.join(sep)}`;
};

const upperDrive = (value: string): string =>
  /^[a-z]:/u.test(value) ? value.charAt(0).toUpperCase() + value.slice(1) : value;

/** Resolver backed by the real file system. */
export const createFsResolver = (platform: PathPlatform): PathResolver => {
  return async (normalized) => {
    let current = normalized;
    const tail: string[] = [];
    for (let step = 0; step <= MAX_TAIL_SEGMENTS; step += 1) {
      let real: string;
      try {
        real = await realpathNative(current);
      } catch (error) {
        if (!isNotFound(error)) return undefined;
        // ENOENT also happens for a link whose target is gone. Such a link must not be written through.
        try {
          await fs.promises.lstat(current);
          return undefined;
        } catch (lstatError) {
          if (!isNotFound(lstatError)) return undefined;
        }
        const split = parentAndName(current, platform);
        if (split === undefined) return undefined;
        tail.unshift(split.name);
        current = split.parent;
        continue;
      }
      const resolved = platform === 'win32' ? upperDrive(stripExtendedPrefix(real)) : real;
      let stat: fs.Stats;
      try {
        stat = await fs.promises.stat(resolved);
      } catch {
        return undefined;
      }
      if (tail.length > 0) {
        // The part that exists must be a directory for the rest to be creatable inside it.
        return stat.isDirectory() ? { canonical: joinTail(resolved, tail, platform), exists: 'none' } : undefined;
      }
      return { canonical: resolved, exists: stat.isFile() ? 'file' : stat.isDirectory() ? 'dir' : 'other' };
    }
    return undefined;
  };
};
