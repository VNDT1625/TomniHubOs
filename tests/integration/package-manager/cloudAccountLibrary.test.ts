/**
 * Account library sync, wire level (docs/platform/store-app-sync-design.md sections 4.6, 11 T15 and 12).
 *
 * Committed Store events reach Main through onRecordCommitted, are queued in the SyncOutbox and sent through the
 * account RPC by accountLibrarySync. The renderer only reads the result. Nothing here uses an HTTP DELETE: an uninstall
 * is a `removed` intent.
 */
import { randomUUID } from 'node:crypto';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('electron', () => ({
  app: {},
  BrowserWindow: {},
  dialog: {},
  ipcMain: {},
  MessageChannelMain: {},
  safeStorage: {},
}));

import type { PackageListing } from '@/common/packages';
import { loadCloudPackageLibrary } from '@/renderer/pages/hub/cloudPackageLibrary';
import {
  createAccountLibrarySync,
  type AccountLibraryFetch,
} from '@process/extensions/package-manager/library/accountLibrarySync';
import { DeviceState } from '@process/extensions/package-manager/library/deviceState';
import { SyncOutbox } from '@process/extensions/package-manager/library/syncOutbox';
import type { PackageRecordCommittedEvent } from '@process/extensions/package-manager';
import { createLibraryAccountRuntime } from '@process/extensions/package-manager/packageBridge';

const roots: string[] = [];
afterEach(async () => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

const SUPABASE_URL = 'https://abcdefghijkl.supabase.co';
const API_KEY = 'sb_publishable_test_key_0123456789';
const ACCOUNT = '11111111-1111-4111-8111-111111111111';
const OTHER_ACCOUNT = '22222222-2222-4222-8222-222222222222';
const DEVICE = '33333333-3333-4333-8333-333333333333';
const TOKEN = 'eyJhbGciOiJIUzI1NiJ9.CLOUD_LIBRARY_TOKEN_SENTINEL_0123.signature';
const NOW = Date.parse('2026-10-16T10:00:00.000Z');
const PACKAGE_ID = 'org.example.notes';
const RPC_PATH = '/rest/v1/rpc/package_library_apply_intent';

type SessionMode = 'online' | 'offline' | 'signed-out';
type Call = Readonly<{ url: URL; init: RequestInit }>;
type Wire = {
  calls: Call[];
  /** Status codes returned by the next account RPC calls, in order. Empty means success. */
  rpcFailures: number[];
  snapshotRows: unknown[];
  deviceRows: unknown[];
  /** When set, the account list read (not the device read) fails with this status. */
  snapshotStatus: number | null;
};

const STORED_ROW_DEFAULTS: Record<string, unknown> = {
  user_id: ACCOUNT,
  package_id: PACKAGE_ID,
  name: 'Notes',
  state: 'installed',
  installed_version: '1.0.0',
  trust: 'signed-store',
  entitlement: 'free',
  intent_at: '2026-10-16T10:00:00.000+00:00',
  device_id: DEVICE,
  removed_at: null,
  updated_at: '2026-10-16T10:00:00.500+00:00',
};

const jsonResponse = (body: unknown, status = 200): Response =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

/** Answers like the server: the RPC stores the intent and returns the row it wrote. */
const answer = (wire: Wire, url: URL, init: RequestInit): Response => {
  if (url.pathname === RPC_PATH) {
    const failure = wire.rpcFailures.shift();
    if (failure !== undefined) return new Response('{}', { status: failure });
    const body = JSON.parse(String(init.body)) as Record<string, unknown>;
    const removed = body.p_state === 'removed';
    return jsonResponse({
      ...STORED_ROW_DEFAULTS,
      package_id: body.p_package_id,
      name: body.p_name,
      state: body.p_state,
      installed_version: removed ? null : body.p_installed_version,
      trust: body.p_trust,
      entitlement: body.p_entitlement,
      intent_at: body.p_intent_at,
      device_id: body.p_device_id,
      removed_at: removed ? body.p_intent_at : null,
    });
  }
  if (url.pathname === '/rest/v1/user_package_library') {
    const deviceScoped = url.searchParams.has('device_id');
    if (!deviceScoped && wire.snapshotStatus !== null) return new Response('{}', { status: wire.snapshotStatus });
    return jsonResponse(deviceScoped ? wire.deviceRows : wire.snapshotRows);
  }
  if (url.pathname === '/rest/v1/user_package_onboarding') return jsonResponse([]);
  return new Response('{}', { status: 404 });
};

const storedRow = (overrides: Record<string, unknown> = {}): Record<string, unknown> => ({
  ...STORED_ROW_DEFAULTS,
  ...overrides,
});

const INSTALLED: PackageRecordCommittedEvent = {
  id: PACKAGE_ID,
  kind: 'installed',
  version: '1.0.0',
  trust: 'signed-store',
  delivery: 'downloaded-package',
};

const listingDouble = (id: string): PackageListing =>
  ({
    manifest: { id, name: 'Notes' },
    state: 'installed',
    delivery: 'downloaded-package',
    trust: 'signed-store',
    installedVersion: '1.0.0',
    installedTrust: 'signed-store',
    updateAvailable: false,
    compatible: true,
    enabled: true,
  }) as unknown as PackageListing;

const build = async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'tomni-cloud-library-'));
  roots.push(dir);

  const wire: Wire = { calls: [], rpcFailures: [], snapshotRows: [], deviceRows: [], snapshotStatus: null };
  const fetchImpl: AccountLibraryFetch = async (url, init) => {
    wire.calls.push({ url, init });
    return answer(wire, url, init);
  };
  const created = createAccountLibrarySync({ supabaseUrl: SUPABASE_URL, apiKey: API_KEY, fetchImpl, now: () => NOW });
  if (created.ok === false) throw new Error('account library client setup failed');

  const account: { mode: SessionMode; accountId: string } = { mode: 'online', accountId: ACCOUNT };
  const session = {
    snapshot: () =>
      account.mode === 'signed-out'
        ? { phase: 'unauthenticated' as const }
        : { phase: 'authenticated' as const, accountId: account.accountId },
    requireOnlineSession: () => {
      if (account.mode !== 'online') throw new Error('ACCOUNT_SESSION_ONLINE_REQUIRED');
      return { accessToken: TOKEN, accountId: account.accountId };
    },
  };

  const listeners = new Set<(event: PackageRecordCommittedEvent) => void>();
  const packages = {
    list: vi.fn(async () => []),
    status: vi.fn(async (id: string) => listingDouble(id)),
    redownloadPackage: vi.fn(),
    onRecordCommitted: (listener: (event: PackageRecordCommittedEvent) => void) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
  const deviceState = new DeviceState({ directory: dir, now: () => NOW, createId: () => DEVICE });
  const outboxPath = path.join(dir, 'outbox.json');
  const outbox = new SyncOutbox({ filePath: outboxPath, now: () => NOW, createId: randomUUID });
  const runtime = createLibraryAccountRuntime({
    packages: packages as never,
    session: session as never,
    client: created.value,
    deviceState,
    outbox,
    ready: async () => {},
    now: () => NOW,
  });
  runtime.subscribe();

  const emit = (event: PackageRecordCommittedEvent): void => {
    for (const listener of listeners) listener(event);
  };
  const rpcCalls = (): Call[] => wire.calls.filter((call) => call.url.pathname === RPC_PATH);
  const bodyOf = (call: Call | undefined): Record<string, unknown> =>
    JSON.parse(String(call?.init.body)) as Record<string, unknown>;

  return { runtime, wire, account, outbox, outboxPath, dir, emit, rpcCalls, bodyOf };
};

describe('committed Store events reach the account RPC through Main', () => {
  it('sends an install as an installed intent with the per-call token and no user id in the body', async () => {
    const fixture = await build();
    fixture.emit(INSTALLED);

    await vi.waitFor(() => expect(fixture.rpcCalls()).toHaveLength(1));
    const [call] = fixture.rpcCalls();
    expect(call?.url.origin).toBe(SUPABASE_URL);
    expect(call?.init.method).toBe('POST');
    expect(call?.init.headers).toMatchObject({ apikey: API_KEY, Authorization: `Bearer ${TOKEN}` });
    expect(fixture.bodyOf(call)).toEqual({
      p_package_id: PACKAGE_ID,
      p_name: 'Notes',
      p_state: 'installed',
      p_installed_version: '1.0.0',
      p_trust: 'signed-store',
      p_entitlement: 'free',
      p_intent_at: '2026-10-16T10:00:00.000Z',
      p_device_id: DEVICE,
    });
    expect(call?.url.toString()).not.toContain(TOKEN);

    await vi.waitFor(async () => expect(await fixture.outbox.pending(ACCOUNT)).toEqual({ ok: true, value: [] }));
  });

  it('sends an uninstall as a removed intent through the same RPC, never as an HTTP DELETE', async () => {
    const fixture = await build();
    fixture.emit({ ...INSTALLED, kind: 'removed' });

    await vi.waitFor(() => expect(fixture.rpcCalls()).toHaveLength(1));
    expect(fixture.rpcCalls()[0]?.init.method).toBe('POST');
    expect(fixture.bodyOf(fixture.rpcCalls()[0])).toMatchObject({ p_package_id: PACKAGE_ID, p_state: 'removed' });
    expect(fixture.wire.calls.some((call) => call.init.method === 'DELETE')).toBe(false);
  });

  it('never sends a local, bundled, or non-Store event', async () => {
    const fixture = await build();
    fixture.emit({ ...INSTALLED, trust: 'local-built' as never });
    fixture.emit({ ...INSTALLED, trust: 'trusted-first-party' as never });
    fixture.emit({ ...INSTALLED, trust: 'unsigned-revoked' as never });
    fixture.emit({ ...INSTALLED, delivery: 'bundled-package' as never });
    fixture.emit({ ...INSTALLED, kind: 'removed', trust: 'local-built' as never });

    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(fixture.wire.calls).toHaveLength(0);
    expect(await fixture.outbox.pending(ACCOUNT)).toEqual({ ok: true, value: [] });
  });

  it('queues nothing while signed out, because there is no account to attribute the change to', async () => {
    const fixture = await build();
    fixture.account.mode = 'signed-out';
    fixture.emit(INSTALLED);

    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(fixture.wire.calls).toHaveLength(0);
    expect(await fixture.outbox.pending(ACCOUNT)).toEqual({ ok: true, value: [] });
  });

  it('keeps a failed write in the account outbox, persists no token, and sends it once on the next snapshot', async () => {
    const fixture = await build();
    fixture.wire.rpcFailures.push(503);
    fixture.emit(INSTALLED);

    await vi.waitFor(async () => {
      const pending = await fixture.outbox.pending(ACCOUNT);
      expect(pending).toMatchObject({
        ok: true,
        value: [expect.objectContaining({ intent: expect.objectContaining({ packageId: PACKAGE_ID, state: 'installed' }) })],
      });
    });
    expect(fixture.rpcCalls()).toHaveLength(1);

    for (const file of [fixture.outboxPath, path.join(fixture.dir, 'device-state.json')]) {
      const text = await readFile(file, 'utf8').catch(() => '');
      expect(text).not.toContain(TOKEN);
    }

    const first = await fixture.runtime.snapshot();
    expect(first.ok).toBe(true);
    expect(fixture.rpcCalls()).toHaveLength(2);
    expect(fixture.bodyOf(fixture.rpcCalls()[1])).toEqual(fixture.bodyOf(fixture.rpcCalls()[0]));
    expect(await fixture.outbox.pending(ACCOUNT)).toEqual({ ok: true, value: [] });

    await fixture.runtime.snapshot();
    expect(fixture.rpcCalls()).toHaveLength(2);
  });

  it('coalesces an offline install and uninstall into one removed intent, and never replays it for another account', async () => {
    const fixture = await build();
    fixture.account.mode = 'offline';
    fixture.emit(INSTALLED);
    await vi.waitFor(async () => expect(await fixture.outbox.pending(ACCOUNT)).toMatchObject({ ok: true, value: [expect.any(Object)] }));
    fixture.emit({ ...INSTALLED, kind: 'removed' });
    await vi.waitFor(async () =>
      expect(await fixture.outbox.pending(ACCOUNT)).toMatchObject({
        ok: true,
        value: [expect.objectContaining({ intent: expect.objectContaining({ state: 'removed' }) })],
      }),
    );
    expect(fixture.wire.calls).toHaveLength(0);

    fixture.account.accountId = OTHER_ACCOUNT;
    fixture.account.mode = 'online';
    await fixture.runtime.snapshot();
    expect(fixture.rpcCalls()).toHaveLength(0);
    expect(await fixture.outbox.pending(ACCOUNT)).toMatchObject({ ok: true, value: [expect.any(Object)] });

    fixture.account.accountId = ACCOUNT;
    await fixture.runtime.snapshot();
    expect(fixture.rpcCalls()).toHaveLength(1);
    expect(fixture.bodyOf(fixture.rpcCalls()[0])).toMatchObject({ p_package_id: PACKAGE_ID, p_state: 'removed' });
    expect(await fixture.outbox.pending(ACCOUNT)).toEqual({ ok: true, value: [] });
  });
});

describe('renderer library read maps the Main result to the signed-in account', () => {
  const withWindow = (fixture: Awaited<ReturnType<typeof build>>): void => {
    vi.stubGlobal('window', { electronAPI: { accountLibrary: { snapshot: () => fixture.runtime.snapshot() } } });
  };

  it('returns the installed rows of the signed-in account', async () => {
    const fixture = await build();
    fixture.wire.snapshotRows = [storedRow()];
    withWindow(fixture);
    expect(await loadCloudPackageLibrary(ACCOUNT)).toEqual({
      ok: true,
      items: [{ package_id: PACKAGE_ID, name: 'Notes' }],
    });
  });

  it('reports a failed cloud read as service-unavailable, never as an empty or new account', async () => {
    const fixture = await build();
    fixture.wire.snapshotStatus = 404;
    withWindow(fixture);
    expect(await loadCloudPackageLibrary(ACCOUNT)).toEqual({ ok: false, reason: 'service-unavailable' });
  });

  it('reports a signed-out session as not-signed-in and sends nothing', async () => {
    const fixture = await build();
    fixture.account.mode = 'signed-out';
    withWindow(fixture);
    expect(await loadCloudPackageLibrary(ACCOUNT)).toEqual({ ok: false, reason: 'not-signed-in' });
    expect(fixture.wire.calls).toHaveLength(0);
  });
});
