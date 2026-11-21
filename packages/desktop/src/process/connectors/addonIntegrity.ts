/**
 * @license
 * Copyright 2025 Tomny (github.com/VNDT1625/OmniAgent)
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * Hash check of the add-on file a connector package ships (docs/platform/connectors-design.md section 4.3).
 * The file is read through the package reader (`HostContext.readPackageFile`), which rejects traversal and symlinks
 * that leave the package, then compared with the `sha256` of the signed adapter. Tomny never writes the file into
 * Blender's folders; the person installs it. A mismatch means the person must not be told to install it.
 */

import { createHash } from 'node:crypto';
import type { ConnectorAddon } from '@/common/packages/adapter';

/** The real add-on is a few hundred KiB; anything above this is not it. */
export const MAX_ADDON_BYTES = 2 * 1024 * 1024;
/** A package that has not been pinned yet carries 64 zeros. It never verifies, and says so. */
const UNPINNED_HASH = /^0{64}$/u;

export type AddonCheck =
  | Readonly<{ ok: true; sha256: string; bytes: number }>
  | Readonly<{ ok: false; code: 'not-pinned' | 'missing' | 'too-large' | 'hash-mismatch' }>;

export const sha256Hex = (bytes: Uint8Array): string => createHash('sha256').update(bytes).digest('hex');

export const verifyAddonFile = async (
  readPackageFile: (relativePath: string) => Promise<Buffer>,
  addon: ConnectorAddon
): Promise<AddonCheck> => {
  if (UNPINNED_HASH.test(addon.sha256)) return { ok: false, code: 'not-pinned' };
  let bytes: Buffer;
  try {
    bytes = await readPackageFile(addon.file);
  } catch {
    return { ok: false, code: 'missing' };
  }
  if (bytes.byteLength > MAX_ADDON_BYTES) return { ok: false, code: 'too-large' };
  const actual = sha256Hex(bytes);
  return actual === addon.sha256
    ? { ok: true, sha256: actual, bytes: bytes.byteLength }
    : { ok: false, code: 'hash-mismatch' };
};
