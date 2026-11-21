import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  createAccountLibrarySync,
  resolveSupabaseOrigin,
  type AccountLibraryFetch,
  type AccountLibrarySession,
  type AccountLibrarySyncClient,
} from '@/process/extensions/package-manager/library/accountLibrarySync';

const SUPABASE_URL = 'https://abcdefghijkl.supabase.co';
const API_KEY = 'sb_publishable_test_key_0123456789';
const USER_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const OTHER_USER_ID = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const DEVICE_ID = '11111111-1111-4111-8111-111111111111';
const TOKEN = 'eyJhbGciOiJIUzI1NiJ9.SECRET_TOKEN_SENTINEL_0123456789.signature';
const NOW = Date.parse('2026-10-16T12:00:00.000Z');
const SESSION: AccountLibrarySession = { accessToken: TOKEN, userId: USER_ID };

type Call = Readonly<{ url: URL; init: RequestInit }>;

const dbRow = (overrides: Record<string, unknown> = {}): Record<string, unknown> => ({
  user_id: USER_ID,
  package_id: 'org.example.notes',
  name: 'Notes',
  state: 'installed',
  installed_version: '1.2.0',
  trust: 'signed-store',
  entitlement: 'free',
  intent_at: '2026-10-16T11:59:00.123456+00:00',
  device_id: DEVICE_ID,
  removed_at: null,
  updated_at: '2026-10-16T11:59:00.500+00:00',
  ...overrides,
});

const jsonResponse = (body: unknown, status = 200): Response =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

const recorder = (respond: (call: Call) => Promise<Response> | Response) => {
  const calls: Call[] = [];
  const fetchImpl: AccountLibraryFetch = async (url, init) => {
    const call: Call = { url, init };
    calls.push(call);
    return respond(call);
  };
  return { calls, fetchImpl };
};

const buildClient = (fetchImpl: AccountLibraryFetch, timeoutMs?: number): AccountLibrarySyncClient => {
  const result = createAccountLibrarySync({
    supabaseUrl: SUPABASE_URL,
    apiKey: API_KEY,
    fetchImpl,
    now: () => NOW,
    ...(timeoutMs === undefined ? {} : { timeoutMs }),
  });
  if (!result.ok) throw new Error('test client setup failed');
  return result.value;
};

const expectNoToken = (value: unknown): void => {
  expect(String(JSON.stringify(value) ?? '')).not.toContain(TOKEN);
};

const INTENT = {
  packageId: 'org.example.notes',
  name: 'Notes',
  state: 'installed',
  installedVersion: '1.2.0',
  trust: 'signed-store',
  entitlement: 'free',
  intentAt: '2026-10-16T11:59:00.000Z',
  deviceId: DEVICE_ID,
};

afterEach(() => {
  vi.restoreAllMocks();
});

describe('resolveSupabaseOrigin (host allowlist)', () => {
  it('accepts a Supabase project origin and normalizes case and trailing slash', () => {
    expect(resolveSupabaseOrigin('https://ABCDEFGHIJKL.supabase.co/')).toBe('https://abcdefghijkl.supabase.co');
  });

  it.each([
    'http://abcdefghijkl.supabase.co',
    'https://evil.com',
    'https://supabase.co',
    'https://a.b.supabase.co',
    'https://abcdefghijkl.supabase.co.evil.com',
    'https://user:pass@abcdefghijkl.supabase.co',
    'https://abcdefghijkl.supabase.co:8443',
    'https://abcdefghijkl.supabase.co/rest/v1',
    'https://abcdefghijkl.supabase.co?x=1',
    'https://abcdefghijkl.supabase.co#frag',
    'https://abcdefghijkl.supabase.co.',
    'https://127.0.0.1',
    'not a url',
  ])('rejects %s', (value) => {
    expect(resolveSupabaseOrigin(value)).toBeNull();
  });
});

describe('createAccountLibrarySync', () => {
  it('fails closed on a host outside the allowlist without sending anything', () => {
    const { calls, fetchImpl } = recorder(() => jsonResponse([]));
    const result = createAccountLibrarySync({ supabaseUrl: 'https://evil.example', apiKey: API_KEY, fetchImpl });
    expect(result).toEqual({ ok: false, error: 'host-not-allowed' });
    expect(calls).toHaveLength(0);
  });

  it('rejects a missing or malformed publishable key', () => {
    const result = createAccountLibrarySync({ supabaseUrl: SUPABASE_URL, apiKey: 'short key' });
    expect(result).toEqual({ ok: false, error: 'not-configured' });
  });
});

describe('applyIntent', () => {
  it('posts the RPC arguments with the per-call token in the header only', async () => {
    const { calls, fetchImpl } = recorder(() => jsonResponse(dbRow()));
    const result = await buildClient(fetchImpl).applyIntent(SESSION, INTENT);

    expect(result.ok).toBe(true);
    if (result.ok) expect(result.value).toMatchObject({ userId: USER_ID, packageId: 'org.example.notes', state: 'installed' });
    expect(calls).toHaveLength(1);
    const [call] = calls;
    expect(call?.url.origin).toBe(SUPABASE_URL);
    expect(call?.url.pathname).toBe('/rest/v1/rpc/package_library_apply_intent');
    expect(call?.init.method).toBe('POST');
    expect(call?.init.redirect).toBe('error');
    expect(call?.init.headers).toMatchObject({ apikey: API_KEY, Authorization: `Bearer ${TOKEN}` });
    expect(call?.url.toString()).not.toContain(TOKEN);
    expect(JSON.parse(String(call?.init.body))).toEqual({
      p_package_id: 'org.example.notes',
      p_name: 'Notes',
      p_state: 'installed',
      p_installed_version: '1.2.0',
      p_trust: 'signed-store',
      p_entitlement: 'free',
      p_intent_at: '2026-10-16T11:59:00.000Z',
      p_device_id: DEVICE_ID,
    });
  });

  it('rejects an invalid intent before any request is sent', async () => {
    const { calls, fetchImpl } = recorder(() => jsonResponse(dbRow()));
    const result = await buildClient(fetchImpl).applyIntent(SESSION, { ...INTENT, name: '' });
    expect(result).toEqual({ ok: false, error: 'invalid-name' });
    expect(calls).toHaveLength(0);
  });

  it('rejects a token-shaped string that could carry header separators', async () => {
    const { calls, fetchImpl } = recorder(() => jsonResponse(dbRow()));
    const result = await buildClient(fetchImpl).applyIntent({ accessToken: 'abc\r\nX-Evil: 1', userId: USER_ID }, INTENT);
    expect(result).toEqual({ ok: false, error: 'invalid-session' });
    expect(calls).toHaveLength(0);
  });

  it('treats a stored row owned by another user as an invalid response', async () => {
    const { fetchImpl } = recorder(() => jsonResponse(dbRow({ user_id: OTHER_USER_ID })));
    expect(await buildClient(fetchImpl).applyIntent(SESSION, INTENT)).toEqual({ ok: false, error: 'invalid-response' });
  });

  it('treats a stored row for another package as an invalid response', async () => {
    const { fetchImpl } = recorder(() => jsonResponse(dbRow({ package_id: 'org.example.other' })));
    expect(await buildClient(fetchImpl).applyIntent(SESSION, INTENT)).toEqual({ ok: false, error: 'invalid-response' });
  });

  it('maps the server row cap to library-limit', async () => {
    const { fetchImpl } = recorder(() => jsonResponse({ code: 'P0001', message: 'LIBRARY_LIMIT' }, 400));
    expect(await buildClient(fetchImpl).applyIntent(SESSION, INTENT)).toEqual({ ok: false, error: 'library-limit' });
  });

  it('maps a rejected argument to server-rejected', async () => {
    const { fetchImpl } = recorder(() => jsonResponse({ code: 'P0001', message: 'INVALID_NAME' }, 400));
    expect(await buildClient(fetchImpl).applyIntent(SESSION, INTENT)).toEqual({ ok: false, error: 'server-rejected' });
  });
});

describe('readSnapshot', () => {
  it('reads installed rows only, scoped to the owner, one row past the cap', async () => {
    const { calls, fetchImpl } = recorder(() => jsonResponse([dbRow(), dbRow({ package_id: 'org.example.todo' })]));
    const result = await buildClient(fetchImpl).readSnapshot(SESSION);

    expect(result.ok).toBe(true);
    if (result.ok) expect(result.value.map((row) => row.packageId)).toEqual(['org.example.notes', 'org.example.todo']);
    const [call] = calls;
    expect(call?.url.pathname).toBe('/rest/v1/user_package_library');
    expect(call?.init.method).toBe('GET');
    expect(call?.url.searchParams.get('state')).toBe('eq.installed');
    expect(call?.url.searchParams.get('user_id')).toBe(`eq.${USER_ID}`);
    expect(call?.url.searchParams.get('limit')).toBe('501');
    expect(call?.url.searchParams.get('order')).toBe('package_id.asc');
    expect(call?.url.toString()).not.toContain(TOKEN);
  });

  it('fails the whole snapshot when one row is invalid', async () => {
    const { fetchImpl } = recorder(() => jsonResponse([dbRow(), dbRow({ package_id: 'bad id' })]));
    expect(await buildClient(fetchImpl).readSnapshot(SESSION)).toEqual({ ok: false, error: 'invalid-snapshot' });
  });

  it('fails when a package appears twice', async () => {
    const { fetchImpl } = recorder(() => jsonResponse([dbRow(), dbRow()]));
    expect(await buildClient(fetchImpl).readSnapshot(SESSION)).toEqual({ ok: false, error: 'invalid-snapshot' });
  });

  it('fails when the list exceeds the installed-row cap', async () => {
    const rows = Array.from({ length: 501 }, (_, index) => dbRow({ package_id: `pkg.app${index}` }));
    const { fetchImpl } = recorder(() => jsonResponse(rows));
    expect(await buildClient(fetchImpl).readSnapshot(SESSION)).toEqual({ ok: false, error: 'library-limit' });
  });

  it('rejects rows that belong to another user', async () => {
    const { fetchImpl } = recorder(() => jsonResponse([dbRow({ user_id: OTHER_USER_ID })]));
    expect(await buildClient(fetchImpl).readSnapshot(SESSION)).toEqual({ ok: false, error: 'invalid-response' });
  });
});

describe('readDeviceRows (per-device crash repair read)', () => {
  it('reads installed and removed rows this device wrote, scoped to the owner and device', async () => {
    const removed = dbRow({
      package_id: 'org.example.gone',
      state: 'removed',
      installed_version: null,
      removed_at: '2026-10-16T11:30:00.000Z',
    });
    const { calls, fetchImpl } = recorder(() => jsonResponse([dbRow(), removed]));
    const result = await buildClient(fetchImpl).readDeviceRows(SESSION, DEVICE_ID.toUpperCase());

    expect(result.ok).toBe(true);
    if (result.ok) expect(result.value.map((row) => [row.packageId, row.state])).toEqual([
      ['org.example.notes', 'installed'],
      ['org.example.gone', 'removed'],
    ]);
    const [call] = calls;
    expect(call?.url.pathname).toBe('/rest/v1/user_package_library');
    expect(call?.url.searchParams.get('state')).toBeNull();
    expect(call?.url.searchParams.get('user_id')).toBe(`eq.${USER_ID}`);
    expect(call?.url.searchParams.get('device_id')).toBe(`eq.${DEVICE_ID}`);
    expect(call?.url.searchParams.get('limit')).toBe('2001');
    expect(call?.url.toString()).not.toContain(TOKEN);
  });

  it('rejects a row written by another device', async () => {
    const { fetchImpl } = recorder(() => jsonResponse([dbRow({ device_id: '22222222-2222-4222-8222-222222222222' })]));
    expect(await buildClient(fetchImpl).readDeviceRows(SESSION, DEVICE_ID)).toEqual({ ok: false, error: 'invalid-response' });
  });

  it('rejects a row that belongs to another user', async () => {
    const { fetchImpl } = recorder(() => jsonResponse([dbRow({ user_id: OTHER_USER_ID })]));
    expect(await buildClient(fetchImpl).readDeviceRows(SESSION, DEVICE_ID)).toEqual({ ok: false, error: 'invalid-response' });
  });

  it('fails with library-limit above the per-device cap instead of truncating', async () => {
    const rows = Array.from({ length: 2001 }, (_, index) => dbRow({ package_id: `pkg.app${index}` }));
    const { fetchImpl } = recorder(() => jsonResponse(rows));
    expect(await buildClient(fetchImpl).readDeviceRows(SESSION, DEVICE_ID)).toEqual({ ok: false, error: 'library-limit' });
  });

  it('rejects a malformed device id before any request is sent', async () => {
    const { calls, fetchImpl } = recorder(() => jsonResponse([]));
    expect(await buildClient(fetchImpl).readDeviceRows(SESSION, 'not-a-uuid')).toEqual({ ok: false, error: 'invalid-device-id' });
    expect(calls).toHaveLength(0);
  });
});

describe('readOnboarding', () => {
  it('returns null for an empty result, which means a brand-new account', async () => {
    const { fetchImpl } = recorder(() => jsonResponse([]));
    expect(await buildClient(fetchImpl).readOnboarding(SESSION)).toEqual({ ok: true, value: null });
  });

  it('returns the recorded decision', async () => {
    const { calls, fetchImpl } = recorder(() => jsonResponse([{ decision: 'skipped', decided_at: '2026-10-15T08:00:00Z' }]));
    const result = await buildClient(fetchImpl).readOnboarding(SESSION);
    expect(result).toEqual({ ok: true, value: { decision: 'skipped', decidedAt: '2026-10-15T08:00:00.000Z' } });
    expect(calls[0]?.url.pathname).toBe('/rest/v1/user_package_onboarding');
  });

  it('never reports a failed read as a brand-new account', async () => {
    const { fetchImpl } = recorder(() => {
      throw new Error('ECONNRESET');
    });
    const result = await buildClient(fetchImpl).readOnboarding(SESSION);
    expect(result).toEqual({ ok: false, error: 'service-unavailable' });
  });

  it('maps an HTTP 401 to unauthorized', async () => {
    const { fetchImpl } = recorder(() => jsonResponse({ message: 'JWT expired' }, 401));
    expect(await buildClient(fetchImpl).readOnboarding(SESSION)).toEqual({ ok: false, error: 'unauthorized' });
  });
});

describe('transport limits', () => {
  it('aborts a request that exceeds the timeout', async () => {
    const hangingFetch: AccountLibraryFetch = (_url, init) =>
      new Promise<Response>((_resolve, reject) => {
        init.signal?.addEventListener('abort', () => reject(new Error('aborted')));
      });
    expect(await buildClient(hangingFetch, 5).readSnapshot(SESSION)).toEqual({ ok: false, error: 'service-unavailable' });
  });

  it('rejects an oversized response body', async () => {
    const { fetchImpl } = recorder(() => jsonResponse('a'.repeat(1_048_577)));
    expect(await buildClient(fetchImpl).readSnapshot(SESSION)).toEqual({ ok: false, error: 'invalid-response' });
  });
});

describe('token and secret handling', () => {
  it('keeps the token out of results, errors, request bodies and console output', async () => {
    const logSpies = [
      vi.spyOn(console, 'log').mockImplementation(() => undefined),
      vi.spyOn(console, 'info').mockImplementation(() => undefined),
      vi.spyOn(console, 'warn').mockImplementation(() => undefined),
      vi.spyOn(console, 'error').mockImplementation(() => undefined),
      vi.spyOn(console, 'debug').mockImplementation(() => undefined),
    ];
    const results: unknown[] = [];
    const { calls, fetchImpl } = recorder((call) => {
      if (call.url.pathname.endsWith('/rpc/package_library_apply_intent')) return jsonResponse(dbRow());
      if (call.url.pathname.endsWith('/user_package_library')) return jsonResponse([dbRow()]);
      return jsonResponse([]);
    });
    const client = buildClient(fetchImpl);

    results.push(await client.applyIntent(SESSION, INTENT));
    results.push(await client.readSnapshot(SESSION));
    results.push(await client.readOnboarding(SESSION));

    // A transport failure whose message echoes the token must not leak into the result.
    const leakingFetch: AccountLibraryFetch = async () => {
      throw new Error(`socket closed while sending ${TOKEN}`);
    };
    results.push(await buildClient(leakingFetch).readSnapshot(SESSION));

    // A server error body that echoes the token must not leak into the result.
    const echoingFetch: AccountLibraryFetch = async () => jsonResponse({ message: TOKEN }, 500);
    results.push(await buildClient(echoingFetch).readSnapshot(SESSION));

    for (const result of results) expectNoToken(result);
    for (const call of calls) {
      expect(call.url.toString()).not.toContain(TOKEN);
      expect(String(call.init.body ?? '')).not.toContain(TOKEN);
    }
    for (const spy of logSpies) {
      expect(spy).not.toHaveBeenCalled();
    }
  });
});
