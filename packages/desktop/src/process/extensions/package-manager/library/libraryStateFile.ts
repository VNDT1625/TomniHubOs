/**
 * Local state file helpers for the account library (docs/platform/store-app-sync-design.md section 4.1).
 *
 * - Writes go to a unique temporary file in the same folder, are fsynced, then renamed over the target.
 * - A file that cannot be parsed is moved aside as `<name>.corrupt-<time>-<uuid>`. The newest
 *   CORRUPT_BACKUP_LIMIT backups are kept.
 * - A file that cannot be read for any other reason is reported as unavailable. Callers fail closed and
 *   never overwrite it.
 */
import { randomUUID } from 'node:crypto';
import { mkdir, open, readFile, readdir, rename, rm, stat } from 'node:fs/promises';
import path from 'node:path';

export const CORRUPT_BACKUP_LIMIT = 8;

const USER_ID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ISO_TIMESTAMP_PATTERN = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,9})?(Z|[+-]\d{2}:\d{2})$/;

export type StateFileRead =
  | Readonly<{ status: 'missing' }>
  | Readonly<{ status: 'ok'; value: unknown }>
  | Readonly<{ status: 'corrupt' }>
  | Readonly<{ status: 'unavailable' }>;

const noop = (): undefined => undefined;

export const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** Lowercased canonical user id, or null. Supabase user ids are UUIDs. */
export const parseUserId = (value: unknown): string | null =>
  typeof value === 'string' && USER_ID_PATTERN.test(value) ? value.toLowerCase() : null;

/** ISO 8601 timestamp with a zone, normalized to millisecond UTC. Returns null for anything else. */
export const normalizeTimestamp = (value: unknown): string | null => {
  if (typeof value !== 'string' || value.length > 40 || !ISO_TIMESTAMP_PATTERN.test(value)) return null;
  const ms = Date.parse(value);
  return Number.isFinite(ms) ? new Date(ms).toISOString() : null;
};

/** Reads and parses a JSON state file. A missing file is not an error. */
export const readStateFile = async (filePath: string, maxBytes: number): Promise<StateFileRead> => {
  let text: string;
  try {
    if ((await stat(filePath)).size > maxBytes) return { status: 'corrupt' };
    text = await readFile(filePath, 'utf8');
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'ENOENT' ? { status: 'missing' } : { status: 'unavailable' };
  }
  try {
    return { status: 'ok', value: JSON.parse(text) as unknown };
  } catch {
    return { status: 'corrupt' };
  }
};

const backupPrefix = (filePath: string): string => `${path.basename(filePath)}.corrupt-`;

const pruneCorruptBackups = async (filePath: string): Promise<void> => {
  const directory = path.dirname(filePath);
  const prefix = backupPrefix(filePath);
  try {
    const names = (await readdir(directory, { withFileTypes: true }))
      .filter((entry) => entry.isFile() && entry.name.startsWith(prefix))
      .map((entry) => entry.name)
      .toSorted();
    const expired = names.slice(0, Math.max(0, names.length - CORRUPT_BACKUP_LIMIT));
    await Promise.all(expired.map((name) => rm(path.join(directory, name), { force: true })));
  } catch {
    // Pruning is housekeeping. A failure must not undo the quarantine.
  }
};

/**
 * Moves an unreadable file aside so its contents stay available for recovery.
 * Returns false when the file exists but cannot be moved; the caller must then not overwrite it.
 */
export const quarantineStateFile = async (filePath: string): Promise<boolean> => {
  const target = path.join(path.dirname(filePath), `${backupPrefix(filePath)}${Date.now()}-${randomUUID()}`);
  try {
    await rename(filePath, target);
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'ENOENT';
  }
  await pruneCorruptBackups(filePath);
  return true;
};

/** Writes JSON atomically: temporary file, fsync, then rename. Throws on failure and leaves no temporary file. */
export const writeStateFile = async (filePath: string, value: unknown): Promise<void> => {
  await mkdir(path.dirname(filePath), { recursive: true });
  const temporaryPath = `${filePath}.${process.pid}.${randomUUID()}.tmp`;
  try {
    const handle = await open(temporaryPath, 'wx', 0o600);
    try {
      await handle.writeFile(`${JSON.stringify(value, null, 2)}\n`, 'utf8');
      await handle.sync();
    } finally {
      await handle.close();
    }
    await rename(temporaryPath, filePath);
  } catch (error) {
    await rm(temporaryPath, { force: true }).catch(noop);
    throw error;
  }
};

/** Runs tasks one at a time, in call order. A failed task does not block the next one. */
export class SerialRunner {
  private tail: Promise<void> = Promise.resolve();

  public run<T>(task: () => Promise<T>): Promise<T> {
    const next = this.tail.then(task);
    this.tail = next.then(noop, noop);
    return next;
  }
}
