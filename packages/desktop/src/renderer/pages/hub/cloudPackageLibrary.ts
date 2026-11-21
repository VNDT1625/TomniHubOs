/**
 * Account app library, renderer side (docs/platform/store-app-sync-design.md sections 4.2 and 11, T12).
 *
 * The renderer holds no account session and calls no Supabase or PostgREST endpoint. Reads go through the
 * `accountLibrary` preload bridge. Main owns the session, validates the sender and each payload, and writes the outbox.
 * Results are untrusted until parsed here. A library row is a suggestion hint only: this module never installs,
 * enables or removes a package.
 */
import type { AccountLibraryNativeAPI } from '@/common/packages/libraryContract';
import { parseLibraryName, parsePackageId } from '@/common/packages/libraryContract';

export type CloudPackage = Readonly<{ package_id: string; name: string }>;
export type CloudPackageSnapshot = Readonly<
  | { ok: true; items: readonly CloudPackage[] }
  | { ok: false; reason: 'not-signed-in' | 'service-unavailable' }
>;

/** Outcome of the one-time legacy outbox handoff (design Q9). */
export type LegacyOutboxHandoff = 'none' | 'handed' | 'channel-unavailable' | 'rejected';

/** Optional so a preload without the legacy channel (older build) degrades to 'channel-unavailable'. */
type LegacyOutboxBridge = Readonly<{
  importLegacyOutbox?: AccountLibraryNativeAPI['importLegacyOutbox'];
}>;

type AccountLibraryBridge = AccountLibraryNativeAPI & LegacyOutboxBridge;

/** Key written by the retired renderer client. Read only, for the one-time import. */
const LEGACY_OUTBOX_PREFIX = 'tomni.hub.cloud-package-outbox.';
/** Same bound the retired reader applied. Oversized legacy data is never sent over IPC. */
const LEGACY_OUTBOX_RAW_MAX = 32_000;

const accountLibrary = (): AccountLibraryBridge | undefined => {
  if (typeof window === 'undefined') return undefined;
  return window.electronAPI?.accountLibrary as AccountLibraryBridge | undefined;
};

/**
 * Maps the Main snapshot rows to renderer items. Any invalid row rejects the whole snapshot, so a partial list is never
 * treated as the account's truth. A row for another account means the session changed: report not-signed-in.
 */
const snapshotFromRows = (rows: unknown, userId: string): CloudPackageSnapshot => {
  if (!Array.isArray(rows)) return { ok: false, reason: 'service-unavailable' };
  const list: readonly unknown[] = rows;
  const items: CloudPackage[] = [];
  const seen = new Set<string>();
  for (const row of list) {
    if (typeof row !== 'object' || row === null) return { ok: false, reason: 'service-unavailable' };
    const fields = row as Partial<Record<'userId' | 'packageId' | 'name', unknown>>;
    if (typeof fields.userId !== 'string' || fields.userId.toLowerCase() !== userId.toLowerCase()) {
      return { ok: false, reason: 'not-signed-in' };
    }
    const packageId = parsePackageId(fields.packageId);
    const name = parseLibraryName(fields.name);
    if (packageId.ok === false || name.ok === false || seen.has(packageId.value)) {
      return { ok: false, reason: 'service-unavailable' };
    }
    seen.add(packageId.value);
    items.push({ package_id: packageId.value, name: name.value });
  }
  return { ok: true, items };
};

/** Reads the signed-in account's installed rows through Main. Makes no network call from the renderer. */
export const loadCloudPackageLibrary = async (userId: string): Promise<CloudPackageSnapshot> => {
  const api = accountLibrary();
  if (!api) return { ok: false, reason: 'service-unavailable' };
  try {
    const result = await api.snapshot();
    if (result.ok === false) {
      return { ok: false, reason: result.error === 'DENIED' ? 'not-signed-in' : 'service-unavailable' };
    }
    return snapshotFromRows(result.data.rows, userId);
  } catch {
    // Never interpret an unavailable service as a brand-new account.
    return { ok: false, reason: 'service-unavailable' };
  }
};

const legacyOutboxKey = (userId: string): string => `${LEGACY_OUTBOX_PREFIX}${userId}`;

const readLegacyOutboxRaw = (userId: string): string | null => {
  if (typeof window === 'undefined') return null;
  try {
    return window.localStorage.getItem(legacyOutboxKey(userId));
  } catch {
    return null;
  }
};

/**
 * Hands the retired localStorage outbox to Main, once. The renderer removes its key only after Main reports ok.
 * On any other outcome the key stays, so a later launch can retry. Never throws.
 */
export const importLegacyOutboxOnce = async (userId: string): Promise<LegacyOutboxHandoff> => {
  const raw = readLegacyOutboxRaw(userId);
  if (raw === null) return 'none';
  if (raw.length > LEGACY_OUTBOX_RAW_MAX) return 'rejected';
  const api = accountLibrary();
  if (!api?.importLegacyOutbox) return 'channel-unavailable';
  try {
    // Main marks the account imported and ignores repeat calls, so a retry after a lost reply is safe.
    const result = await api.importLegacyOutbox({ userId, raw });
    if (result.ok === false) return 'rejected';
  } catch {
    return 'rejected';
  }
  try {
    window.localStorage.removeItem(legacyOutboxKey(userId));
  } catch {
    // Storage unavailable: Main's per-account import marker turns a retry into a no-op.
  }
  return 'handed';
};

/**
 * Kept for existing callers (Hub shell replay on focus or online, restore prompt). The renderer no longer writes account
 * data: this only performs the legacy handoff above. It never throws.
 */
export const flushCloudPackageOutbox = async (userId: string): Promise<void> => {
  await importLegacyOutboxOnce(userId);
};
