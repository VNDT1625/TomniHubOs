import { stat, statfs } from 'node:fs/promises';
import path from 'node:path';

export type FreeSpaceReader = (directory: string) => Promise<number>;
export const DISK_RESERVE_BYTES = 1024 ** 3;

/** Resolve a volume without requiring the eventual output directory to exist. */
export const readFreeSpaceBytes: FreeSpaceReader = async (directory) => {
  let current = path.resolve(directory);
  for (;;) {
    try {
      // oxlint-disable-next-line no-await-in-loop -- Walk to the nearest existing ancestor.
      if ((await stat(current)).isDirectory()) break;
    } catch {
      // Parent may exist even if the output directory does not.
    }
    const parent = path.dirname(current);
    if (parent === current) break;
    current = parent;
  }
  const stats = await statfs(current);
  return Number(stats.bavail) * Number(stats.bsize);
};

export class DiskCapacityError extends Error {
  readonly code = 'DISK_SPACE_LOW';
  constructor(readonly freeBytes: number, readonly requiredBytes: number) {
    super('Not enough free disk space. Free up storage or choose a different output location.');
    this.name = 'DiskCapacityError';
  }
}

/** Best-effort preflight, not a reservation. Unknown data is explicitly reported. */
export const checkVolumeCapacity = async (
  directory: string,
  estimatedBytes: number,
  reader: FreeSpaceReader = readFreeSpaceBytes
): Promise<'available' | 'unknown'> => {
  if (!Number.isFinite(estimatedBytes) || estimatedBytes < 0) throw new RangeError('Invalid disk estimate.');
  let freeBytes: number;
  try {
    freeBytes = await reader(directory);
  } catch {
    return 'unknown';
  }
  if (!Number.isFinite(freeBytes) || freeBytes < 0) return 'unknown';
  const required = estimatedBytes + DISK_RESERVE_BYTES;
  if (freeBytes < required) throw new DiskCapacityError(freeBytes, required);
  return 'available';
};
