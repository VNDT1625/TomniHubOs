import { describe, expect, it } from 'vitest';
import type { LibraryOnboarding, LibraryRow } from '@/common/packages/libraryContract';
import {
  decideLibraryPrompt,
  type LibraryDeviceApp,
  type LibraryPromptDecision,
  type LibraryPromptInput,
} from '@/renderer/pages/hub/libraryPromptDecision';

const USER = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const DEVICE = '11111111-1111-4111-8111-111111111111';
const ONBOARDED: LibraryOnboarding = { decision: 'installed', decidedAt: '2026-10-01T00:00:00.000Z' };

const row = (packageId: string, overrides: Partial<LibraryRow> = {}): LibraryRow => ({
  userId: USER,
  packageId,
  name: packageId,
  state: 'installed',
  installedVersion: '1.0.0',
  trust: 'signed-store',
  entitlement: 'free',
  intentAt: '2026-10-10T00:00:00.000Z',
  deviceId: DEVICE,
  removedAt: null,
  updatedAt: '2026-10-10T00:00:00.000Z',
  ...overrides,
});

const tombstone = (packageId: string): LibraryRow =>
  row(packageId, { state: 'removed', installedVersion: null, removedAt: '2026-10-12T00:00:00.000Z' });

const storeApp = (packageId: string): LibraryDeviceApp => ({ packageId, fromStore: true });
const repoApp = (packageId: string): LibraryDeviceApp => ({ packageId, fromStore: false });

const input = (overrides: Partial<LibraryPromptInput> = {}): LibraryPromptInput => ({
  onboarding: ONBOARDED,
  rows: [],
  deviceApps: [],
  availableIds: new Set<string>(),
  declinedIds: new Set<string>(),
  ...overrides,
});

/** Reduces a decision to ids and counts so table rows stay readable. */
const summarize = (decision: LibraryPromptDecision) => ({
  kind: decision.kind,
  missing: decision.kind === 'suggest' ? decision.missing.map((item) => item.packageId) : [],
  extrasCount: decision.extrasCount,
});

describe('decideLibraryPrompt (section 12 table)', () => {
  it.each<[string, LibraryPromptInput, ReturnType<typeof summarize>]>([
    [
      'brand-new account (no onboarding row) gives first-login',
      input({ onboarding: null, rows: [row('org.a')], availableIds: new Set(['org.a']) }),
      { kind: 'first-login', missing: [], extrasCount: 0 },
    ],
    [
      'brand-new account still counts Store extras',
      input({ onboarding: null, deviceApps: [storeApp('org.x')] }),
      { kind: 'first-login', missing: [], extrasCount: 1 },
    ],
    [
      'onboarding present with an empty list gives none',
      input({ rows: [] }),
      { kind: 'none', missing: [], extrasCount: 0 },
    ],
    [
      'available apps missing on this device give suggest, sorted by package id',
      input({
        rows: [row('org.b'), row('org.a')],
        availableIds: new Set(['org.a', 'org.b']),
      }),
      { kind: 'suggest', missing: ['org.a', 'org.b'], extrasCount: 0 },
    ],
    [
      'all account apps present on this device give none',
      input({
        rows: [row('org.a')],
        availableIds: new Set(['org.a']),
        deviceApps: [storeApp('org.a')],
      }),
      { kind: 'none', missing: [], extrasCount: 0 },
    ],
    [
      'declined ids are excluded from missing',
      input({
        rows: [row('org.a'), row('org.b')],
        availableIds: new Set(['org.a', 'org.b']),
        declinedIds: new Set(['org.a']),
      }),
      { kind: 'suggest', missing: ['org.b'], extrasCount: 0 },
    ],
    [
      'all missing apps declined give none',
      input({
        rows: [row('org.a')],
        availableIds: new Set(['org.a']),
        declinedIds: new Set(['org.a']),
      }),
      { kind: 'none', missing: [], extrasCount: 0 },
    ],
    [
      'apps not in the verified catalog (revoked or removed) are never suggested',
      input({ rows: [row('org.revoked')], availableIds: new Set(['org.other']) }),
      { kind: 'none', missing: [], extrasCount: 0 },
    ],
    [
      'tombstone rows are never suggested',
      input({ rows: [tombstone('org.a')], availableIds: new Set(['org.a']) }),
      { kind: 'none', missing: [], extrasCount: 0 },
    ],
    [
      'a needs-download record counts as present',
      input({
        rows: [row('org.a')],
        availableIds: new Set(['org.a']),
        deviceApps: [storeApp('org.a')],
      }),
      { kind: 'none', missing: [], extrasCount: 0 },
    ],
    [
      'a repo-converted copy with the same id counts as present, not as a Store install',
      input({
        rows: [row('org.a')],
        availableIds: new Set(['org.a']),
        deviceApps: [repoApp('org.a')],
      }),
      { kind: 'none', missing: [], extrasCount: 0 },
    ],
    [
      'repo-converted apps are never counted as extras',
      input({ deviceApps: [repoApp('local.tool')] }),
      { kind: 'none', missing: [], extrasCount: 0 },
    ],
    [
      'Store extras are counted and never produce a question',
      input({ deviceApps: [storeApp('org.x'), storeApp('org.y')] }),
      { kind: 'none', missing: [], extrasCount: 2 },
    ],
    [
      'extras accompany a suggest result',
      input({
        rows: [row('org.a')],
        availableIds: new Set(['org.a']),
        deviceApps: [storeApp('org.x')],
      }),
      { kind: 'suggest', missing: ['org.a'], extrasCount: 1 },
    ],
    [
      'a tombstone with a device copy still counts that copy as an extra',
      input({ rows: [tombstone('org.x')], availableIds: new Set(['org.x']), deviceApps: [storeApp('org.x')] }),
      { kind: 'none', missing: [], extrasCount: 1 },
    ],
    [
      'declines never reduce the extras count',
      input({ deviceApps: [storeApp('org.x')], declinedIds: new Set(['org.x']) }),
      { kind: 'none', missing: [], extrasCount: 1 },
    ],
    [
      'a duplicate account row is suggested once',
      input({
        rows: [row('org.a'), row('org.a')],
        availableIds: new Set(['org.a']),
      }),
      { kind: 'suggest', missing: ['org.a'], extrasCount: 0 },
    ],
    [
      'an unavailable app present on device is neither missing nor extra',
      input({
        rows: [row('org.a')],
        availableIds: new Set<string>(),
        deviceApps: [storeApp('org.a')],
      }),
      { kind: 'none', missing: [], extrasCount: 0 },
    ],
  ])('%s', (_name, value, expected) => {
    expect(summarize(decideLibraryPrompt(value))).toEqual(expected);
  });

  it('returns the account row objects so the prompt can show names', () => {
    const decision = decideLibraryPrompt(
      input({ rows: [row('org.a', { name: 'Notes' })], availableIds: new Set(['org.a']) }),
    );
    expect(decision.kind).toBe('suggest');
    if (decision.kind !== 'suggest') return;
    expect(decision.missing[0]?.name).toBe('Notes');
  });
});
