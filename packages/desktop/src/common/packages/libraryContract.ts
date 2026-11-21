/**
 * Shared contract for the account app library (docs/platform/store-app-sync-design.md, sections 4.1, 5, 8).
 *
 * Mirrors database/migrations/20261017_user_package_library_v2.sql. Every value from Supabase, IPC,
 * or the local outbox is untrusted: parse it with these functions before use. A library row is a
 * suggestion hint only. It never authorizes an install, an enable, or a removal on disk.
 *
 * Name length is counted in code points, to match PostgreSQL length(). Timestamps are normalized to
 * millisecond ISO strings. Timestamp order uses milliseconds, not PostgreSQL microseconds.
 */

/** Bounds shared with the SQL migration. Keep both in step. */
export const LIBRARY_LIMITS = {
  PACKAGE_ID_MAX: 160,
  NAME_MAX: 160,
  VERSION_MAX: 64,
  /** Installed rows per account (design Q11). Snapshots and the database row cap both use it. */
  INSTALLED_ROWS_MAX: 500,
  /** An intent older than this is replaced by the server clock (design section 5.3). */
  INTENT_PAST_WINDOW_MS: 90 * 24 * 60 * 60 * 1000,
  /** An intent further in the future than this is replaced by the server clock. */
  INTENT_FUTURE_WINDOW_MS: 5 * 60 * 1000,
  /** Largest legacy renderer outbox string accepted over IPC. Keep in step with OUTBOX_LIMITS.LEGACY_RAW_MAX. */
  LEGACY_RAW_MAX: 32_000,
} as const;

/** RPC name exposed by the migration. Arguments use the p_ names returned by toApplyIntentArgs. */
export const LIBRARY_APPLY_RPC = 'package_library_apply_intent';

export type LibraryPackageState = 'installed' | 'removed';
export type LibraryTrust = 'signed-store' | 'signed-first-party';
export type LibraryEntitlement = 'free' | 'sponsored' | 'paid';
export type LibraryOnboardingDecision = 'installed' | 'skipped';

export type LibraryContractError =
  | 'invalid-package-id'
  | 'invalid-name'
  | 'invalid-state'
  | 'invalid-version'
  | 'invalid-trust'
  | 'invalid-entitlement'
  | 'invalid-device-id'
  | 'invalid-intent'
  | 'invalid-row'
  | 'invalid-snapshot'
  | 'invalid-onboarding'
  | 'library-limit';

export type LibraryParseResult<T> =
  | Readonly<{ ok: true; value: T }>
  | Readonly<{ ok: false; error: LibraryContractError }>;

/** Client-side intent as sent to the RPC. intentAt is already clamped. */
export type LibraryIntent = Readonly<{
  packageId: string;
  name: string;
  state: LibraryPackageState;
  installedVersion: string | null;
  trust: LibraryTrust;
  entitlement: LibraryEntitlement;
  intentAt: string;
  deviceId: string;
}>;

/** Parsed account-list row. Legacy rows may have a nil deviceId and a null installedVersion. */
export type LibraryRow = Readonly<{
  userId: string;
  packageId: string;
  name: string;
  state: LibraryPackageState;
  installedVersion: string | null;
  trust: LibraryTrust;
  entitlement: LibraryEntitlement;
  intentAt: string;
  deviceId: string;
  removedAt: string | null;
  updatedAt: string | null;
}>;

/** Parsed onboarding row. Absence of a row means brand-new account. */
export type LibraryOnboarding = Readonly<{
  decision: LibraryOnboardingDecision;
  decidedAt: string;
}>;

/** Arguments for public.package_library_apply_intent. */
export type LibraryApplyIntentArgs = Readonly<{
  p_package_id: string;
  p_name: string;
  p_state: LibraryPackageState;
  p_installed_version: string | null;
  p_trust: LibraryTrust;
  p_entitlement: LibraryEntitlement;
  p_intent_at: string;
  p_device_id: string;
}>;

/** Last-intent ordering stamp (design section 5.2). */
export type LibraryIntentStamp = Readonly<{ intentAt: string; deviceId: string }>;

const PACKAGE_ID_PATTERN = /^[a-zA-Z0-9][a-zA-Z0-9._-]*$/;
const SEMVER_PATTERN = /^(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)(-[0-9A-Za-z.-]+)?(\+[0-9A-Za-z.-]+)?$/;
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ISO_TIMESTAMP_PATTERN = /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2})(?:\.(\d{1,9}))?(Z|[+-]\d{2}:\d{2})$/;
const NIL_DEVICE_ID = '00000000-0000-0000-0000-000000000000';
/** Raw input longer than this cannot be a valid name, so it is rejected before trimming. */
const NAME_RAW_INPUT_MAX = LIBRARY_LIMITS.NAME_MAX * 4;

const STATES: readonly LibraryPackageState[] = ['installed', 'removed'];
const TRUSTS: readonly LibraryTrust[] = ['signed-store', 'signed-first-party'];
const ENTITLEMENTS: readonly LibraryEntitlement[] = ['free', 'sponsored', 'paid'];
const DECISIONS: readonly LibraryOnboardingDecision[] = ['installed', 'skipped'];

const ok = <T>(value: T): LibraryParseResult<T> => ({ ok: true, value });
const fail = <T>(error: LibraryContractError): LibraryParseResult<T> => ({ ok: false, error });

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const pick = <T extends string>(value: unknown, allowed: readonly T[]): T | null =>
  allowed.find((item) => item === value) ?? null;

/** True when any code point is a C0 control, DEL, or a C1 control. */
const hasControlCharacter = (value: string): boolean => {
  for (const char of value) {
    const code = char.codePointAt(0) ?? 0;
    if (code < 0x20 || (code >= 0x7f && code <= 0x9f)) return true;
  }
  return false;
};

/**
 * Parses an ISO 8601 timestamp with a required zone into epoch milliseconds.
 * PostgreSQL emits microseconds, so fractions are cut to milliseconds before parsing.
 */
const timestampMs = (value: unknown): number | null => {
  if (typeof value !== 'string' || value.length > 40) return null;
  const match = ISO_TIMESTAMP_PATTERN.exec(value);
  if (!match) return null;
  const [, base, fraction = '', zone] = match;
  const ms = Date.parse(`${base}.${(fraction + '000').slice(0, 3)}${zone}`);
  return Number.isFinite(ms) ? ms : null;
};

const toIso = (ms: number): string => new Date(ms).toISOString();

/** Package ID: 1 to 160 ASCII characters, starting with a letter or digit (migration CHECK). */
export const parsePackageId = (value: unknown): LibraryParseResult<string> =>
  typeof value === 'string' &&
  value.length >= 1 &&
  value.length <= LIBRARY_LIMITS.PACKAGE_ID_MAX &&
  PACKAGE_ID_PATTERN.test(value)
    ? ok(value)
    : fail('invalid-package-id');

/**
 * Display name: trimmed, 1 to 160 code points, no control characters.
 * Oversized raw input is rejected before trimming. Names are plain text only.
 */
export const parseLibraryName = (value: unknown): LibraryParseResult<string> => {
  if (typeof value !== 'string' || value.length > NAME_RAW_INPUT_MAX) return fail('invalid-name');
  const trimmed = value.trim();
  const length = Array.from(trimmed).length;
  if (length < 1 || length > LIBRARY_LIMITS.NAME_MAX || hasControlCharacter(trimmed)) {
    return fail('invalid-name');
  }
  return ok(trimmed);
};

export const parseLibraryState = (value: unknown): LibraryParseResult<LibraryPackageState> => {
  const found = pick(value, STATES);
  return found ? ok(found) : fail('invalid-state');
};

export const parseLibraryTrust = (value: unknown): LibraryParseResult<LibraryTrust> => {
  const found = pick(value, TRUSTS);
  return found ? ok(found) : fail('invalid-trust');
};

export const parseLibraryEntitlement = (value: unknown): LibraryParseResult<LibraryEntitlement> => {
  const found = pick(value, ENTITLEMENTS);
  return found ? ok(found) : fail('invalid-entitlement');
};

export const parseOnboardingDecision = (value: unknown): LibraryParseResult<LibraryOnboardingDecision> => {
  const found = pick(value, DECISIONS);
  return found ? ok(found) : fail('invalid-onboarding');
};

/**
 * Semver for an intent. An installed intent must carry a version; a removed intent may carry none.
 * Matches the migration CHECK: at most 64 characters, strict semver.
 */
export const parseInstalledVersion = (
  value: unknown,
  state: LibraryPackageState,
): LibraryParseResult<string | null> => {
  if (value === null || value === undefined) {
    return state === 'installed' ? fail('invalid-version') : ok(null);
  }
  if (typeof value !== 'string' || value.length > LIBRARY_LIMITS.VERSION_MAX || !SEMVER_PATTERN.test(value)) {
    return fail('invalid-version');
  }
  return ok(value);
};

/**
 * Device ID: a canonical UUID, lowercased. A nil UUID is rejected for new intents.
 * Stored rows may carry nil from legacy writes (pass allowNil).
 */
export const parseDeviceId = (value: unknown, options: Readonly<{ allowNil?: boolean }> = {}): LibraryParseResult<string> => {
  if (typeof value !== 'string' || !UUID_PATTERN.test(value)) return fail('invalid-device-id');
  const normalized = value.toLowerCase();
  if (normalized === NIL_DEVICE_ID && options.allowNil !== true) return fail('invalid-device-id');
  return ok(normalized);
};

/**
 * Clamps a requested intent time to [now - 90 days, now + 5 minutes] (design section 5.3).
 * Out-of-window or unparseable values become nowMs. This matches the server rule in the RPC.
 */
export const clampIntentAt = (value: unknown, nowMs: number): string => {
  const requested = timestampMs(value);
  const lower = nowMs - LIBRARY_LIMITS.INTENT_PAST_WINDOW_MS;
  const upper = nowMs + LIBRARY_LIMITS.INTENT_FUTURE_WINDOW_MS;
  const chosen = requested !== null && requested >= lower && requested <= upper ? requested : nowMs;
  return toIso(chosen);
};

/**
 * Validates a local intent (from Main or the outbox) and clamps its time.
 * Returns invalid-intent when the input is not an object.
 */
export const buildLibraryIntent = (input: unknown, nowMs: number): LibraryParseResult<LibraryIntent> => {
  if (!isRecord(input)) return fail('invalid-intent');
  // Explicit ok === false checks: the repo tsconfig is not strict, so truthiness narrowing
  // does not exclude the success branch and the failing result is re-wrapped as an error.
  const packageId = parsePackageId(input.packageId);
  if (packageId.ok === false) return fail(packageId.error);
  const name = parseLibraryName(input.name);
  if (name.ok === false) return fail(name.error);
  const state = parseLibraryState(input.state);
  if (state.ok === false) return fail(state.error);
  const version = parseInstalledVersion(input.installedVersion, state.value);
  if (version.ok === false) return fail(version.error);
  const trust = parseLibraryTrust(input.trust);
  if (trust.ok === false) return fail(trust.error);
  const entitlement = parseLibraryEntitlement(input.entitlement);
  if (entitlement.ok === false) return fail(entitlement.error);
  const deviceId = parseDeviceId(input.deviceId);
  if (deviceId.ok === false) return fail(deviceId.error);
  return ok({
    packageId: packageId.value,
    name: name.value,
    state: state.value,
    installedVersion: version.value,
    trust: trust.value,
    entitlement: entitlement.value,
    intentAt: clampIntentAt(input.intentAt, nowMs),
    deviceId: deviceId.value,
  });
};

/** Maps a validated intent to RPC arguments. Call only with a value from buildLibraryIntent. */
export const toApplyIntentArgs = (intent: LibraryIntent): LibraryApplyIntentArgs => ({
  p_package_id: intent.packageId,
  p_name: intent.name,
  p_state: intent.state,
  p_installed_version: intent.installedVersion,
  p_trust: intent.trust,
  p_entitlement: intent.entitlement,
  p_intent_at: intent.intentAt,
  p_device_id: intent.deviceId,
});

/**
 * Last-intent-wins (design section 5.2). Apply only when the incoming intent is strictly newer,
 * or equal in time with a larger device ID. Unparseable stamps fail closed (keep the stored row).
 */
export const shouldApplyIntent = (stored: LibraryIntentStamp | null, incoming: LibraryIntentStamp): boolean => {
  if (stored === null) return true;
  const storedMs = timestampMs(stored.intentAt);
  const incomingMs = timestampMs(incoming.intentAt);
  if (storedMs === null || incomingMs === null) return false;
  if (incomingMs !== storedMs) return incomingMs > storedMs;
  return incoming.deviceId.toLowerCase() > stored.deviceId.toLowerCase();
};

/** Parses one account-list row from PostgREST (snake_case). Legacy rows may have a nil device or null version. */
export const parseLibraryRow = (value: unknown): LibraryParseResult<LibraryRow> => {
  if (!isRecord(value)) return fail('invalid-row');
  const userId = typeof value.user_id === 'string' && UUID_PATTERN.test(value.user_id) ? value.user_id.toLowerCase() : null;
  if (userId === null) return fail('invalid-row');
  const packageId = parsePackageId(value.package_id);
  if (!packageId.ok) return fail('invalid-row');
  const name = parseLibraryName(value.name);
  if (!name.ok) return fail('invalid-row');
  const state = parseLibraryState(value.state);
  if (!state.ok) return fail('invalid-row');
  const trust = parseLibraryTrust(value.trust);
  if (!trust.ok) return fail('invalid-row');
  const entitlement = parseLibraryEntitlement(value.entitlement);
  if (!entitlement.ok) return fail('invalid-row');
  const deviceId = parseDeviceId(value.device_id, { allowNil: true });
  if (!deviceId.ok) return fail('invalid-row');
  const intentMs = timestampMs(value.intent_at);
  if (intentMs === null) return fail('invalid-row');

  // Legacy installed rows may have no version, so a null version is allowed here.
  let installedVersion: string | null = null;
  if (value.installed_version !== null && value.installed_version !== undefined) {
    if (typeof value.installed_version !== 'string' || value.installed_version.length > LIBRARY_LIMITS.VERSION_MAX ||
      !SEMVER_PATTERN.test(value.installed_version)) {
      return fail('invalid-row');
    }
    installedVersion = value.installed_version;
  }

  // A tombstone has removed_at; an installed row does not (migration CHECK).
  const removedMs = value.removed_at === null || value.removed_at === undefined ? null : timestampMs(value.removed_at);
  if (value.removed_at !== null && value.removed_at !== undefined && removedMs === null) return fail('invalid-row');
  if ((state.value === 'removed') !== (removedMs !== null)) return fail('invalid-row');

  const updatedMs = value.updated_at === null || value.updated_at === undefined ? null : timestampMs(value.updated_at);
  if (value.updated_at !== null && value.updated_at !== undefined && updatedMs === null) return fail('invalid-row');

  return ok({
    userId,
    packageId: packageId.value,
    name: name.value,
    state: state.value,
    installedVersion,
    trust: trust.value,
    entitlement: entitlement.value,
    intentAt: toIso(intentMs),
    deviceId: deviceId.value,
    removedAt: removedMs === null ? null : toIso(removedMs),
    updatedAt: updatedMs === null ? null : toIso(updatedMs),
  });
};

/**
 * Parses the account list read (installed rows only, design section 4.2.1).
 * Any invalid row rejects the whole snapshot: the caller must not treat a partial list as truth.
 * Rejects duplicates, removed rows, and more than INSTALLED_ROWS_MAX rows.
 */
export const parseLibrarySnapshot = (value: unknown): LibraryParseResult<readonly LibraryRow[]> => {
  if (!Array.isArray(value)) return fail('invalid-snapshot');
  const items: readonly unknown[] = value;
  if (items.length > LIBRARY_LIMITS.INSTALLED_ROWS_MAX) return fail('library-limit');
  const rows: LibraryRow[] = [];
  const seen = new Set<string>();
  for (const item of items) {
    const parsed = parseLibraryRow(item);
    if (!parsed.ok) return fail('invalid-snapshot');
    if (parsed.value.state !== 'installed' || seen.has(parsed.value.packageId)) return fail('invalid-snapshot');
    seen.add(parsed.value.packageId);
    rows.push(parsed.value);
  }
  return ok(rows);
};

/**
 * Parses the onboarding read. An empty array means no decision yet (brand-new account).
 * Any other shape is invalid, so a failed read is never mistaken for a new account.
 */
export const parseOnboardingSnapshot = (value: unknown): LibraryParseResult<LibraryOnboarding | null> => {
  if (!Array.isArray(value)) return fail('invalid-onboarding');
  const items: readonly unknown[] = value;
  if (items.length > 1) return fail('invalid-onboarding');
  if (items.length === 0) return ok(null);
  const row: unknown = items[0];
  if (!isRecord(row)) return fail('invalid-onboarding');
  const decision = parseOnboardingDecision(row.decision);
  if (!decision.ok) return fail('invalid-onboarding');
  const decidedMs = timestampMs(row.decided_at);
  if (decidedMs === null) return fail('invalid-onboarding');
  return ok({ decision: decision.value, decidedAt: toIso(decidedMs) });
};

/**
 * Account-library IPC contract (design section 11, T7). Channel names, request validators, result types and the
 * sender rule live here, not in the renderer adapter (ipcBridge.ts), so the preload can import them without pulling in
 * the adapter. Main registers the handlers in a later task; this section defines the surface and its checks only.
 */
export const LIBRARY_SYNC_CHANNELS = {
  snapshot: 'library.snapshot',
  decline: 'library.decline',
  restore: 'library.restore',
  importLegacyOutbox: 'library.importLegacyOutbox',
} as const;

export type LibrarySyncErrorCode =
  | 'DENIED'
  | 'INVALID_REQUEST'
  | 'UNAVAILABLE'
  | 'NOT_FOUND'
  | 'CANCELLED'
  | 'LIBRARY_LIMIT'
  | 'IO_ERROR';

/** Read for the login prompt. Main never sends the session token, paths or device-only secrets. */
export type LibrarySyncSnapshot = Readonly<{
  rows: readonly LibraryRow[];
  onboarding: LibraryOnboarding | null;
  /** Package ids this device declined for the signed-in account (design 4.2.5). */
  declinedIds: readonly string[];
}>;

export type LibrarySyncResult<T> = Readonly<{ ok: true; data: T }> | Readonly<{ ok: false; error: LibrarySyncErrorCode }>;

export type LibrarySyncAction = Readonly<{ ok: true }> | Readonly<{ ok: false; error: LibrarySyncErrorCode }>;

/** Renderer surface exposed by the preload. Requests carry ids only: no path, token or manifest. */
/**
 * Restore error codes. INSTALL_REQUIRED is not a failure of the sync: the app is not on this device, so the renderer
 * runs the normal Store install (with its consent step). Main never installs an app that is not on disk.
 */
export type LibraryRestoreErrorCode = LibrarySyncErrorCode | 'INSTALL_REQUIRED';

/**
 * Restore result. Success means the download finished, not that the app is running: check `enabled`. When the download
 * succeeded but enabling failed, `enabled` is false and `enableError` is the fixed code ENABLE_FAILED. The raw failure
 * text stays in Main and is never sent to the renderer.
 */
export type LibraryRestoreResult =
  | Readonly<{ ok: true; enabled: boolean; enableError?: 'ENABLE_FAILED' }>
  | Readonly<{ ok: false; error: LibraryRestoreErrorCode }>;

/** One-time legacy import result. The renderer removes its old key only after ok: true. */
export type LibraryLegacyImportResult =
  | Readonly<{ ok: true; imported: number; skipped: number; alreadyImported: boolean }>
  | Readonly<{ ok: false; error: LibrarySyncErrorCode }>;

/** Legacy import payload. userId must equal the Main session account; raw is the old localStorage string or null. */
export type LibraryLegacyImportRequest = Readonly<{ userId: string; raw: string | null }>;

/** Renderer surface exposed by the preload. Requests carry ids only: no path, token or manifest. */
export type AccountLibraryNativeAPI = {
  snapshot(): Promise<LibrarySyncResult<LibrarySyncSnapshot>>;
  decline(request: Readonly<{ packageIds: readonly string[] }>): Promise<LibrarySyncAction>;
  restore(request: Readonly<{ packageId: string }>): Promise<LibraryRestoreResult>;
  importLegacyOutbox(request: LibraryLegacyImportRequest): Promise<LibraryLegacyImportResult>;
};

/**
 * Main to renderer signal (design section 4.6.6). `queued` is true while account-library intents remain in the outbox
 * after a flush attempt, and false once a flush leaves none. Carries no account id, token or package data.
 */
export type LibraryQueueChangedEvent = Readonly<{ queued: boolean }>;

/** Result of checking a request payload. Payload errors are always INVALID_REQUEST. */
export type LibrarySyncRequestResult<T> = Readonly<{ ok: true; value: T }> | Readonly<{ ok: false; error: 'INVALID_REQUEST' }>;

const invalidRequest = <T>(): LibrarySyncRequestResult<T> => ({ ok: false, error: 'INVALID_REQUEST' });

/** True when every own key of the payload is one of `keys`. Unknown keys make the request invalid. */
const hasOnlyKeys = (value: Record<string, unknown>, keys: readonly string[]): boolean =>
  Object.keys(value).every((key) => keys.includes(key));

/** The snapshot takes no arguments: undefined or an empty object. */
export const parseLibrarySnapshotRequest = (value: unknown): LibrarySyncRequestResult<null> => {
  if (value === undefined) return { ok: true, value: null };
  return isRecord(value) && hasOnlyKeys(value, []) ? { ok: true, value: null } : invalidRequest();
};

/** Decline takes 1 to INSTALLED_ROWS_MAX distinct, valid package ids. */
export const parseLibraryDeclineRequest = (value: unknown): LibrarySyncRequestResult<{ packageIds: string[] }> => {
  if (!isRecord(value) || !hasOnlyKeys(value, ['packageIds'])) return invalidRequest();
  const raw: unknown = value.packageIds;
  if (!Array.isArray(raw)) return invalidRequest();
  const items: readonly unknown[] = raw;
  if (items.length < 1 || items.length > LIBRARY_LIMITS.INSTALLED_ROWS_MAX) return invalidRequest();
  const packageIds: string[] = [];
  const seen = new Set<string>();
  for (const item of items) {
    const id = parsePackageId(item);
    if (!id.ok || seen.has(id.value)) return invalidRequest();
    seen.add(id.value);
    packageIds.push(id.value);
  }
  return { ok: true, value: { packageIds } };
};

/** Restore takes exactly one valid package id. */
export const parseLibraryRestoreRequest = (value: unknown): LibrarySyncRequestResult<{ packageId: string }> => {
  if (!isRecord(value) || !hasOnlyKeys(value, ['packageId'])) return invalidRequest();
  const id = parsePackageId(value.packageId);
  return id.ok ? { ok: true, value: { packageId: id.value } } : invalidRequest();
};

/**
 * Facts Main reads from one IPC event and its window. The rule is pure so it can be tested without Electron.
 * It mirrors the secret-set bridge check: window open, sender is that window's contents, sender is the main frame,
 * sender alive, and the owner check passes.
 */
export type LibrarySenderFacts = Readonly<{
  windowOpen: boolean;
  fromWindowContents: boolean;
  fromMainFrame: boolean;
  senderAlive: boolean;
  accountVerified: boolean;
}>;

/** Trusted only when every fact holds. Any missing fact denies. */
export const isTrustedLibrarySender = (facts: LibrarySenderFacts): boolean =>
  facts.windowOpen && facts.fromWindowContents && facts.fromMainFrame && facts.senderAlive && facts.accountVerified;

/**
 * Legacy import request. Bounded: userId is a canonical UUID; raw is null (no legacy key) or a string of at most
 * LIBRARY_LIMITS.LEGACY_RAW_MAX characters. Any other key, type or size is invalid.
 */
export const parseLibraryLegacyImportRequest = (value: unknown): LibrarySyncRequestResult<LibraryLegacyImportRequest> => {
  if (!isRecord(value) || !hasOnlyKeys(value, ['userId', 'raw'])) return invalidRequest();
  const userId = typeof value.userId === 'string' && UUID_PATTERN.test(value.userId) ? value.userId.toLowerCase() : null;
  if (userId === null) return invalidRequest();
  const raw: unknown = value.raw;
  if (raw === null) return { ok: true, value: { userId, raw: null } };
  if (typeof raw !== 'string' || raw.length > LIBRARY_LIMITS.LEGACY_RAW_MAX) return invalidRequest();
  return { ok: true, value: { userId, raw } };
};
