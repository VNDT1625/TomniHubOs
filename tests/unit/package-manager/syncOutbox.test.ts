import { mkdtemp, readFile, readdir, rm, writeFile, mkdir } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { OUTBOX_LIMITS, SyncOutbox } from '@/process/extensions/package-manager/library/syncOutbox';

const ACCOUNT = '7a1d0c2e-5b3f-4e8a-9d6c-0f1e2d3c4b5a';
const OTHER_ACCOUNT = '1c2d3e4f-5a6b-4c7d-8e9f-0a1b2c3d4e5f';
const DEVICE = '3f9c2b1e-8d4a-4c6b-9e2f-1a2b3c4d5e6f';
const OTHER_DEVICE = '9e8d7c6b-5a4f-4e3d-8c2b-1a0f9e8d7c6b';
const NOW = Date.parse('2026-10-16T12:00:00.000Z');
const OLD = NOW - 100 * 24 * 60 * 60 * 1000;

const sequentialIds = (): (() => string) => {
  let counter = 0;
  return () => {
    counter += 1;
    return `id-${counter}`;
  };
};

const intentFor = (packageId: string, overrides: Record<string, unknown> = {}): Record<string, unknown> => ({
  packageId,
  name: `App ${packageId}`,
  state: 'installed',
  installedVersion: '1.2.3',
  trust: 'signed-store',
  entitlement: 'free',
  intentAt: '2026-10-16T11:59:00.000Z',
  deviceId: DEVICE,
  ...overrides,
});

const outboxAt = (directory: string, now: number = NOW): SyncOutbox =>
  new SyncOutbox({ filePath: path.join(directory, 'outbox.json'), now: () => now, createId: sequentialIds() });

describe('SyncOutbox', () => {
  let directory: string;

  beforeEach(async () => {
    directory = await mkdtemp(path.join(os.tmpdir(), 'tomni-outbox-'));
  });

  afterEach(async () => {
    await rm(directory, { recursive: true, force: true });
  });

  it('coalesces a pending intent per account and package', async () => {
    const outbox = outboxAt(directory);
    const first = await outbox.enqueue(ACCOUNT, intentFor('tool.alpha'));
    const second = await outbox.enqueue(
      ACCOUNT,
      intentFor('tool.alpha', { state: 'removed', installedVersion: null, intentAt: '2026-10-16T11:59:30.000Z' })
    );

    expect(first).toEqual({ ok: true, value: { id: 'id-1', status: 'queued' } });
    expect(second).toEqual({ ok: true, value: { id: 'id-2', status: 'replaced' } });
    const pending = await outbox.pending(ACCOUNT);
    expect(pending.ok && pending.value.map((entry) => [entry.id, entry.intent.state])).toEqual([['id-2', 'removed']]);
  });

  it('keeps a newer intent from another device and does not replace it with an older one', async () => {
    const outbox = outboxAt(directory);
    await outbox.enqueue(ACCOUNT, intentFor('tool.alpha', { intentAt: '2026-10-16T11:59:00.000Z' }));

    const older = await outbox.enqueue(
      ACCOUNT,
      intentFor('tool.alpha', {
        deviceId: OTHER_DEVICE,
        state: 'removed',
        installedVersion: null,
        intentAt: '2026-10-16T11:00:00.000Z',
      })
    );
    expect(older).toEqual({ ok: true, value: { id: 'id-1', status: 'superseded' } });

    const newer = await outbox.enqueue(
      ACCOUNT,
      intentFor('tool.alpha', {
        deviceId: OTHER_DEVICE,
        state: 'removed',
        installedVersion: null,
        intentAt: '2026-10-16T11:59:30.000Z',
      })
    );
    expect(newer).toEqual({ ok: true, value: { id: 'id-2', status: 'replaced' } });
  });

  it('caps pending entries per account and isolates accounts', async () => {
    const outbox = outboxAt(directory);
    for (let index = 0; index < OUTBOX_LIMITS.PER_ACCOUNT; index++) {
      // eslint-disable-next-line no-await-in-loop -- Sequential calls keep generated ids and file order deterministic.
      const result = await outbox.enqueue(ACCOUNT, intentFor(`pkg.n${index}`));
      expect(result.ok).toBe(true);
    }

    expect(await outbox.enqueue(ACCOUNT, intentFor('pkg.overflow'))).toEqual({ ok: false, error: 'outbox-full' });
    // Coalescing an existing package does not need a new slot.
    expect((await outbox.enqueue(ACCOUNT, intentFor('pkg.n0', { name: 'Renamed' }))).ok).toBe(true);
    // Another account has its own limit.
    expect((await outbox.enqueue(OTHER_ACCOUNT, intentFor('pkg.overflow'))).ok).toBe(true);
    const otherPending = await outbox.pending(OTHER_ACCOUNT);
    expect(otherPending.ok && otherPending.value.length).toBe(1);
  });

  it('rejects invalid input without writing a file', async () => {
    const outbox = outboxAt(directory);
    expect(await outbox.enqueue(ACCOUNT, intentFor('bad id!'))).toEqual({ ok: false, error: 'invalid-package-id' });
    expect(await outbox.enqueue(ACCOUNT, intentFor('tool.alpha', { state: 'paused' }))).toEqual({
      ok: false,
      error: 'invalid-state',
    });
    expect(
      await outbox.enqueue(ACCOUNT, intentFor('tool.alpha', { deviceId: '00000000-0000-0000-0000-000000000000' }))
    ).toEqual({
      ok: false,
      error: 'invalid-device-id',
    });
    expect(await outbox.enqueue('not-an-account', intentFor('tool.alpha'))).toEqual({
      ok: false,
      error: 'invalid-account',
    });
    expect(await readdir(directory)).toEqual([]);
  });

  it('persists atomically and reloads the same entries', async () => {
    const first = outboxAt(directory);
    const queued = await first.enqueue(ACCOUNT, intentFor('tool.alpha'));
    await first.enqueue(OTHER_ACCOUNT, intentFor('tool.beta', { state: 'removed', installedVersion: null }));

    const reloaded = outboxAt(directory);
    const report = await reloaded.initialize();
    expect(report).toEqual({
      ok: true,
      value: { entries: 2, droppedExpired: 0, droppedInvalid: 0, recoveredFromCorrupt: false },
    });
    const pending = await reloaded.pending(ACCOUNT);
    expect(pending.ok && pending.value.map((entry) => entry.id)).toEqual([queued.ok ? queued.value.id : '']);
    expect(await readdir(directory)).toEqual(['outbox.json']);
  });

  it('never writes fields outside the intent contract', async () => {
    const outbox = outboxAt(directory);
    await outbox.enqueue(
      ACCOUNT,
      intentFor('tool.alpha', {
        accessToken: 'secret-token-value',
        localPath: 'C:/secret/path',
        permissions: ['fs.all'],
      })
    );

    const text = await readFile(path.join(directory, 'outbox.json'), 'utf8');
    expect(text).not.toContain('secret-token-value');
    expect(text).not.toContain('C:/secret/path');
    expect(text).not.toContain('fs.all');
    const stored = JSON.parse(text) as { entries: Array<{ intent: Record<string, unknown> }> };
    expect(Object.keys(stored.entries[0]?.intent ?? {}).toSorted()).toEqual(
      ['deviceId', 'entitlement', 'installedVersion', 'intentAt', 'name', 'packageId', 'state', 'trust'].toSorted()
    );
  });

  it('moves a corrupt file aside and starts empty', async () => {
    await writeFile(path.join(directory, 'outbox.json'), 'not json {', 'utf8');
    const outbox = outboxAt(directory);

    const report = await outbox.initialize();
    expect(report).toEqual({
      ok: true,
      value: { entries: 0, droppedExpired: 0, droppedInvalid: 0, recoveredFromCorrupt: true },
    });
    const names = await readdir(directory);
    const backup = names.find((name) => name.startsWith('outbox.json.corrupt-'));
    expect(backup).toBeDefined();
    expect(await readFile(path.join(directory, backup ?? ''), 'utf8')).toBe('not json {');
    expect((await outbox.enqueue(ACCOUNT, intentFor('tool.alpha'))).ok).toBe(true);
  });

  it('keeps valid entries and backs up the original when one entry is invalid', async () => {
    const seed = outboxAt(directory);
    await seed.enqueue(ACCOUNT, intentFor('tool.alpha'));
    const original = JSON.parse(await readFile(path.join(directory, 'outbox.json'), 'utf8')) as {
      entries: Array<Record<string, unknown>>;
    };
    original.entries.push({
      id: 'id-bad',
      userId: ACCOUNT,
      queuedAt: '2026-10-16T11:00:00.000Z',
      intent: { state: 'paused' },
    });
    await writeFile(path.join(directory, 'outbox.json'), JSON.stringify(original), 'utf8');

    const outbox = outboxAt(directory);
    const report = await outbox.initialize();
    expect(report).toEqual({
      ok: true,
      value: { entries: 1, droppedExpired: 0, droppedInvalid: 1, recoveredFromCorrupt: true },
    });
    const pending = await outbox.pending(ACCOUNT);
    expect(pending.ok && pending.value.map((entry) => entry.intent.packageId)).toEqual(['tool.alpha']);
    expect((await readdir(directory)).some((name) => name.startsWith('outbox.json.corrupt-'))).toBe(true);
  });

  it('drops entries older than 90 days at startup', async () => {
    const old = outboxAt(directory, OLD);
    await old.enqueue(ACCOUNT, intentFor('tool.alpha', { intentAt: new Date(OLD).toISOString() }));

    const report = await outboxAt(directory).initialize();
    expect(report).toEqual({
      ok: true,
      value: { entries: 0, droppedExpired: 1, droppedInvalid: 0, recoveredFromCorrupt: false },
    });
  });

  it('imports legacy renderer uninstalls once and skips installs and invalid rows', async () => {
    const outbox = outboxAt(directory);
    const raw = JSON.stringify([
      { action: 'uninstall', package_id: 'tool.alpha', name: 'Alpha' },
      { action: 'install', package_id: 'tool.beta', name: 'Beta' },
      { action: 'uninstall', package_id: 'bad id!', name: 'Bad' },
    ]);

    expect(await outbox.importLegacyRendererOutbox(ACCOUNT, raw, DEVICE)).toEqual({
      ok: true,
      value: { imported: 1, skipped: 2, alreadyImported: false },
    });
    const pending = await outbox.pending(ACCOUNT);
    expect(
      pending.ok && pending.value.map((entry) => [entry.intent.packageId, entry.intent.state, entry.intent.trust])
    ).toEqual([['tool.alpha', 'removed', 'signed-store']]);

    expect(await outbox.importLegacyRendererOutbox(ACCOUNT, raw, DEVICE)).toEqual({
      ok: true,
      value: { imported: 0, skipped: 0, alreadyImported: true },
    });
    // The marker survives a restart.
    const reloaded = outboxAt(directory);
    expect(await reloaded.importLegacyRendererOutbox(ACCOUNT, raw, DEVICE)).toEqual({
      ok: true,
      value: { imported: 0, skipped: 0, alreadyImported: true },
    });
  });

  it('does not let a legacy row replace a newer pending intent', async () => {
    const outbox = outboxAt(directory);
    await outbox.enqueue(ACCOUNT, intentFor('tool.alpha'));
    const raw = JSON.stringify([{ action: 'uninstall', package_id: 'tool.alpha', name: 'Alpha' }]);

    expect(await outbox.importLegacyRendererOutbox(ACCOUNT, raw, DEVICE)).toEqual({
      ok: true,
      value: { imported: 0, skipped: 1, alreadyImported: false },
    });
    const pending = await outbox.pending(ACCOUNT);
    expect(pending.ok && pending.value.map((entry) => entry.intent.state)).toEqual(['installed']);
  });

  it('does not mark an account as imported when there is no legacy key', async () => {
    const outbox = outboxAt(directory);
    expect(await outbox.importLegacyRendererOutbox(ACCOUNT, null, DEVICE)).toEqual({
      ok: true,
      value: { imported: 0, skipped: 0, alreadyImported: false },
    });
    const raw = JSON.stringify([{ action: 'uninstall', package_id: 'tool.alpha', name: 'Alpha' }]);
    expect(await outbox.importLegacyRendererOutbox(ACCOUNT, raw, DEVICE)).toEqual({
      ok: true,
      value: { imported: 1, skipped: 0, alreadyImported: false },
    });
  });

  it('acknowledges only the entry that is still pending', async () => {
    const outbox = outboxAt(directory);
    const first = await outbox.enqueue(ACCOUNT, intentFor('tool.alpha'));
    const second = await outbox.enqueue(ACCOUNT, intentFor('tool.alpha', { name: 'Newer' }));
    const firstId = first.ok ? first.value.id : '';
    const secondId = second.ok ? second.value.id : '';

    expect(await outbox.acknowledge(firstId)).toEqual({ ok: true, value: false });
    expect(await outbox.acknowledge(secondId)).toEqual({ ok: true, value: true });
    expect(await outbox.pending(ACCOUNT)).toEqual({ ok: true, value: [] });
    expect(await outbox.acknowledge('bad id!')).toEqual({ ok: false, error: 'invalid-intent' });
  });

  it('restores the previous state when the atomic write fails', async () => {
    const outbox = outboxAt(directory);
    expect((await outbox.enqueue(ACCOUNT, intentFor('tool.alpha'))).ok).toBe(true);

    // Replace the library folder with a plain file so the next write cannot create its temporary file.
    await rm(directory, { recursive: true, force: true });
    await writeFile(directory, 'blocker', 'utf8');
    expect(await outbox.enqueue(ACCOUNT, intentFor('tool.beta'))).toEqual({ ok: false, error: 'outbox-write-failed' });
    const pending = await outbox.pending(ACCOUNT);
    expect(pending.ok && pending.value.map((entry) => entry.intent.packageId)).toEqual(['tool.alpha']);

    await rm(directory, { force: true });
    await mkdir(directory, { recursive: true });
    expect((await outbox.enqueue(ACCOUNT, intentFor('tool.beta'))).ok).toBe(true);
  });
});
