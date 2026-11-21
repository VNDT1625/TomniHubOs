/**
 * @vitest-environment jsdom
 */

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  flushCloudPackageOutbox,
  importLegacyOutboxOnce,
  loadCloudPackageLibrary,
} from '@/renderer/pages/hub/cloudPackageLibrary';

const USER = '11111111-2222-4333-8444-555555555555';
const OTHER = '99999999-2222-4333-8444-555555555555';
const LEGACY_KEY = `tomni.hub.cloud-package-outbox.${USER}`;

const libraryRow = (packageId: string, userId = USER) => ({
  userId,
  packageId,
  name: `Name ${packageId}`,
  state: 'installed',
  installedVersion: '1.0.0',
  trust: 'signed-store',
  entitlement: 'free',
  intentAt: '2026-10-16T00:00:00.000Z',
  deviceId: '22222222-2222-4222-8222-222222222222',
  removedAt: null,
  updatedAt: '2026-10-16T00:00:00.000Z',
});

const accountLibrary = vi.hoisted(() => ({
  snapshot: vi.fn(),
  decline: vi.fn(),
  restore: vi.fn(),
}));

/** Installs a fake preload bridge. Pass extra members to model a channel that exists. */
const setBridge = (library: Record<string, unknown> | undefined): void => {
  (window as unknown as { electronAPI?: { accountLibrary?: unknown } }).electronAPI =
    library === undefined ? undefined : { accountLibrary: library };
};

describe('renderer account library client (IPC only)', () => {
  const fetchSpy = vi.fn();

  beforeEach(() => {
    accountLibrary.snapshot.mockReset();
    accountLibrary.decline.mockReset();
    accountLibrary.restore.mockReset();
    fetchSpy.mockReset();
    vi.stubGlobal('fetch', fetchSpy);
    setBridge(accountLibrary);
    window.localStorage.clear();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    setBridge(undefined);
    window.localStorage.clear();
  });

  it('reads the account list through Main and maps rows without any renderer network call', async () => {
    accountLibrary.snapshot.mockResolvedValue({
      ok: true,
      data: { rows: [libraryRow('com.tomni.calculator')], onboarding: null, declinedIds: [] },
    });

    await expect(loadCloudPackageLibrary(USER)).resolves.toEqual({
      ok: true,
      items: [{ package_id: 'com.tomni.calculator', name: 'Name com.tomni.calculator' }],
    });
    expect(accountLibrary.snapshot).toHaveBeenCalledTimes(1);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('reports not-signed-in when Main denies the sender or the session', async () => {
    accountLibrary.snapshot.mockResolvedValue({ ok: false, error: 'DENIED' });
    await expect(loadCloudPackageLibrary(USER)).resolves.toEqual({ ok: false, reason: 'not-signed-in' });
  });

  it('reports service-unavailable for other errors, a rejected call, or a missing bridge', async () => {
    accountLibrary.snapshot.mockResolvedValue({ ok: false, error: 'UNAVAILABLE' });
    await expect(loadCloudPackageLibrary(USER)).resolves.toEqual({ ok: false, reason: 'service-unavailable' });

    accountLibrary.snapshot.mockRejectedValue(new Error('ipc down'));
    await expect(loadCloudPackageLibrary(USER)).resolves.toEqual({ ok: false, reason: 'service-unavailable' });

    setBridge(undefined);
    await expect(loadCloudPackageLibrary(USER)).resolves.toEqual({ ok: false, reason: 'service-unavailable' });
  });

  it('rejects the whole snapshot when one row is invalid, never returning a partial list', async () => {
    accountLibrary.snapshot.mockResolvedValue({
      ok: true,
      data: { rows: [libraryRow('com.tomni.ok'), libraryRow('bad id with spaces')], onboarding: null, declinedIds: [] },
    });
    await expect(loadCloudPackageLibrary(USER)).resolves.toEqual({ ok: false, reason: 'service-unavailable' });
  });

  it('treats rows for another account as not-signed-in', async () => {
    accountLibrary.snapshot.mockResolvedValue({
      ok: true,
      data: { rows: [libraryRow('com.tomni.calculator', OTHER)], onboarding: null, declinedIds: [] },
    });
    await expect(loadCloudPackageLibrary(USER)).resolves.toEqual({ ok: false, reason: 'not-signed-in' });
  });

  it('never reports a failed read as an empty library', async () => {
    accountLibrary.snapshot.mockRejectedValue(new Error('timeout'));
    const result = await loadCloudPackageLibrary(USER);
    expect(result.ok).toBe(false);
  });

  it('keeps the legacy outbox key when the preload has no importLegacyOutbox method', async () => {
    window.localStorage.setItem(LEGACY_KEY, '[]');
    await expect(importLegacyOutboxOnce(USER)).resolves.toBe('channel-unavailable');
    expect(window.localStorage.getItem(LEGACY_KEY)).toBe('[]');
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('hands the raw legacy string to Main once and removes the key only after an ok result', async () => {
    const importLegacyOutbox = vi.fn().mockResolvedValue({ ok: true });
    setBridge({ ...accountLibrary, importLegacyOutbox });
    window.localStorage.setItem(LEGACY_KEY, '[{"action":"install"}]');

    await expect(importLegacyOutboxOnce(USER)).resolves.toBe('handed');
    expect(importLegacyOutbox).toHaveBeenCalledWith({ userId: USER, raw: '[{"action":"install"}]' });
    expect(importLegacyOutbox).toHaveBeenCalledTimes(1);
    expect(window.localStorage.getItem(LEGACY_KEY)).toBeNull();
  });

  it('keeps the legacy key when Main rejects the handoff', async () => {
    setBridge({ ...accountLibrary, importLegacyOutbox: vi.fn().mockResolvedValue({ ok: false, error: 'IO_ERROR' }) });
    window.localStorage.setItem(LEGACY_KEY, '[]');

    await expect(importLegacyOutboxOnce(USER)).resolves.toBe('rejected');
    expect(window.localStorage.getItem(LEGACY_KEY)).toBe('[]');
  });

  it('does not send oversized legacy data over IPC', async () => {
    const importLegacyOutbox = vi.fn().mockResolvedValue({ ok: true });
    setBridge({ ...accountLibrary, importLegacyOutbox });
    window.localStorage.setItem(LEGACY_KEY, 'x'.repeat(32_001));

    await expect(importLegacyOutboxOnce(USER)).resolves.toBe('rejected');
    expect(importLegacyOutbox).not.toHaveBeenCalled();
  });

  it('reports none when no legacy key exists', async () => {
    await expect(importLegacyOutboxOnce(USER)).resolves.toBe('none');
  });

  it('keeps the flush entry point callable and network-free for existing callers', async () => {
    await expect(flushCloudPackageOutbox(USER)).resolves.toBeUndefined();
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('keeps Supabase/PostgREST session access out of the renderer client and the package client', () => {
    const hubDir = resolve(process.cwd(), 'packages/desktop/src/renderer/pages/hub');
    const librarySource = readFileSync(resolve(hubDir, 'cloudPackageLibrary.ts'), 'utf8');
    const clientSource = readFileSync(resolve(hubDir, 'packageClient.ts'), 'utf8');
    expect(librarySource).not.toMatch(/supabaseAuth|rest\/v1|fetchWithTimeout|tomni_supabase_session/);
    expect(clientSource).not.toMatch(/cloudPackageLibrary|syncCompletedPackageMutation/);
  });
});
