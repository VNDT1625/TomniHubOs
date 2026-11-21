import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { DEVICE_STATE_LIMITS, DeviceState } from '@/process/extensions/package-manager/library/deviceState';

const ACCOUNT = '7a1d0c2e-5b3f-4e8a-9d6c-0f1e2d3c4b5a';
const OTHER_ACCOUNT = '1c2d3e4f-5a6b-4c7d-8e9f-0a1b2c3d4e5f';
const NEW_DEVICE = '3f9c2b1e-8d4a-4c6b-9e2f-1a2b3c4d5e6f';
const NOW = Date.parse('2026-10-16T12:00:00.000Z');

/** Account ids for the eviction test: the last hex group changes with the index. */
const accountIdAt = (index: number): string => `00000000-0000-4000-8000-${index.toString(16).padStart(12, '0')}`;

describe('DeviceState', () => {
  let directory: string;

  beforeEach(async () => {
    directory = await mkdtemp(path.join(os.tmpdir(), 'tomni-device-state-'));
  });

  afterEach(async () => {
    await rm(directory, { recursive: true, force: true });
  });

  const stateAt = (now: number = NOW, createId?: () => string): DeviceState =>
    new DeviceState({
      directory,
      now: () => now,
      createId: createId ?? ((): string => '3f9c2b1e-8d4a-4c6b-9e2f-1a2b3c4d5e6f'),
    });

  it('creates one device id, keeps it across instances, and stores only the id', async () => {
    const first = await stateAt().deviceId();
    const second = await stateAt().deviceId();

    expect(first).toEqual({ ok: true, value: NEW_DEVICE });
    expect(second).toEqual({ ok: true, value: NEW_DEVICE });
    expect(JSON.parse(await readFile(path.join(directory, 'device.json'), 'utf8'))).toEqual({
      schemaVersion: 1,
      deviceId: NEW_DEVICE,
    });
  });

  it('moves a corrupt device file aside and creates a new id', async () => {
    await writeFile(path.join(directory, 'device.json'), '{broken', 'utf8');

    const result = await stateAt().deviceId();
    expect(result).toEqual({ ok: true, value: NEW_DEVICE });
    const names = await readdir(directory);
    const backup = names.find((name) => name.startsWith('device.json.corrupt-'));
    expect(backup).toBeDefined();
    expect(await readFile(path.join(directory, backup ?? ''), 'utf8')).toBe('{broken');
  });

  it('persists declines per account across restarts', async () => {
    await stateAt().declinePackages(ACCOUNT, ['tool.alpha', 'tool.beta']);

    const reloaded = await stateAt().accountState(ACCOUNT);
    expect(reloaded.ok && reloaded.value?.declinedPackageIds).toEqual(['tool.alpha', 'tool.beta']);
  });

  it('keeps declines when the account switches on the same device', async () => {
    const device = stateAt();
    await device.declinePackages(ACCOUNT, ['tool.alpha']);

    // Account B has no record yet, so nothing is suggested or hidden for it from A's declines.
    const b = await device.accountState(OTHER_ACCOUNT);
    expect(b).toEqual({ ok: true, value: null });
    await device.declinePackages(OTHER_ACCOUNT, ['tool.gamma']);

    // Switching back to A still has A's declines, and B's decline does not leak into A.
    const a = await stateAt().accountState(ACCOUNT);
    expect(a.ok && a.value?.declinedPackageIds).toEqual(['tool.alpha']);
    const bAgain = await stateAt().accountState(OTHER_ACCOUNT);
    expect(bAgain.ok && bAgain.value?.declinedPackageIds).toEqual(['tool.gamma']);
  });

  it('rejects invalid package ids and invalid accounts without changing state', async () => {
    const device = stateAt();
    expect(await device.declinePackages(ACCOUNT, ['tool.alpha', 'bad id!'])).toEqual({
      ok: false,
      error: 'invalid-package-id',
    });
    expect(await device.declinePackages('not-an-account', ['tool.alpha'])).toEqual({
      ok: false,
      error: 'invalid-account',
    });
    const state = await device.accountState(ACCOUNT);
    expect(state).toEqual({ ok: true, value: null });
  });

  it('forgets the oldest declines once the per-account cap is reached', async () => {
    const device = stateAt();
    const ids = Array.from(
      { length: DEVICE_STATE_LIMITS.DECLINED_PER_ACCOUNT + 5 },
      (_unused, index) => `pkg.n${index}`
    );
    for (let offset = 0; offset < ids.length; offset += DEVICE_STATE_LIMITS.DECLINE_BATCH) {
      // eslint-disable-next-line no-await-in-loop -- Batches run in order so the oldest declines are forgotten first.
      await device.declinePackages(ACCOUNT, ids.slice(offset, offset + DEVICE_STATE_LIMITS.DECLINE_BATCH));
    }

    const state = await device.accountState(ACCOUNT);
    const declined = state.ok && state.value ? state.value.declinedPackageIds : [];
    expect(declined).toHaveLength(DEVICE_STATE_LIMITS.DECLINED_PER_ACCOUNT);
    expect(declined[0]).toBe('pkg.n5');
    expect(declined.at(-1)).toBe(`pkg.n${ids.length - 1}`);
  });

  it('stores the extras notice dismissal per account and validates the count', async () => {
    const device = stateAt();
    expect(await device.dismissExtrasNotice(ACCOUNT, 3)).toEqual({
      ok: true,
      value: { dismissedAt: '2026-10-16T12:00:00.000Z', dismissedCount: 3 },
    });
    for (const bad of [-1, 1.5, '3', DEVICE_STATE_LIMITS.EXTRAS_COUNT_MAX + 1]) {
      // eslint-disable-next-line no-await-in-loop -- Inputs are checked one at a time so each failure is attributable.
      expect(await device.dismissExtrasNotice(ACCOUNT, bad)).toEqual({ ok: false, error: 'invalid-count' });
    }

    const state = await stateAt().accountState(ACCOUNT);
    expect(state.ok && state.value?.extrasNotice).toEqual({
      dismissedAt: '2026-10-16T12:00:00.000Z',
      dismissedCount: 3,
    });
  });

  it('caches the onboarding decision and rejects an unknown decision', async () => {
    const device = stateAt();
    const onboarding = { decision: 'installed', decidedAt: '2026-10-16T10:00:00.000Z' };
    expect(await device.recordOnboarding(ACCOUNT, onboarding)).toEqual({ ok: true, value: onboarding });
    expect(
      await device.recordOnboarding(ACCOUNT, { decision: 'maybe', decidedAt: '2026-10-16T10:00:00.000Z' })
    ).toEqual({
      ok: false,
      error: 'invalid-onboarding',
    });

    const state = await stateAt().accountState(ACCOUNT);
    expect(state.ok && state.value?.onboarding).toEqual(onboarding);
  });

  it('purges one account and leaves the others', async () => {
    const device = stateAt();
    await device.declinePackages(ACCOUNT, ['tool.alpha']);
    await device.declinePackages(OTHER_ACCOUNT, ['tool.beta']);

    expect(await device.purgeAccount(ACCOUNT)).toEqual({ ok: true, value: true });
    expect(await device.purgeAccount(ACCOUNT)).toEqual({ ok: true, value: false });
    const other = await stateAt().accountState(OTHER_ACCOUNT);
    expect(other.ok && other.value?.declinedPackageIds).toEqual(['tool.beta']);
  });

  it('quarantines a corrupt state file and starts with no accounts', async () => {
    await writeFile(path.join(directory, 'device-state.json'), 'not json', 'utf8');

    const state = await stateAt().accountState(ACCOUNT);
    expect(state).toEqual({ ok: true, value: null });
    const names = await readdir(directory);
    expect(names.some((name) => name.startsWith('device-state.json.corrupt-'))).toBe(true);
  });

  it('drops only the invalid account record and keeps the valid one', async () => {
    const valid = {
      userId: ACCOUNT,
      declinedPackageIds: ['tool.alpha'],
      extrasNotice: null,
      onboarding: null,
      lastSeenAt: '2026-10-16T11:00:00.000Z',
    };
    const invalid = {
      userId: OTHER_ACCOUNT,
      declinedPackageIds: ['bad id!'],
      extrasNotice: null,
      onboarding: null,
      lastSeenAt: '2026-10-16T11:00:00.000Z',
    };
    await writeFile(
      path.join(directory, 'device-state.json'),
      JSON.stringify({ schemaVersion: 1, accounts: [valid, invalid] }),
      'utf8'
    );

    const device = stateAt();
    const kept = await device.accountState(ACCOUNT);
    expect(kept.ok && kept.value?.declinedPackageIds).toEqual(['tool.alpha']);
    expect(await device.accountState(OTHER_ACCOUNT)).toEqual({ ok: true, value: null });
    expect((await readdir(directory)).some((name) => name.startsWith('device-state.json.corrupt-'))).toBe(true);
  });

  it('forgets the least recently seen account at the account cap', async () => {
    let tick = 0;
    const device = new DeviceState({
      directory,
      now: () => NOW + tick * 1000,
      createId: (): string => NEW_DEVICE,
    });
    for (let index = 0; index < DEVICE_STATE_LIMITS.ACCOUNTS + 1; index++) {
      tick += 1;
      // eslint-disable-next-line no-await-in-loop -- Each account gets a later clock tick, so calls must run in order.
      await device.declinePackages(accountIdAt(index), ['tool.alpha']);
    }

    expect(await device.accountState(accountIdAt(0))).toEqual({ ok: true, value: null });
    const newest = await device.accountState(accountIdAt(DEVICE_STATE_LIMITS.ACCOUNTS));
    expect(newest.ok && newest.value?.declinedPackageIds).toEqual(['tool.alpha']);
  });
});
