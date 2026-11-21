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

import type { PackageListing, PackageRecordCommittedEvent } from '@/common/packages';
import type { LibraryQueueChangedEvent } from '@/common/packages/libraryContract';
import type { LibraryRow } from '@/common/packages/libraryContract';
import type { AccountLibrarySyncClient } from '@process/extensions/package-manager/library/accountLibrarySync';
import { DeviceState } from '@process/extensions/package-manager/library/deviceState';
import { SyncOutbox } from '@process/extensions/package-manager/library/syncOutbox';
import {
  createLibraryAccountRuntime,
  planLibraryCrashRepair,
  type LibraryCommittedApp,
} from '@process/extensions/package-manager/packageBridge';

const roots: string[] = [];
afterEach(async () => {
  vi.restoreAllMocks();
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

const ACCOUNT = '11111111-1111-4111-8111-111111111111';
const OTHER_ACCOUNT = '22222222-2222-4222-8222-222222222222';
const TOKEN = 'test-access-token-0123456789abcdef';
const NOW = Date.parse('2026-10-16T10:00:00.000Z');

const STORE_INSTALL: PackageRecordCommittedEvent = {
  id: 'com.store.app',
  kind: 'installed',
  version: '1.2.0',
  trust: 'signed-store',
  delivery: 'downloaded-package',
};

type SessionMode = 'online' | 'offline' | 'signed-out';

/** Main-side session double. Online sessions return the token, which the runtime must use only per call. */
const sessionDouble = () => {
  const state: { mode: SessionMode; accountId: string } = { mode: 'online', accountId: ACCOUNT };
  return {
    state,
    session: {
      snapshot: () =>
        state.mode === 'signed-out' ? { phase: 'unauthenticated' as const } : { phase: 'authenticated' as const, accountId: state.accountId },
      requireOnlineSession: () => {
        if (state.mode !== 'online') throw new Error('ACCOUNT_SESSION_ONLINE_REQUIRED');
        return { accessToken: TOKEN, accountId: state.accountId };
      },
    },
  };
};

const clientDouble = () => {
  const ok = { ok: true as const, value: {} as LibraryRow };
  const client = {
    applyIntent: vi.fn(async () => ok),
    readSnapshot: vi.fn(async () => ({ ok: true as const, value: [] as readonly LibraryRow[] })),
    readOnboarding: vi.fn(async () => ({ ok: true as const, value: { decision: 'installed' as const, decidedAt: '2026-10-01T00:00:00.000Z' } })),
    readDeviceRows: vi.fn(async () => ({ ok: true as const, value: [] as readonly LibraryRow[] })),
  };
  return client;
};

const listingDouble = (partial: Record<string, unknown>): PackageListing =>
  ({
    manifest: { id: 'com.store.app', name: 'Store app' },
    state: 'installed',
    delivery: 'downloaded-package',
    trust: 'signed-store',
    installedVersion: '1.2.0',
    installedTrust: 'signed-store',
    updateAvailable: false,
    compatible: true,
    enabled: true,
    ...partial,
  }) as unknown as PackageListing;

const build = async (options: { client?: ReturnType<typeof clientDouble> | undefined; listings?: PackageListing[] } = {}) => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'tomni-library-sync-'));
  roots.push(dir);
  const listeners = new Set<(event: PackageRecordCommittedEvent) => void>();
  const packages = {
    list: vi.fn(async () => options.listings ?? []),
    status: vi.fn(async (id: string) => listingDouble({ manifest: { id, name: `App ${id}` } })),
    redownloadPackage: vi.fn(async () => listingDouble({ state: 'installed' })),
    onRecordCommitted: (listener: (event: PackageRecordCommittedEvent) => void) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
  const account = sessionDouble();
  const client = options.client === undefined ? clientDouble() : options.client;
  const deviceState = new DeviceState({ directory: dir, now: () => NOW, createId: () => '33333333-3333-4333-8333-333333333333' });
  const outboxPath = path.join(dir, 'outbox.json');
  const outbox = new SyncOutbox({ filePath: outboxPath, now: () => NOW, createId: randomUUID });
  const queueEvents: LibraryQueueChangedEvent[] = [];
  const runtime = createLibraryAccountRuntime({
    packages: packages as never,
    session: account.session,
    client,
    deviceState,
    outbox,
    ready: async () => {},
    now: () => NOW,
    onQueueChanged: (event) => queueEvents.push(event),
  });
  const unsubscribe = runtime.subscribe();
  const emit = (event: PackageRecordCommittedEvent): void => {
    for (const listener of listeners) listener(event);
  };
  return { runtime, client, packages, account: account.state, deviceState, outbox, outboxPath, dir, emit, unsubscribe, queueEvents };
};

describe('committed Store reports', () => {
  it('queues a Store install and sends it with the per-call token, never persisting the token', async () => {
    const fixture = await build();
    fixture.emit(STORE_INSTALL);

    await vi.waitFor(() => expect(fixture.client.applyIntent).toHaveBeenCalledTimes(1));
    const [session, intent] = fixture.client.applyIntent.mock.calls[0] as unknown as [
      { accessToken: string; userId: string },
      Record<string, unknown>,
    ];
    expect(session).toEqual({ accessToken: TOKEN, userId: ACCOUNT });
    expect(intent).toMatchObject({
      packageId: 'com.store.app',
      name: 'App com.store.app',
      state: 'installed',
      installedVersion: '1.2.0',
      trust: 'signed-store',
      entitlement: 'free',
      deviceId: '33333333-3333-4333-8333-333333333333',
    });

    await vi.waitFor(async () => expect((await fixture.outbox.pending(ACCOUNT)) as { ok: true; value: unknown[] }).toEqual({ ok: true, value: [] }));
    for (const file of [fixture.outboxPath, path.join(fixture.dir, 'device-state.json')]) {
      const text = await readFile(file, 'utf8').catch(() => '');
      expect(text).not.toContain(TOKEN);
    }
  });

  it('reports a committed uninstall as a removed tombstone', async () => {
    const fixture = await build();
    fixture.emit({ ...STORE_INSTALL, kind: 'removed' });

    await vi.waitFor(() => expect(fixture.client.applyIntent).toHaveBeenCalledTimes(1));
    const intent = fixture.client.applyIntent.mock.calls[0]?.[1] as unknown as Record<string, unknown>;
    expect(intent).toMatchObject({ packageId: 'com.store.app', state: 'removed' });
  });

  it('never reports repo-converted or bundled packages', async () => {
    const fixture = await build();
    fixture.emit({ ...STORE_INSTALL, trust: 'trusted-first-party', delivery: 'bundled-package' });
    fixture.emit({ ...STORE_INSTALL, id: 'com.store.other', delivery: 'bundled-package' });

    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(fixture.client.applyIntent).not.toHaveBeenCalled();
    expect(await fixture.outbox.pending(ACCOUNT)).toEqual({ ok: true, value: [] });
  });

  it('queues nothing while signed out, because there is no account to attribute the change to', async () => {
    const fixture = await build();
    fixture.account.mode = 'signed-out';
    fixture.emit(STORE_INSTALL);

    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(fixture.client.applyIntent).not.toHaveBeenCalled();
    expect(await fixture.outbox.pending(ACCOUNT)).toEqual({ ok: true, value: [] });
  });

  it('keeps an offline intent queued and sends it on the next snapshot', async () => {
    const fixture = await build();
    fixture.account.mode = 'offline';
    fixture.emit(STORE_INSTALL);

    await vi.waitFor(async () => expect(await fixture.outbox.pending(ACCOUNT)).toMatchObject({ ok: true, value: [expect.any(Object)] }));
    expect(fixture.client.applyIntent).not.toHaveBeenCalled();

    fixture.account.mode = 'online';
    const snapshot = await fixture.runtime.snapshot();
    expect(snapshot.ok).toBe(true);
    expect(fixture.client.applyIntent).toHaveBeenCalledTimes(1);
    expect(await fixture.outbox.pending(ACCOUNT)).toEqual({ ok: true, value: [] });
  });

  it('keeps the entry on a transient failure and drops it on a server rejection', async () => {
    const fixture = await build();
    fixture.client.applyIntent.mockResolvedValueOnce({ ok: false, error: 'service-unavailable' } as never);
    fixture.emit(STORE_INSTALL);
    await vi.waitFor(() => expect(fixture.client.applyIntent).toHaveBeenCalledTimes(1));
    await vi.waitFor(async () => expect((await fixture.outbox.pending(ACCOUNT)) as { value: unknown[] }).toMatchObject({ value: [expect.any(Object)] }));

    fixture.client.applyIntent.mockResolvedValueOnce({ ok: false, error: 'server-rejected' } as never);
    await fixture.runtime.snapshot();
    expect(await fixture.outbox.pending(ACCOUNT)).toEqual({ ok: true, value: [] });
  });
});

describe('queue state for the Hub notice', () => {
  it('reports queued after a transient failure and clears once a later flush sends everything', async () => {
    const fixture = await build();
    fixture.client.applyIntent.mockResolvedValueOnce({ ok: false, error: 'service-unavailable' } as never);
    fixture.emit(STORE_INSTALL);

    await vi.waitFor(() => expect(fixture.queueEvents).toContainEqual({ queued: true }));
    expect(fixture.queueEvents.at(-1)).toEqual({ queued: true });

    await fixture.runtime.snapshot();
    expect(await fixture.outbox.pending(ACCOUNT)).toEqual({ ok: true, value: [] });
    expect(fixture.queueEvents.at(-1)).toEqual({ queued: false });
  });

  it('reports queued while offline, before any send is attempted', async () => {
    const fixture = await build();
    fixture.account.mode = 'offline';
    fixture.emit(STORE_INSTALL);

    await vi.waitFor(() => expect(fixture.queueEvents.at(-1)).toEqual({ queued: true }));
    expect(fixture.client.applyIntent).not.toHaveBeenCalled();
  });

  it('clears the notice when the server rejects the entry, because nothing stays queued', async () => {
    const fixture = await build();
    fixture.account.mode = 'offline';
    fixture.emit(STORE_INSTALL);
    await vi.waitFor(() => expect(fixture.queueEvents.at(-1)).toEqual({ queued: true }));

    fixture.account.mode = 'online';
    fixture.client.applyIntent.mockResolvedValueOnce({ ok: false, error: 'server-rejected' } as never);
    await fixture.runtime.snapshot();
    expect(fixture.queueEvents.at(-1)).toEqual({ queued: false });
  });

  it('reports nothing when a signed-out change is never queued', async () => {
    const fixture = await build();
    fixture.account.mode = 'signed-out';
    fixture.emit(STORE_INSTALL);

    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(fixture.queueEvents).toEqual([]);
  });
});

describe('snapshot for the login prompt', () => {
  it('is denied when signed out and unavailable when offline, without reading the account list', async () => {
    const fixture = await build();
    fixture.account.mode = 'signed-out';
    expect(await fixture.runtime.snapshot()).toEqual({ ok: false, error: 'DENIED' });
    fixture.account.mode = 'offline';
    expect(await fixture.runtime.snapshot()).toEqual({ ok: false, error: 'UNAVAILABLE' });
    expect(fixture.client.readSnapshot).not.toHaveBeenCalled();
  });

  it('never treats a failed onboarding read as a brand-new account', async () => {
    const client = clientDouble();
    client.readOnboarding.mockResolvedValueOnce({ ok: false, error: 'service-unavailable' } as never);
    const fixture = await build({ client });
    expect(await fixture.runtime.snapshot()).toEqual({ ok: false, error: 'UNAVAILABLE' });
  });

  it('returns the account rows, the onboarding decision and this device declines', async () => {
    const fixture = await build();
    await fixture.runtime.decline(['com.store.declined']);

    const result = await fixture.runtime.snapshot();
    expect(result).toEqual({
      ok: true,
      data: {
        rows: [],
        onboarding: { decision: 'installed', decidedAt: '2026-10-01T00:00:00.000Z' },
        declinedIds: ['com.store.declined'],
      },
    });
  });

  it('crash repair re-reports a committed Store install that the account list is missing', async () => {
    const fixture = await build({
      listings: [
        listingDouble({ manifest: { id: 'com.store.crashed', name: 'Crashed app' }, installedVersion: '2.0.0' }),
        listingDouble({
          manifest: { id: 'com.local.built', name: 'Local' },
          installedTrust: 'trusted-first-party',
          delivery: 'bundled-package',
        }),
      ],
    });

    await fixture.runtime.snapshot();
    expect(fixture.client.applyIntent).toHaveBeenCalledTimes(1);
    const intent = fixture.client.applyIntent.mock.calls[0]?.[1] as unknown as Record<string, unknown>;
    expect(intent).toMatchObject({ packageId: 'com.store.crashed', state: 'installed', installedVersion: '2.0.0' });
  });
});

describe('per-device crash repair', () => {
  const DEVICE = '33333333-3333-4333-8333-333333333333';
  const committed = () => [listingDouble({ manifest: { id: 'com.store.crashed', name: 'Crashed app' }, installedVersion: '2.0.0' })];
  const deviceRow = (state: 'installed' | 'removed'): LibraryRow => ({
    userId: ACCOUNT,
    packageId: 'com.store.crashed',
    name: 'Crashed app',
    state,
    installedVersion: state === 'installed' ? '2.0.0' : null,
    trust: 'signed-store',
    entitlement: 'free',
    intentAt: '2026-10-01T00:00:00.000Z',
    deviceId: DEVICE,
    removedAt: state === 'removed' ? '2026-10-02T00:00:00.000Z' : null,
    updatedAt: null,
  });

  it('reads only this device rows, using this device id', async () => {
    const fixture = await build({ listings: committed() });
    await fixture.runtime.snapshot();
    expect(fixture.client.readDeviceRows).toHaveBeenCalledWith({ accessToken: TOKEN, userId: ACCOUNT }, DEVICE);
  });

  it('never re-adds a tombstone this device wrote', async () => {
    const client = clientDouble();
    client.readDeviceRows.mockResolvedValueOnce({ ok: true, value: [deviceRow('removed')] } as never);
    const fixture = await build({ client, listings: committed() });
    await fixture.runtime.snapshot();
    expect(fixture.client.applyIntent).not.toHaveBeenCalled();
  });

  it('does not repeat an install this device already reported', async () => {
    const client = clientDouble();
    client.readDeviceRows.mockResolvedValueOnce({ ok: true, value: [deviceRow('installed')] } as never);
    const fixture = await build({ client, listings: committed() });
    await fixture.runtime.snapshot();
    expect(fixture.client.applyIntent).not.toHaveBeenCalled();
  });

  it('repairs when no row of this device exists, even if another device removed the app', async () => {
    const fixture = await build({ listings: committed() });
    await fixture.runtime.snapshot();
    expect(fixture.client.applyIntent).toHaveBeenCalledTimes(1);
  });

  it('skips the repair when the device rows cannot be read, and the snapshot still succeeds', async () => {
    const client = clientDouble();
    client.readDeviceRows.mockResolvedValueOnce({ ok: false, error: 'service-unavailable' } as never);
    const fixture = await build({ client, listings: committed() });
    expect((await fixture.runtime.snapshot()).ok).toBe(true);
    expect(fixture.client.applyIntent).not.toHaveBeenCalled();
  });
});

describe('restore outcomes', () => {
  const rowFor = (packageId: string): LibraryRow => ({
    userId: ACCOUNT,
    packageId,
    name: packageId,
    state: 'installed',
    installedVersion: '1.0.0',
    trust: 'signed-store',
    entitlement: 'free',
    intentAt: '2026-10-01T00:00:00.000Z',
    deviceId: '44444444-4444-4444-8444-444444444444',
    removedAt: null,
    updatedAt: null,
  });
  const withRow = (packageId: string) => {
    const client = clientDouble();
    client.readSnapshot.mockResolvedValueOnce({ ok: true, value: [rowFor(packageId)] } as never);
    return client;
  };

  it('returns INSTALL_REQUIRED for an app that is not on this device, and downloads nothing', async () => {
    const fixture = await build({ client: withRow('com.store.absent') });
    fixture.packages.status.mockResolvedValueOnce(
      listingDouble({ manifest: { id: 'com.store.absent', name: 'Absent' }, state: 'available', installedVersion: undefined }),
    );
    expect(await fixture.runtime.restore('com.store.absent')).toEqual({ ok: false, error: 'INSTALL_REQUIRED' });
    expect(fixture.packages.redownloadPackage).not.toHaveBeenCalled();
  });

  it('reports enabled false and ENABLE_FAILED when the download succeeds but enabling fails', async () => {
    const fixture = await build({ client: withRow('com.store.broken') });
    fixture.packages.status.mockResolvedValueOnce(
      listingDouble({ manifest: { id: 'com.store.broken', name: 'Broken' }, state: 'needs-download' }),
    );
    fixture.packages.redownloadPackage.mockResolvedValueOnce(
      listingDouble({ state: 'installed', enabled: false, lastError: 'PACKAGE_ACTIVATION_FAILED' }),
    );
    expect(await fixture.runtime.restore('com.store.broken')).toEqual({ ok: true, enabled: false, enableError: 'ENABLE_FAILED' });
  });

  it('reports the current state of an app already on this device without downloading', async () => {
    const fixture = await build({ client: withRow('com.store.present') });
    expect(await fixture.runtime.restore('com.store.present')).toEqual({ ok: true, enabled: true });
    expect(fixture.packages.redownloadPackage).not.toHaveBeenCalled();
  });

  it('maps a failed download to UNAVAILABLE', async () => {
    const fixture = await build({ client: withRow('com.store.offline') });
    fixture.packages.status.mockResolvedValueOnce(
      listingDouble({ manifest: { id: 'com.store.offline', name: 'Offline' }, state: 'needs-download' }),
    );
    fixture.packages.redownloadPackage.mockRejectedValueOnce(new Error('network down'));
    expect(await fixture.runtime.restore('com.store.offline')).toEqual({ ok: false, error: 'UNAVAILABLE' });
  });
});

describe('legacy import account binding', () => {
  it('refuses a payload for another account, and any import while signed out', async () => {
    const fixture = await build();
    const raw = JSON.stringify([{ action: 'uninstall', package_id: 'com.store.legacy', name: 'Legacy' }]);
    expect(await fixture.runtime.importLegacyOutbox(OTHER_ACCOUNT, raw)).toEqual({ ok: false, error: 'DENIED' });
    fixture.account.mode = 'signed-out';
    expect(await fixture.runtime.importLegacyOutbox(ACCOUNT, raw)).toEqual({ ok: false, error: 'DENIED' });
    expect(await fixture.outbox.pending(ACCOUNT)).toEqual({ ok: true, value: [] });
  });
});
describe('declines', () => {
  it('persist per account and survive an account switch', async () => {
    const fixture = await build();
    expect(await fixture.runtime.decline(['com.store.a'])).toEqual({ ok: true });

    fixture.account.accountId = OTHER_ACCOUNT;
    const other = await fixture.runtime.snapshot();
    expect(other).toMatchObject({ ok: true, data: { declinedIds: [] } });

    fixture.account.accountId = ACCOUNT;
    const back = await fixture.runtime.snapshot();
    expect(back).toMatchObject({ ok: true, data: { declinedIds: ['com.store.a'] } });
  });

  it('are refused when signed out', async () => {
    const fixture = await build();
    fixture.account.mode = 'signed-out';
    expect(await fixture.runtime.decline(['com.store.a'])).toEqual({ ok: false, error: 'DENIED' });
  });
});

describe('restore', () => {
  const restoreRows = (entitlement: 'free' | 'paid'): readonly LibraryRow[] => [
    {
      userId: ACCOUNT,
      packageId: 'com.store.restore',
      name: 'Restore',
      state: 'installed',
      installedVersion: '1.0.0',
      trust: 'signed-store',
      entitlement,
      intentAt: '2026-10-01T00:00:00.000Z',
      deviceId: '44444444-4444-4444-8444-444444444444',
      removedAt: null,
      updatedAt: null,
    },
  ];

  it('re-downloads a needs-download Store app and enables it through the manual path', async () => {
    const client = clientDouble();
    client.readSnapshot.mockResolvedValueOnce({ ok: true, value: restoreRows('free') } as never);
    const fixture = await build({ client, listings: [] });
    fixture.packages.status.mockResolvedValueOnce(
      listingDouble({ manifest: { id: 'com.store.restore', name: 'Restore' }, state: 'needs-download' }),
    );

    expect(await fixture.runtime.restore('com.store.restore')).toEqual({ ok: true, enabled: true });
    expect(fixture.packages.redownloadPackage).toHaveBeenCalledWith('com.store.restore', { enable: true });
  });

  it('refuses paid rows, ids outside the account list, and apps with no missing payload', async () => {
    const paidClient = clientDouble();
    paidClient.readSnapshot.mockResolvedValueOnce({ ok: true, value: restoreRows('paid') } as never);
    const paid = await build({ client: paidClient });
    expect(await paid.runtime.restore('com.store.restore')).toEqual({ ok: false, error: 'DENIED' });
    expect(paid.packages.redownloadPackage).not.toHaveBeenCalled();

    const absent = await build();
    expect(await absent.runtime.restore('com.store.unknown')).toEqual({ ok: false, error: 'NOT_FOUND' });

    const installedClient = clientDouble();
    installedClient.readSnapshot.mockResolvedValueOnce({ ok: true, value: restoreRows('free') } as never);
    const installed = await build({ client: installedClient });
    expect(await installed.runtime.restore('com.store.restore')).toEqual({ ok: true, enabled: true });
    expect(installed.packages.redownloadPackage).not.toHaveBeenCalled();
  });
});

describe('legacy renderer outbox', () => {
  it('imports uninstall rows once for the account', async () => {
    const fixture = await build();
    const raw = JSON.stringify([{ action: 'uninstall', package_id: 'com.store.legacy', name: 'Legacy' }]);
    expect(await fixture.runtime.importLegacyOutbox(ACCOUNT, raw)).toEqual({ ok: true, imported: 1, skipped: 0, alreadyImported: false });
    expect(await fixture.runtime.importLegacyOutbox(ACCOUNT, raw)).toEqual({ ok: true, imported: 0, skipped: 0, alreadyImported: true });

    const pending = await fixture.outbox.pending(ACCOUNT);
    expect(pending.ok === true && pending.value.map((entry) => [entry.intent.packageId, entry.intent.state])).toEqual([
      ['com.store.legacy', 'removed'],
    ]);
  });
});

describe('planLibraryCrashRepair', () => {
  const app = (packageId: string): LibraryCommittedApp => ({
    packageId,
    name: packageId,
    version: '1.0.0',
    trust: 'signed-store',
    entitlement: 'free',
  });
  const row = (packageId: string): LibraryRow => ({
    userId: ACCOUNT,
    packageId,
    name: packageId,
    state: 'installed',
    installedVersion: '1.0.0',
    trust: 'signed-store',
    entitlement: 'free',
    intentAt: '2026-10-01T00:00:00.000Z',
    deviceId: '44444444-4444-4444-8444-444444444444',
    removedAt: null,
    updatedAt: null,
  });

  it.each([
    ['missing from the account list', [app('b.app')], [], new Set<string>(), ['b.app']],
    ['already listed', [app('b.app')], [row('b.app')], new Set<string>(), []],
    ['already pending in the outbox', [app('b.app')], [], new Set(['b.app']), []],
    ['a tombstone from this device blocks repair', [app('b.app')], [{ ...row('b.app'), state: 'removed', installedVersion: null, removedAt: '2026-10-02T00:00:00.000Z' }], new Set<string>(), []],
    ['sorted by package id', [app('c.app'), app('a.app')], [], new Set<string>(), ['a.app', 'c.app']],
  ])('%s', (_name, committed, rows, pendingPackageIds, expected) => {
    const planned = planLibraryCrashRepair({ committed, rows, pendingPackageIds });
    expect(planned.map((item) => item.packageId)).toEqual(expected);
  });
});
