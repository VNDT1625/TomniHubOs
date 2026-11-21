/**
 * Main-process client for the account app library (docs/platform/store-app-sync-design.md, sections 4.1, 4.2, 4.4 and 8; task T3).
 *
 * The account list is a suggestion source only. This client never installs, enables or removes a package.
 * The access token arrives per call (Q2), is never stored, logged or returned, and never appears in results or errors.
 * Every response is untrusted and is parsed with libraryContract before use. A failed read is an error, never an
 * empty list, so an outage is never mistaken for a brand-new account.
 */
import {
  LIBRARY_APPLY_RPC,
  LIBRARY_LIMITS,
  buildLibraryIntent,
  parseDeviceId,
  parseLibraryRow,
  parseLibrarySnapshot,
  parseOnboardingSnapshot,
  toApplyIntentArgs,
  type LibraryContractError,
  type LibraryOnboarding,
  type LibraryRow,
} from '@/common/packages/libraryContract';

/** Stable error codes. Results never carry server text, tokens or stack traces. */
export type AccountLibrarySyncError =
  | 'not-configured'
  | 'host-not-allowed'
  | 'invalid-session'
  | 'unauthorized'
  | 'server-rejected'
  | 'service-unavailable'
  | 'invalid-response'
  | LibraryContractError;

export type AccountLibrarySyncResult<T> =
  | Readonly<{ ok: true; value: T }>
  | Readonly<{ ok: false; error: AccountLibrarySyncError }>;

/** Per-call session. The access token is used for one request and is never kept by this module. */
export type AccountLibrarySession = Readonly<{ accessToken: string; userId: string }>;

/** Fetch-compatible transport. Injected in tests; the default is the global fetch. */
export type AccountLibraryFetch = (input: URL, init: RequestInit) => Promise<Response>;

export type AccountLibrarySyncOptions = Readonly<{
  /** Project URL, for example https://<project-ref>.supabase.co. See resolveSupabaseOrigin for the allowlist. */
  supabaseUrl: string;
  /** Publishable API key sent in the apikey header. It identifies the project, not the user. */
  apiKey: string;
  fetchImpl?: AccountLibraryFetch;
  now?: () => number;
  timeoutMs?: number;
}>;

export type AccountLibrarySyncClient = Readonly<{
  /** Validates the intent, then applies it through the RPC. Returns the stored row. */
  applyIntent: (session: AccountLibrarySession, input: unknown) => Promise<AccountLibrarySyncResult<LibraryRow>>;
  /** Reads installed rows only. Any invalid row or an over-limit list fails the whole read. */
  readSnapshot: (session: AccountLibrarySession) => Promise<AccountLibrarySyncResult<readonly LibraryRow[]>>;
  /** Reads the onboarding decision. Null means a brand-new account; an error is never null. */
  readOnboarding: (session: AccountLibrarySession) => Promise<AccountLibrarySyncResult<LibraryOnboarding | null>>;
  /**
   * Reads every row (installed and removed) that this device wrote for the owner. Used only for crash repair, so one
   * device's removals never hide a committed install on another device. Over DEVICE_ROWS_MAX fails with library-limit.
   */
  readDeviceRows: (
    session: AccountLibrarySession,
    deviceId: string,
  ) => Promise<AccountLibrarySyncResult<readonly LibraryRow[]>>;
}>;

type Context = Readonly<{
  origin: string;
  apiKey: string;
  fetchImpl: AccountLibraryFetch;
  now: () => number;
  timeoutMs: number;
}>;

type NormalizedSession = Readonly<{ accessToken: string; userId: string }>;

type RequestSpec = Readonly<{
  method: 'GET' | 'POST';
  path: string;
  params: readonly (readonly [string, string])[];
  body?: unknown;
}>;

const SUPABASE_HOST_PATTERN = /^[a-z0-9-]+\.supabase\.co$/;
const REST_PREFIX = '/rest/v1';
const DEFAULT_TIMEOUT_MS = 7_000;
/** Rows one device may have written for an account: one per package it installed or removed. */
const DEVICE_ROWS_MAX = 2_000;
const MAX_RESPONSE_CHARS = 1_048_576;
const TOKEN_PATTERN = /^[A-Za-z0-9._-]{16,4096}$/;
const API_KEY_PATTERN = /^[A-Za-z0-9._-]{16,4096}$/;
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SNAPSHOT_SELECT =
  'user_id,package_id,name,state,installed_version,trust,entitlement,intent_at,device_id,removed_at,updated_at';

const ok = <T>(value: T): AccountLibrarySyncResult<T> => ({ ok: true, value });
const fail = <T>(error: AccountLibrarySyncError): AccountLibrarySyncResult<T> => ({ ok: false, error });

/**
 * Host allowlist: https only, a single `<label>.supabase.co` host, no credentials, custom port, path, query or hash.
 * Returns the origin to use for REST calls, or null when the URL is not allowed.
 */
export const resolveSupabaseOrigin = (value: string): string | null => {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return null;
  }
  if (url.protocol !== 'https:' || url.username !== '' || url.password !== '') return null;
  if (url.port !== '' || (url.pathname !== '/' && url.pathname !== '') || url.search !== '' || url.hash !== '') {
    return null;
  }
  const host = url.hostname.toLowerCase();
  if (!SUPABASE_HOST_PATTERN.test(host)) return null;
  return `https://${host}`;
};

/** Accepts only a token-shaped string, so a header value cannot carry control or separator characters. */
const normalizeSession = (session: AccountLibrarySession): NormalizedSession | null => {
  if (typeof session !== 'object' || session === null) return null;
  const { accessToken, userId } = session;
  if (typeof accessToken !== 'string' || !TOKEN_PATTERN.test(accessToken)) return null;
  if (typeof userId !== 'string' || !UUID_PATTERN.test(userId)) return null;
  return { accessToken, userId: userId.toLowerCase() };
};

/** Reads the PostgREST error message, if any. Only this exact code is ever matched; the text is not returned. */
const serverErrorMessage = (text: string): string | null => {
  try {
    const parsed: unknown = JSON.parse(text);
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return null;
    const message: unknown = Reflect.get(parsed, 'message');
    return typeof message === 'string' ? message.trim() : null;
  } catch {
    return null;
  }
};

const mapHttpError = (status: number, text: string): AccountLibrarySyncError => {
  const message = serverErrorMessage(text);
  if (message === 'LIBRARY_LIMIT') return 'library-limit';
  if (message === 'AUTH_REQUIRED' || status === 401 || status === 403) return 'unauthorized';
  if (status >= 400 && status < 500) return 'server-rejected';
  return 'service-unavailable';
};

const readBoundedText = async (response: Response): Promise<string | null> => {
  const declared = response.headers.get('content-length');
  if (declared !== null && Number(declared) > MAX_RESPONSE_CHARS) return null;
  const text = await response.text();
  return text.length > MAX_RESPONSE_CHARS ? null : text;
};

/**
 * One REST call with a bounded timeout, no redirects and no token in the URL.
 * Transport errors collapse to a stable code; the thrown error text is never copied into the result.
 */
const send = async (context: Context, session: NormalizedSession, spec: RequestSpec): Promise<AccountLibrarySyncResult<unknown>> => {
  const url = new URL(`${context.origin}${REST_PREFIX}${spec.path}`);
  for (const [key, value] of spec.params) url.searchParams.set(key, value);

  const headers: Record<string, string> = {
    apikey: context.apiKey,
    Authorization: `Bearer ${session.accessToken}`,
    Accept: 'application/json',
  };
  const init: RequestInit = { method: spec.method, headers, redirect: 'error' };
  if (spec.body !== undefined) {
    headers['Content-Type'] = 'application/json';
    init.body = JSON.stringify(spec.body);
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), context.timeoutMs);
  try {
    const response = await context.fetchImpl(url, { ...init, signal: controller.signal });
    const text = await readBoundedText(response);
    if (text === null) return fail('invalid-response');
    if (!response.ok) return fail(mapHttpError(response.status, text));
    let json: unknown;
    try {
      json = JSON.parse(text);
    } catch {
      return fail('invalid-response');
    }
    return ok(json);
  } catch {
    return fail('service-unavailable');
  } finally {
    clearTimeout(timer);
  }
};

/** Builds the account-library client. Fails closed when the host is not an allowed Supabase origin. */
export const createAccountLibrarySync = (
  options: AccountLibrarySyncOptions,
): AccountLibrarySyncResult<AccountLibrarySyncClient> => {
  if (typeof options.supabaseUrl !== 'string' || options.supabaseUrl.trim() === '') return fail('not-configured');
  if (typeof options.apiKey !== 'string' || !API_KEY_PATTERN.test(options.apiKey)) return fail('not-configured');
  const origin = resolveSupabaseOrigin(options.supabaseUrl.trim());
  if (origin === null) return fail('host-not-allowed');

  const context: Context = {
    origin,
    apiKey: options.apiKey,
    fetchImpl: options.fetchImpl ?? ((input, init) => fetch(input, init)),
    now: options.now ?? Date.now,
    timeoutMs: options.timeoutMs ?? DEFAULT_TIMEOUT_MS,
  };

  const applyIntent: AccountLibrarySyncClient['applyIntent'] = async (session, input) => {
    const normalized = normalizeSession(session);
    if (normalized === null) return fail('invalid-session');
    const intent = buildLibraryIntent(input, context.now());
    if (intent.ok === false) return fail(intent.error);

    const sent = await send(context, normalized, {
      method: 'POST',
      path: `/rpc/${LIBRARY_APPLY_RPC}`,
      params: [],
      body: toApplyIntentArgs(intent.value),
    });
    if (sent.ok === false) return sent;

    const row = parseLibraryRow(sent.value);
    if (row.ok === false) return fail('invalid-response');
    // The stored row may come from a newer intent of another device, so only the owner and package must match.
    if (row.value.userId !== normalized.userId || row.value.packageId !== intent.value.packageId) {
      return fail('invalid-response');
    }
    return ok(row.value);
  };

  const readSnapshot: AccountLibrarySyncClient['readSnapshot'] = async (session) => {
    const normalized = normalizeSession(session);
    if (normalized === null) return fail('invalid-session');

    // Request one row past the cap so parseLibrarySnapshot can detect an over-limit account.
    const sent = await send(context, normalized, {
      method: 'GET',
      path: '/user_package_library',
      params: [
        ['select', SNAPSHOT_SELECT],
        ['user_id', `eq.${normalized.userId}`],
        ['state', 'eq.installed'],
        ['order', 'package_id.asc'],
        ['limit', String(LIBRARY_LIMITS.INSTALLED_ROWS_MAX + 1)],
      ],
    });
    if (sent.ok === false) return sent;

    const parsed = parseLibrarySnapshot(sent.value);
    if (parsed.ok === false) return fail(parsed.error);
    if (parsed.value.some((row) => row.userId !== normalized.userId)) return fail('invalid-response');
    return ok(parsed.value);
  };

  const readOnboarding: AccountLibrarySyncClient['readOnboarding'] = async (session) => {
    const normalized = normalizeSession(session);
    if (normalized === null) return fail('invalid-session');

    const sent = await send(context, normalized, {
      method: 'GET',
      path: '/user_package_onboarding',
      params: [
        ['select', 'decision,decided_at'],
        ['user_id', `eq.${normalized.userId}`],
        ['limit', '1'],
      ],
    });
    if (sent.ok === false) return sent;

    const parsed = parseOnboardingSnapshot(sent.value);
    return parsed.ok === false ? fail(parsed.error) : ok(parsed.value);
  };

  const readDeviceRows: AccountLibrarySyncClient['readDeviceRows'] = async (session, deviceId) => {
    const normalized = normalizeSession(session);
    if (normalized === null) return fail('invalid-session');
    const device = parseDeviceId(deviceId);
    if (device.ok === false) return fail(device.error);

    // One row past the cap, so an over-limit device is detected rather than silently truncated.
    const sent = await send(context, normalized, {
      method: 'GET',
      path: '/user_package_library',
      params: [
        ['select', SNAPSHOT_SELECT],
        ['user_id', `eq.${normalized.userId}`],
        ['device_id', `eq.${device.value}`],
        ['order', 'package_id.asc'],
        ['limit', String(DEVICE_ROWS_MAX + 1)],
      ],
    });
    if (sent.ok === false) return sent;
    if (!Array.isArray(sent.value)) return fail('invalid-response');
    const items: readonly unknown[] = sent.value;
    if (items.length > DEVICE_ROWS_MAX) return fail('library-limit');
    const rows: LibraryRow[] = [];
    const seen = new Set<string>();
    for (const item of items) {
      const row = parseLibraryRow(item);
      if (row.ok === false) return fail('invalid-response');
      if (
        row.value.userId !== normalized.userId ||
        row.value.deviceId !== device.value ||
        seen.has(row.value.packageId)
      ) {
        return fail('invalid-response');
      }
      seen.add(row.value.packageId);
      rows.push(row.value);
    }
    return ok(rows);
  };

  return ok({ applyIntent, readSnapshot, readOnboarding, readDeviceRows });
};
