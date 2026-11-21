/**
 * Local outbox of account-library intents (docs/platform/store-app-sync-design.md sections 4.1, 4.6, 4.8, 5).
 *
 * - Stores validated LibraryIntent values only. Entries are rebuilt field by field through the contract
 *   parser, so tokens, paths, permissions or any other extra key never reach the file.
 * - Coalesced per (account, package): the latest local action replaces the pending one. An intent from
 *   another device replaces it only when it is newer (section 5.2).
 * - Bounded: OUTBOX_LIMITS.PER_ACCOUNT entries per account. A full outbox refuses new work instead of dropping it.
 * - Entries older than OUTBOX_LIMITS.EXPIRY_MS are dropped at startup (design Q4 default).
 * - Mutations run one at a time. A failed atomic write restores the previous in-memory state.
 * - This module sends nothing. The caller sends each pending() entry, then calls acknowledge() with its id.
 */
import { randomUUID } from 'node:crypto';
import {
  buildLibraryIntent,
  parseDeviceId,
  shouldApplyIntent,
  type LibraryContractError,
  type LibraryIntent,
  type LibraryIntentStamp,
} from '@/common/packages/libraryContract';
import {
  SerialRunner,
  isRecord,
  normalizeTimestamp,
  parseUserId,
  quarantineStateFile,
  readStateFile,
  writeStateFile,
} from './libraryStateFile';

/** Bounds for the outbox file. */
export const OUTBOX_LIMITS = {
  /** Pending entries per account. Coalescing does not count against it. */
  PER_ACCOUNT: 100,
  /** Entries queued longer than this are dropped at startup (design Q4). */
  EXPIRY_MS: 90 * 24 * 60 * 60 * 1000,
  FILE_MAX_BYTES: 1024 * 1024,
  /** The old renderer outbox stored at most this many characters. Longer values are discarded. */
  LEGACY_RAW_MAX: 32_000,
  /** Accounts remembered as already imported from the legacy outbox. */
  LEGACY_MARKERS_MAX: 256,
} as const;

const ID_PATTERN = /^[A-Za-z0-9-]{1,64}$/;

export type OutboxError =
  | LibraryContractError
  | 'invalid-account'
  | 'outbox-unavailable'
  | 'outbox-full'
  | 'outbox-write-failed';

export type OutboxResult<T> = Readonly<{ ok: true; value: T }> | Readonly<{ ok: false; error: OutboxError }>;

export type OutboxEntry = Readonly<{
  id: string;
  userId: string;
  queuedAt: string;
  intent: LibraryIntent;
}>;

export type OutboxEnqueueValue = Readonly<{
  id: string;
  /** queued: new entry. replaced: a pending entry for the same package was replaced. superseded: a newer intent already pending. */
  status: 'queued' | 'replaced' | 'superseded';
}>;

export type OutboxStartupReport = Readonly<{
  entries: number;
  droppedExpired: number;
  droppedInvalid: number;
  /** True when a backup of the previous file was written. */
  recoveredFromCorrupt: boolean;
}>;

export type LegacyImportValue = Readonly<{
  imported: number;
  /** Rows not imported: installs (no version to send), invalid rows, duplicates, or no room. */
  skipped: number;
  alreadyImported: boolean;
}>;

export type SyncOutboxOptions = Readonly<{
  filePath: string;
  now?: () => number;
  createId?: () => string;
}>;

type OutboxState = {
  entries: OutboxEntry[];
  legacyImportedUserIds: string[];
};

type Change<T> = Readonly<{ changed: boolean; value: OutboxResult<T> }>;

const ok = <T>(value: T): OutboxResult<T> => ({ ok: true, value });
const fail = <T>(error: OutboxError): OutboxResult<T> => ({ ok: false, error });
const emptyState = (): OutboxState => ({ entries: [], legacyImportedUserIds: [] });
const stampOf = (intent: LibraryIntent): LibraryIntentStamp => ({
  intentAt: intent.intentAt,
  deviceId: intent.deviceId,
});

/** Re-validates one stored entry. Clamping follows the contract, the same rule the server applies. */
const parseStoredEntry = (value: unknown, nowMs: number): OutboxEntry | null => {
  if (!isRecord(value)) return null;
  const id = typeof value.id === 'string' && ID_PATTERN.test(value.id) ? value.id : null;
  const userId = parseUserId(value.userId);
  const queuedAt = normalizeTimestamp(value.queuedAt);
  if (id === null || userId === null || queuedAt === null) return null;
  const built = buildLibraryIntent(value.intent, nowMs);
  if (!built.ok) return null;
  return { id, userId, queuedAt, intent: built.value };
};

/**
 * Parses the whole file. Returns null when the top level is not a valid outbox (the file is then quarantined).
 * Invalid or expired entries are counted and dropped; the caller keeps the original file as a backup when
 * anything was dropped as invalid.
 */
const parseStoredState = (
  value: unknown,
  nowMs: number
): Readonly<{ state: OutboxState; droppedExpired: number; droppedInvalid: number }> | null => {
  if (!isRecord(value) || value.schemaVersion !== 1 || !Array.isArray(value.entries)) return null;
  if (!Array.isArray(value.legacyImportedUserIds)) return null;
  const rawEntries: readonly unknown[] = value.entries;
  const rawMarkers: readonly unknown[] = value.legacyImportedUserIds;
  const cutoff = nowMs - OUTBOX_LIMITS.EXPIRY_MS;
  const entries: OutboxEntry[] = [];
  const keys = new Set<string>();
  const perAccount = new Map<string, number>();
  let droppedExpired = 0;
  let droppedInvalid = 0;
  for (const raw of rawEntries) {
    const entry = parseStoredEntry(raw, nowMs);
    if (entry === null) {
      droppedInvalid++;
      continue;
    }
    if (Date.parse(entry.queuedAt) < cutoff) {
      droppedExpired++;
      continue;
    }
    const key = `${entry.userId}\n${entry.intent.packageId}`;
    const count = (perAccount.get(entry.userId) ?? 0) + 1;
    if (keys.has(key) || count > OUTBOX_LIMITS.PER_ACCOUNT) {
      droppedInvalid++;
      continue;
    }
    keys.add(key);
    perAccount.set(entry.userId, count);
    entries.push(entry);
  }
  const markers = [...new Set(rawMarkers.map(parseUserId).filter((item): item is string => item !== null))];
  return {
    state: { entries, legacyImportedUserIds: markers.slice(-OUTBOX_LIMITS.LEGACY_MARKERS_MAX) },
    droppedExpired,
    droppedInvalid,
  };
};

/** Legacy renderer outbox value: a JSON array of `{ action, package_id, name }`. Null means no key was present. */
const legacyRows = (raw: unknown): readonly unknown[] | null => {
  if (raw === null || raw === undefined) return null;
  if (typeof raw !== 'string' || raw.length > OUTBOX_LIMITS.LEGACY_RAW_MAX) return [];
  try {
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.slice(0, OUTBOX_LIMITS.PER_ACCOUNT) : [];
  } catch {
    return [];
  }
};

/**
 * Maps one legacy row to intent input. Only uninstalls convert. A legacy install row has no version, and the
 * contract requires one; crash repair (design 4.6.5) re-reports installed Store apps from disk instead.
 * Legacy rows carry no trust or entitlement. Only Store and first-party apps were ever queued, so
 * `signed-store` and `free` are hints, not authority.
 */
const legacyUninstallInput = (row: unknown, deviceId: string, intentAt: string): unknown => {
  if (!isRecord(row) || row.action !== 'uninstall') return null;
  return {
    packageId: row.package_id,
    name: row.name,
    state: 'removed',
    installedVersion: null,
    trust: 'signed-store',
    entitlement: 'free',
    intentAt,
    deviceId,
  };
};

/**
 * Account-scoped outbox persisted at `filePath` (the library folder's `outbox.json`).
 * Startup loads the file once; every method waits for that load.
 */
export class SyncOutbox {
  private state: OutboxState = emptyState();
  private startup: Promise<OutboxResult<OutboxStartupReport>> | null = null;
  private readonly runner = new SerialRunner();
  private readonly now: () => number;
  private readonly createId: () => string;

  public constructor(private readonly options: SyncOutboxOptions) {
    this.now = options.now ?? ((): number => Date.now());
    this.createId = options.createId ?? ((): string => randomUUID());
  }

  /** Loads the file once. Later calls return the same result. Never throws. */
  public initialize(): Promise<OutboxResult<OutboxStartupReport>> {
    this.startup ??= this.load();
    return this.startup;
  }

  /**
   * Queues an intent for an account. The input is validated and its time clamped (contract rules),
   * then it replaces any pending intent for the same package.
   */
  public async enqueue(userId: unknown, input: unknown): Promise<OutboxResult<OutboxEnqueueValue>> {
    const account = parseUserId(userId);
    if (account === null) return fail('invalid-account');
    const nowMs = this.now();
    const built = buildLibraryIntent(input, nowMs);
    if (built.ok === false) return fail(built.error);
    const intent = built.value;
    return this.mutate((): Change<OutboxEnqueueValue> => {
      const existing = this.state.entries.find(
        (entry) => entry.userId === account && entry.intent.packageId === intent.packageId
      );
      if (
        existing &&
        existing.intent.deviceId !== intent.deviceId &&
        !shouldApplyIntent(stampOf(existing.intent), stampOf(intent))
      ) {
        return { changed: false, value: ok<OutboxEnqueueValue>({ id: existing.id, status: 'superseded' }) };
      }
      const others = this.state.entries.filter((entry) => entry.userId === account && entry !== existing).length;
      if (others >= OUTBOX_LIMITS.PER_ACCOUNT)
        return { changed: false, value: fail<OutboxEnqueueValue>('outbox-full') };
      const entry: OutboxEntry = {
        id: this.createId(),
        userId: account,
        queuedAt: new Date(nowMs).toISOString(),
        intent,
      };
      this.state.entries = [...this.state.entries.filter((item) => item !== existing), entry];
      return {
        changed: true,
        value: ok<OutboxEnqueueValue>({ id: entry.id, status: existing ? 'replaced' : 'queued' }),
      };
    });
  }

  /** Pending entries for one account, oldest first. */
  public async pending(userId: unknown): Promise<OutboxResult<readonly OutboxEntry[]>> {
    const account = parseUserId(userId);
    if (account === null) return fail('invalid-account');
    return this.runner.run(async (): Promise<OutboxResult<readonly OutboxEntry[]>> => {
      const started = await this.initialize();
      if (started.ok === false) return fail(started.error);
      return ok(this.state.entries.filter((entry) => entry.userId === account));
    });
  }

  /**
   * Removes an entry after the server accepted it. Returns false when the id is no longer pending, for example
   * because a newer intent for the same package replaced it. That newer entry stays queued.
   */
  public async acknowledge(id: unknown): Promise<OutboxResult<boolean>> {
    if (typeof id !== 'string' || !ID_PATTERN.test(id)) return fail('invalid-intent');
    return this.mutate((): Change<boolean> => {
      const remaining = this.state.entries.filter((entry) => entry.id !== id);
      if (remaining.length === this.state.entries.length) return { changed: false, value: ok(false) };
      this.state.entries = remaining;
      return { changed: true, value: ok(true) };
    });
  }

  /** Drops entries older than OUTBOX_LIMITS.EXPIRY_MS. Returns how many were dropped. */
  public async pruneExpired(): Promise<OutboxResult<number>> {
    const cutoff = this.now() - OUTBOX_LIMITS.EXPIRY_MS;
    return this.mutate((): Change<number> => {
      const kept = this.state.entries.filter((entry) => Date.parse(entry.queuedAt) >= cutoff);
      const dropped = this.state.entries.length - kept.length;
      if (dropped === 0) return { changed: false, value: ok(0) };
      this.state.entries = kept;
      return { changed: true, value: ok(dropped) };
    });
  }

  /**
   * One-time import of the legacy renderer outbox (design Q9). `raw` is the old localStorage string, passed by
   * the renderer over IPC. Imported entries never replace a pending newer entry, and a legacy install row is
   * skipped (see legacyUninstallInput). Once an account is imported, later calls do nothing.
   * A null `raw` means no legacy key: nothing is marked, so a later call can still import.
   * The caller removes the renderer key only after an ok result.
   */
  public async importLegacyRendererOutbox(
    userId: unknown,
    raw: unknown,
    deviceId: unknown
  ): Promise<OutboxResult<LegacyImportValue>> {
    const account = parseUserId(userId);
    if (account === null) return fail('invalid-account');
    const device = parseDeviceId(deviceId);
    if (!device.ok) return fail('invalid-device-id');
    const nowMs = this.now();
    const intentAt = new Date(nowMs).toISOString();
    return this.mutate((): Change<LegacyImportValue> => {
      if (this.state.legacyImportedUserIds.includes(account)) {
        return { changed: false, value: ok<LegacyImportValue>({ imported: 0, skipped: 0, alreadyImported: true }) };
      }
      const rows = legacyRows(raw);
      if (rows === null) {
        return { changed: false, value: ok<LegacyImportValue>({ imported: 0, skipped: 0, alreadyImported: false }) };
      }
      let imported = 0;
      let skipped = 0;
      const additions: OutboxEntry[] = [];
      for (const row of rows) {
        const built = buildLibraryIntent(legacyUninstallInput(row, device.value, intentAt), nowMs);
        if (!built.ok) {
          skipped++;
          continue;
        }
        const pending = [...this.state.entries, ...additions].filter((entry) => entry.userId === account);
        const duplicate = pending.some((entry) => entry.intent.packageId === built.value.packageId);
        if (duplicate || pending.length >= OUTBOX_LIMITS.PER_ACCOUNT) {
          skipped++;
          continue;
        }
        additions.push({ id: this.createId(), userId: account, queuedAt: intentAt, intent: built.value });
        imported++;
      }
      this.state.entries = [...this.state.entries, ...additions];
      this.state.legacyImportedUserIds = [...this.state.legacyImportedUserIds, account].slice(
        -OUTBOX_LIMITS.LEGACY_MARKERS_MAX
      );
      return { changed: true, value: ok<LegacyImportValue>({ imported, skipped, alreadyImported: false }) };
    });
  }

  private async load(): Promise<OutboxResult<OutboxStartupReport>> {
    const { filePath } = this.options;
    const nowMs = this.now();
    try {
      const read = await readStateFile(filePath, OUTBOX_LIMITS.FILE_MAX_BYTES);
      if (read.status === 'unavailable') return fail('outbox-unavailable');
      if (read.status === 'missing') {
        this.state = emptyState();
        return ok({ entries: 0, droppedExpired: 0, droppedInvalid: 0, recoveredFromCorrupt: false });
      }
      const parsed = read.status === 'ok' ? parseStoredState(read.value, nowMs) : null;
      if (parsed === null) {
        // Not an outbox at all: keep the bytes for recovery and start empty.
        if (!(await quarantineStateFile(filePath))) return fail('outbox-unavailable');
        this.state = emptyState();
        await this.persist();
        return ok({ entries: 0, droppedExpired: 0, droppedInvalid: 0, recoveredFromCorrupt: true });
      }
      this.state = { entries: parsed.state.entries, legacyImportedUserIds: parsed.state.legacyImportedUserIds };
      const recovered = parsed.droppedInvalid > 0;
      if (recovered && !(await quarantineStateFile(filePath))) return fail('outbox-unavailable');
      if (recovered || parsed.droppedExpired > 0) await this.persist();
      return ok({
        entries: this.state.entries.length,
        droppedExpired: parsed.droppedExpired,
        droppedInvalid: parsed.droppedInvalid,
        recoveredFromCorrupt: recovered,
      });
    } catch {
      return fail('outbox-unavailable');
    }
  }

  private persist(): Promise<void> {
    return writeStateFile(this.options.filePath, {
      schemaVersion: 1,
      entries: this.state.entries,
      legacyImportedUserIds: this.state.legacyImportedUserIds,
    });
  }

  /** Applies one change under the runner. On a failed write the previous state is restored. */
  private mutate<T>(change: () => Change<T>): Promise<OutboxResult<T>> {
    return this.runner.run(async (): Promise<OutboxResult<T>> => {
      const started = await this.initialize();
      if (started.ok === false) return fail(started.error);
      const before = structuredClone(this.state);
      const outcome = change();
      if (!outcome.changed) return outcome.value;
      try {
        await this.persist();
      } catch {
        this.state = before;
        return fail('outbox-write-failed');
      }
      return outcome.value;
    });
  }
}
