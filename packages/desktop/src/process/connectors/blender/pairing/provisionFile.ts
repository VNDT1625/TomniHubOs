/**
 * @license
 * Copyright 2025 Tomny (github.com/VNDT1625/OmniAgent)
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * Hands the pairing secret to the add-on installer through a short-lived file (design 3.7). The secret is never an
 * argument of a program, because arguments show in the process list. The file sits in a folder of its own that only the
 * current user can open (mode 0700 and 0600 on POSIX; on Windows the per-user ACL of the parent folder applies, which is
 * UNVERIFIED), is written exclusively, and is overwritten and removed as soon as the callback ends, also when it throws.
 */

import { chmod, mkdtemp, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { PairingError } from './types';

const FOLDER_PREFIX = 'tomni-pairing-';
const FILE_NAME = 'pairing.key';

const wipe = async (folder: string, file: string, length: number): Promise<void> => {
  // Overwrite first so a file system that keeps the old blocks around at least holds zeros in the live file.
  await writeFile(file, Buffer.alloc(length), { flag: 'r+' }).catch((): undefined => undefined);
  await rm(folder, { recursive: true, force: true }).catch((): undefined => undefined);
};

/**
 * Writes `secret` (lowercase hex plus a newline) to a private file under `directory`, runs `use` with its path and
 * removes the file afterwards. `directory` must be an absolute folder that exists; the caller picks a runtime folder,
 * never one of the data roots the model can reach.
 */
export const withProvisionFile = async <T>(
  secret: Uint8Array,
  directory: string,
  use: (filePath: string) => Promise<T>
): Promise<T> => {
  if (!path.isAbsolute(directory)) throw new PairingError('BAD_REQUEST', 'the provisioning folder must be absolute');
  let folder: string | undefined;
  let file = '';
  let length = 0;
  try {
    folder = await mkdtemp(path.join(directory, FOLDER_PREFIX));
    await chmod(folder, 0o700).catch((): undefined => undefined);
    file = path.join(folder, FILE_NAME);
    const content = `${Buffer.from(secret).toString('hex')}\n`;
    length = content.length;
    await writeFile(file, content, { flag: 'wx', mode: 0o600 });
    return await use(file);
  } finally {
    if (folder !== undefined) await wipe(folder, file, length);
  }
};
