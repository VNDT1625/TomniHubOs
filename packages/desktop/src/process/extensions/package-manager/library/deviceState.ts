/**
 * Device identity and per-account device state for the account library (docs/platform/store-app-sync-design.md
 * sections 4.1, 4.5, 10).
 *
 * - device.json: a random UUID for this install. It is not a hardware identifier.
 * - device-state.json: per account (keyed by user id): declined package ids, the extras-notice dismissal and the
 *   onboarding decision cache. Declines are keyed by account, so an account switch never resets them.
 * - Neither file holds a token, a path or a permission.
 */
import { randomUUID } from 'node:crypto';
import path from 'node:path';
import {
  parseDeviceId,
  parseOnboardingSnapshot,
  parsePackageId,
  type LibraryOnboarding,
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

/** Bounds for the device files. */
export const DEVICE_STATE_LIMITS = {
  /** Declines kept per account. When the cap is reached the oldest decline is forgotten first. */
  DECLINED_PER_ACCOUNT: 1000,
  /** Declines accepted in one call. Matches the installed-row cap in the contract. */
  DECLINE_BATCH: 500,
  /** Accounts remembered on this device. At the cap, the account seen least recently is forgotten. */
  ACCOUNTS: 64,
  EXTRAS_COUNT_MAX: 10_000,
  FILE_MAX_BYTES: 2 * 1024 * 1024,
  DEVICE_FILE_MAX_BYTES: 4096,
} as const;

export type DeviceStateError =
  | 'device-state-unavailable'
  | 'invalid-account'
  | 'invalid-package-id'
  | 'invalid-count'
  | 'invalid-onboarding'
  | 'device-state-write-failed';

export type DeviceStateResult<T> = Readonly<{ ok: true; value: T }> | Readonly<{ ok: false; error: DeviceStateError }>;

/** The extras notice is shown once per login and can be dismissed (design Q5). */
export type ExtrasNotice = Readonly<{ dismissedAt: string; dismissedCount: number }>;

export type AccountDeviceState = Readonly<{
  userId: string;
  declinedPackageIds: readonly string[];
  extrasNotice: ExtrasNotice | null;
  /** Cache only. The server row decides; a missing cache never means brand-new. */
  onboarding: LibraryOnboarding | null;
  lastSeenAt: string;
}>;

export type DeviceStateOptions = Readonly<{
  /** The library folder. The files device.json and device-state.json are created inside it. */
  directory: string;
  now?: () => number;
  createId?: () => string;
}>;

type DeviceStateFile = { schemaVersion: 1; accounts: AccountDeviceState[] };
type Change<T> = Readonly<{ changed: boolean; value: DeviceStateResult<T> }>;

const ok = <T>(value: T): DeviceStateResult<T> => ({ ok: true, value });
const fail = <T>(error: DeviceStateError): DeviceStateResult<T> => ({ ok: false, error });

const emptyAccount = (userId: string, lastSeenAt: string): AccountDeviceState => ({
  userId,
  declinedPackageIds: [],
  extrasNotice: null,
  onboarding: null,
  lastSeenAt,
});

/** Replaces one account record. At the cap, the least recently seen other account is forgotten. */
const upsertAccount = (accounts: readonly AccountDeviceState[], next: AccountDeviceState): AccountDeviceState[] => {
  const kept = accounts.filter((item) => item.userId !== next.userId);
  if (kept.length < DEVICE_STATE_LIMITS.ACCOUNTS) return [...kept, next];
  // ISO timestamps are normalized, so text order is time order.
  const oldest = kept.reduce((least, item) => (item.lastSeenAt < least.lastSeenAt ? item : least));
  return [...kept.filter((item) => item !== oldest), next];
};

const parseDeviceFile = (value: unknown): string | null => {
  if (!isRecord(value) || value.schemaVersion !== 1) return null;
  const parsed = parseDeviceId(value.deviceId);
  return parsed.ok ? parsed.value : null;
};

/** Validates a camelCase onboarding cache record through the contract parser. */
const parseOnboardingRecord = (value: unknown): LibraryOnboarding | null => {
  if (!isRecord(value)) return null;
  const parsed = parseOnboardingSnapshot([{ decision: value.decision, decided_at: value.decidedAt }]);
  return parsed.ok ? parsed.value : null;
};

const parseExtrasNotice = (value: unknown): ExtrasNotice | null => {
  if (!isRecord(value)) return null;
  const dismissedAt = normalizeTimestamp(value.dismissedAt);
  const count = value.dismissedCount;
  if (dismissedAt === null || typeof count !== 'number' || !Number.isInteger(count)) return null;
  if (count < 0 || count > DEVICE_STATE_LIMITS.EXTRAS_COUNT_MAX) return null;
  return { dismissedAt, dismissedCount: count };
};

/** Validates one account record. Any invalid field makes the whole record invalid. */
const parseAccountRecord = (raw: unknown): AccountDeviceState | null => {
  if (!isRecord(raw)) return null;
  const userId = parseUserId(raw.userId);
  const lastSeenAt = normalizeTimestamp(raw.lastSeenAt);
  if (userId === null || lastSeenAt === null || !Array.isArray(raw.declinedPackageIds)) return null;
  const items: readonly unknown[] = raw.declinedPackageIds;
  if (items.length > DEVICE_STATE_LIMITS.DECLINED_PER_ACCOUNT) return null;
  const declined = new Set<string>();
  for (const item of items) {
    const parsed = parsePackageId(item);
    if (!parsed.ok) return null;
    declined.add(parsed.value);
  }
  const hasExtras = raw.extrasNotice !== null && raw.extrasNotice !== undefined;
  const extrasNotice = hasExtras ? parseExtrasNotice(raw.extrasNotice) : null;
  const hasOnboarding = raw.onboarding !== null && raw.onboarding !== undefined;
  const onboarding = hasOnboarding ? parseOnboardingRecord(raw.onboarding) : null;
  if ((hasExtras && extrasNotice === null) || (hasOnboarding && onboarding === null)) return null;
  return { userId, declinedPackageIds: [...declined], extrasNotice, onboarding, lastSeenAt };
};

/**
 * Parses device-state.json. Invalid account records are dropped and counted. Returns null when the top level
 * is not a device-state file at all.
 */
const parseStateFile = (
  value: unknown
): Readonly<{ accounts: AccountDeviceState[]; droppedInvalid: number }> | null => {
  if (!isRecord(value) || value.schemaVersion !== 1 || !Array.isArray(value.accounts)) return null;
  const items: readonly unknown[] = value.accounts;
  const accounts: AccountDeviceState[] = [];
  let droppedInvalid = 0;
  for (const item of items) {
    const account = parseAccountRecord(item);
    if (account === null || accounts.some((existing) => existing.userId === account.userId)) {
      droppedInvalid++;
      continue;
    }
    accounts.push(account);
  }
  const excess = Math.max(0, accounts.length - DEVICE_STATE_LIMITS.ACCOUNTS);
  accounts.splice(0, excess);
  return { accounts, droppedInvalid: droppedInvalid + excess };
};

/**
 * Device id and per-account device state for one device, persisted under the library folder.
 * The first method call loads both files. A file that cannot be parsed is quarantined and rebuilt, and the
 * backup keeps its contents. An unreadable file makes every method fail closed.
 */
export class DeviceState {
  private accounts: AccountDeviceState[] = [];
  private startup: Promise<DeviceStateResult<string>> | null = null;
  private readonly runner = new SerialRunner();
  private readonly deviceFile: string;
  private readonly stateFile: string;
  private readonly now: () => number;
  private readonly createId: () => string;

  public constructor(options: DeviceStateOptions) {
    this.deviceFile = path.join(options.directory, 'device.json');
    this.stateFile = path.join(options.directory, 'device-state.json');
    this.now = options.now ?? ((): number => Date.now());
    this.createId = options.createId ?? ((): string => randomUUID());
  }

  /** Loads both files once. Resolves to the device id. Later calls return the same result. */
  public initialize(): Promise<DeviceStateResult<string>> {
    this.startup ??= this.load();
    return this.startup;
  }

  /** The random id of this install. Created on first run. */
  public deviceId(): Promise<DeviceStateResult<string>> {
    return this.initialize();
  }

  /** Per-account state, or null when this device has no record for the account. */
  public async accountState(userId: unknown): Promise<DeviceStateResult<AccountDeviceState | null>> {
    const account = parseUserId(userId);
    if (account === null) return fail('invalid-account');
    return this.read(
      (): DeviceStateResult<AccountDeviceState | null> =>
        ok(this.accounts.find((item) => item.userId === account) ?? null)
    );
  }

  /**
   * Records declined package ids for one account. Invalid ids reject the whole call. A decline is not offered
   * again on this device for this account. Returns the account's full decline list.
   */
  public async declinePackages(userId: unknown, packageIds: unknown): Promise<DeviceStateResult<readonly string[]>> {
    const account = parseUserId(userId);
    if (account === null) return fail('invalid-account');
    if (!Array.isArray(packageIds)) return fail('invalid-package-id');
    const items: readonly unknown[] = packageIds;
    if (items.length > DEVICE_STATE_LIMITS.DECLINE_BATCH) return fail('invalid-package-id');
    const incoming = new Set<string>();
    for (const item of items) {
      const parsed = parsePackageId(item);
      if (!parsed.ok) return fail('invalid-package-id');
      incoming.add(parsed.value);
    }
    return this.mutate((): Change<readonly string[]> => {
      const now = this.nowIso();
      const current = this.accounts.find((item) => item.userId === account) ?? emptyAccount(account, now);
      const previous = current.declinedPackageIds.filter((id) => !incoming.has(id));
      const declined = [...previous, ...incoming].slice(-DEVICE_STATE_LIMITS.DECLINED_PER_ACCOUNT);
      this.accounts = upsertAccount(this.accounts, { ...current, declinedPackageIds: declined, lastSeenAt: now });
      return { changed: true, value: ok<readonly string[]>(declined) };
    });
  }

  /** Records that the extras notice was dismissed, with the count it showed. */
  public async dismissExtrasNotice(userId: unknown, count: unknown): Promise<DeviceStateResult<ExtrasNotice>> {
    const account = parseUserId(userId);
    if (account === null) return fail('invalid-account');
    if (typeof count !== 'number' || !Number.isInteger(count)) return fail('invalid-count');
    if (count < 0 || count > DEVICE_STATE_LIMITS.EXTRAS_COUNT_MAX) return fail('invalid-count');
    const dismissedCount: number = count;
    return this.mutate((): Change<ExtrasNotice> => {
      const now = this.nowIso();
      const current = this.accounts.find((item) => item.userId === account) ?? emptyAccount(account, now);
      const notice: ExtrasNotice = { dismissedAt: now, dismissedCount };
      this.accounts = upsertAccount(this.accounts, { ...current, extrasNotice: notice, lastSeenAt: now });
      return { changed: true, value: ok<ExtrasNotice>(notice) };
    });
  }

  /** Caches the onboarding decision the server confirmed (or this device just wrote). */
  public async recordOnboarding(userId: unknown, onboarding: unknown): Promise<DeviceStateResult<LibraryOnboarding>> {
    const account = parseUserId(userId);
    if (account === null) return fail('invalid-account');
    const record = parseOnboardingRecord(onboarding);
    if (record === null) return fail('invalid-onboarding');
    return this.mutate((): Change<LibraryOnboarding> => {
      const now = this.nowIso();
      const current = this.accounts.find((item) => item.userId === account) ?? emptyAccount(account, now);
      this.accounts = upsertAccount(this.accounts, { ...current, onboarding: record, lastSeenAt: now });
      return { changed: true, value: ok<LibraryOnboarding>(record) };
    });
  }

  /** Forgets one account's device state (account deleted). Other accounts are untouched. */
  public async purgeAccount(userId: unknown): Promise<DeviceStateResult<boolean>> {
    const account = parseUserId(userId);
    if (account === null) return fail('invalid-account');
    return this.mutate((): Change<boolean> => {
      const remaining = this.accounts.filter((item) => item.userId !== account);
      if (remaining.length === this.accounts.length) return { changed: false, value: ok(false) };
      this.accounts = remaining;
      return { changed: true, value: ok(true) };
    });
  }

  private async load(): Promise<DeviceStateResult<string>> {
    try {
      const deviceId = await this.loadDeviceId();
      if (deviceId === null) return fail('device-state-unavailable');
      const read = await readStateFile(this.stateFile, DEVICE_STATE_LIMITS.FILE_MAX_BYTES);
      if (read.status === 'unavailable') return fail('device-state-unavailable');
      if (read.status === 'ok' || read.status === 'corrupt') {
        const parsed = read.status === 'ok' ? parseStateFile(read.value) : null;
        if (parsed === null || parsed.droppedInvalid > 0) {
          if (!(await quarantineStateFile(this.stateFile))) return fail('device-state-unavailable');
        }
        if (parsed !== null) this.accounts = parsed.accounts;
        if (parsed !== null && parsed.droppedInvalid > 0) await this.persist();
      }
      return ok(deviceId);
    } catch {
      return fail('device-state-unavailable');
    }
  }

  /** Returns the stored id, or creates one. A file that is not a valid id is quarantined first. */
  private async loadDeviceId(): Promise<string | null> {
    const read = await readStateFile(this.deviceFile, DEVICE_STATE_LIMITS.DEVICE_FILE_MAX_BYTES);
    if (read.status === 'unavailable') return null;
    if (read.status === 'ok') {
      const existing = parseDeviceFile(read.value);
      if (existing !== null) return existing;
    }
    if (read.status === 'ok' || read.status === 'corrupt') {
      if (!(await quarantineStateFile(this.deviceFile))) return null;
    }
    const created = parseDeviceId(this.createId());
    if (!created.ok) return null;
    await writeStateFile(this.deviceFile, { schemaVersion: 1, deviceId: created.value });
    return created.value;
  }

  private persist(): Promise<void> {
    const file: DeviceStateFile = { schemaVersion: 1, accounts: this.accounts };
    return writeStateFile(this.stateFile, file);
  }

  private nowIso(): string {
    return new Date(this.now()).toISOString();
  }

  private read<T>(task: () => DeviceStateResult<T>): Promise<DeviceStateResult<T>> {
    return this.runner.run(async (): Promise<DeviceStateResult<T>> => {
      const started = await this.initialize();
      return started.ok === false ? fail<T>(started.error) : task();
    });
  }

  /** Applies one change under the runner. On a failed write the previous state is restored. */
  private mutate<T>(change: () => Change<T>): Promise<DeviceStateResult<T>> {
    return this.runner.run(async (): Promise<DeviceStateResult<T>> => {
      const started = await this.initialize();
      if (started.ok === false) return fail<T>(started.error);
      const before = structuredClone(this.accounts);
      const outcome = change();
      if (!outcome.changed) return outcome.value;
      try {
        await this.persist();
      } catch {
        this.accounts = before;
        return fail<T>('device-state-write-failed');
      }
      return outcome.value;
    });
  }
}
