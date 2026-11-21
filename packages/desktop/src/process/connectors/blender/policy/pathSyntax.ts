/**
 * @license
 * Copyright 2025 Tomny (github.com/VNDT1625/OmniAgent)
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * Lexical half of the Blender path gate (design 3.9, task T6). Pure string functions, no file system: they decide
 * whether a path string is even a candidate and turn it into one normalised absolute spelling. The Python add-on
 * mirrors every function here (`source/contract/path_gate.py`) and both are checked against the same vectors in
 * `source/contract/path-gate-vectors.json`, so a change here without the same change there fails a test.
 *
 * Rules, in order: no control characters, bounded length; Windows device namespaces (`\\?\`, `\\.\`, `\??\`), UNC and
 * drive-relative forms are refused; `..` is refused rather than resolved; alternate data streams, illegal characters,
 * trailing dots and spaces, and reserved device names (CON, NUL, COM1, ...) are refused in any segment; on POSIX a
 * leading `//` is refused because Blender reads it as "relative to the .blend file", which could be anywhere.
 */

export type PathPlatform = 'win32' | 'posix';

/** Why a path was refused. Kept for the audit log; the model only ever sees the error code `PATH_DENIED`. */
export type PathDenyReason =
  | 'invalid'
  | 'traversal'
  | 'unc'
  | 'device-namespace'
  | 'device-name'
  | 'stream'
  | 'illegal-char'
  | 'trailing-dot-space'
  | 'blender-relative'
  | 'drive-relative'
  | 'relative-no-base'
  | 'script-extension'
  | 'zone'
  | 'link-escape'
  | 'link-outside-root'
  | 'outside-root'
  | 'unresolvable'
  | 'is-directory';

export type SyntaxResult = { ok: true; path: string } | { ok: false; reason: PathDenyReason };

/** Longest path string accepted from outside. */
export const MAX_PATH_INPUT_CHARS = 4096;
/** Longest single name; both NTFS and common POSIX file systems stop at 255. */
export const MAX_PATH_SEGMENT_CHARS = 255;

const deny = (reason: PathDenyReason): SyntaxResult => ({ ok: false, reason });

const WINDOWS_DEVICE_NAMES: ReadonlySet<string> = new Set(['CON', 'PRN', 'AUX', 'NUL', 'CONIN$', 'CONOUT$']);
const WINDOWS_NUMBERED_DEVICE = /^(?:COM|LPT)[1-9¹²³]$/u;

const hasControlCharacter = (value: string): boolean => {
  for (let index = 0; index < value.length; index += 1) {
    const code = value.charCodeAt(index);
    if (code < 0x20 || code === 0x7f) return true;
  }
  return false;
};

const isWindowsDeviceName = (segment: string): boolean => {
  // Windows ignores everything from the first dot, so `NUL.txt` is still the NUL device.
  const stem = (segment.split('.')[0] ?? '').replace(/ +$/u, '').toUpperCase();
  return WINDOWS_DEVICE_NAMES.has(stem) || WINDOWS_NUMBERED_DEVICE.test(stem);
};

const parseWindows = (raw: string, base: string | undefined): SyntaxResult => {
  const slashed = raw.replace(/\//gu, '\\');
  if (/^\\\\[?.](?:\\|$)/u.test(slashed) || slashed.startsWith('\\??\\')) return deny('device-namespace');
  if (slashed.startsWith('\\\\')) return deny('unc');
  const drive = /^([A-Za-z]):/u.exec(slashed);
  if (drive === null) {
    if (slashed.startsWith('\\')) return deny('drive-relative');
    if (base === undefined) return deny('relative-no-base');
    return parseWindows(`${base}\\${raw}`, undefined);
  }
  if (slashed[2] !== '\\') return deny('drive-relative');
  const rest = slashed.slice(3);
  if (rest.includes(':')) return deny('stream');
  if (/[<>"|?*]/u.test(rest)) return deny('illegal-char');
  const segments: string[] = [];
  for (const segment of rest.split('\\')) {
    if (segment === '' || segment === '.') continue;
    if (segment === '..') return deny('traversal');
    if (segment.length > MAX_PATH_SEGMENT_CHARS) return deny('invalid');
    if (/[. ]$/u.test(segment)) return deny('trailing-dot-space');
    if (isWindowsDeviceName(segment)) return deny('device-name');
    segments.push(segment);
  }
  return { ok: true, path: `${(drive[1] ?? '').toUpperCase()}:\\${segments.join('\\')}` };
};

const parsePosix = (raw: string, base: string | undefined): SyntaxResult => {
  if (raw.startsWith('//')) return deny('blender-relative');
  if (!raw.startsWith('/')) {
    if (base === undefined) return deny('relative-no-base');
    return parsePosix(`${base.replace(/\/+$/u, '')}/${raw}`, undefined);
  }
  const segments: string[] = [];
  for (const segment of raw.split('/')) {
    if (segment === '' || segment === '.') continue;
    if (segment === '..') return deny('traversal');
    if (segment.length > MAX_PATH_SEGMENT_CHARS) return deny('invalid');
    segments.push(segment);
  }
  return { ok: true, path: `/${segments.join('/')}` };
};

/**
 * Normalises one path string to an absolute spelling with a single separator style, or refuses it. A relative `raw`
 * is joined to `base` first (so `..` in it is still refused). The result is not yet checked against the file system.
 */
export const parsePathSyntax = (raw: unknown, platform: PathPlatform, base?: string): SyntaxResult => {
  if (typeof raw !== 'string' || raw.length === 0 || raw.length > MAX_PATH_INPUT_CHARS) return deny('invalid');
  if (hasControlCharacter(raw)) return deny('invalid');
  return platform === 'win32' ? parseWindows(raw, base) : parsePosix(raw, base);
};

/** Windows ignores case; POSIX does not. Folding only ever makes the Windows comparison more permissive in one way. */
export const foldPath = (value: string, platform: PathPlatform): string =>
  platform === 'win32' ? value.toUpperCase().toLowerCase() : value;

export const separatorOf = (platform: PathPlatform): string => (platform === 'win32' ? '\\' : '/');

/** True when `child` is `root` or lies below it. Both must be normalised absolute spellings. */
export const isInsidePath = (child: string, root: string, platform: PathPlatform): boolean => {
  const c = foldPath(child, platform);
  const r = foldPath(root, platform);
  if (c === r) return true;
  const sep = separatorOf(platform);
  return c.startsWith(r.endsWith(sep) ? r : `${r}${sep}`);
};

/** Extensions of files that run or load code. Refused anywhere, inside the allowed roots too. */
export const SCRIPT_EXTENSIONS: ReadonlySet<string> = new Set([
  'py',
  'pyc',
  'pyo',
  'pyw',
  'pyd',
  'bat',
  'cmd',
  'ps1',
  'psm1',
  'vbs',
  'wsf',
  'sh',
  'exe',
  'dll',
  'so',
  'dylib',
  'msi',
  'scr',
  'com',
  'lnk',
  'jar',
]);

/** Lower-case extension of the last segment without the dot, or an empty string (a leading dot is not an extension). */
export const extensionOf = (normalized: string, platform: PathPlatform): string => {
  const sep = separatorOf(platform);
  const name = normalized.slice(normalized.lastIndexOf(sep) + 1);
  const dot = name.lastIndexOf('.');
  return dot <= 0 ? '' : name.slice(dot + 1).toLowerCase();
};

export const hasScriptExtension = (normalized: string, platform: PathPlatform): boolean =>
  SCRIPT_EXTENSIONS.has(extensionOf(normalized, platform));

/**
 * Removes the `\\?\` prefix Windows adds to a resolved path when it is the plain drive form. `\\?\UNC\...` is left
 * alone so the UNC rule catches it.
 */
export const stripExtendedPrefix = (value: string): string =>
  /^\\\\\?\\[A-Za-z]:\\/u.test(value) ? value.slice(4) : value;

/** Re-checks a path the file system returned: it must still be a plain absolute local path of the platform. */
export const checkResolvedSyntax = (resolved: string, platform: PathPlatform): SyntaxResult =>
  parsePathSyntax(platform === 'win32' ? stripExtendedPrefix(resolved) : resolved, platform);
