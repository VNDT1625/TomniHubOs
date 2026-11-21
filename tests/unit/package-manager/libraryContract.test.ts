import { describe, expect, it } from 'vitest';
import {
  LIBRARY_LIMITS,
  buildLibraryIntent,
  clampIntentAt,
  parseDeviceId,
  parseInstalledVersion,
  parseLibraryEntitlement,
  parseLibraryName,
  parseLibraryRow,
  parseLibrarySnapshot,
  parseLibraryTrust,
  parseOnboardingSnapshot,
  parsePackageId,
  shouldApplyIntent,
  toApplyIntentArgs,
  type LibraryParseResult,
} from '@/common/packages/libraryContract';

const NOW = Date.parse('2026-10-16T12:00:00.000Z');
const DAY = 24 * 60 * 60 * 1000;
const DEVICE_A = '11111111-1111-4111-8111-111111111111';
const DEVICE_B = '22222222-2222-4222-8222-222222222222';
const USER = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';

const errorOf = (result: LibraryParseResult<unknown>): string | null => (result.ok === false ? result.error : null);

const dbRow = (overrides: Record<string, unknown> = {}): Record<string, unknown> => ({
  user_id: USER,
  package_id: 'org.example.notes',
  name: 'Notes',
  state: 'installed',
  installed_version: '1.2.3',
  trust: 'signed-store',
  entitlement: 'free',
  intent_at: '2026-10-16T11:00:00.123456+00:00',
  device_id: DEVICE_A,
  removed_at: null,
  updated_at: '2026-10-16T11:00:00.200000+00:00',
  ...overrides,
});

describe('library contract bounds', () => {
  it('accepts package IDs within the migration pattern and length', () => {
    expect(parsePackageId('org.example.notes')).toEqual({ ok: true, value: 'org.example.notes' });
    expect(parsePackageId('a')).toEqual({ ok: true, value: 'a' });
    expect(parsePackageId('A1_b-c')).toEqual({ ok: true, value: 'A1_b-c' });
    expect(parsePackageId('a'.repeat(LIBRARY_LIMITS.PACKAGE_ID_MAX)).ok).toBe(true);
  });

  it('rejects out-of-range or malformed package IDs', () => {
    for (const bad of ['', '.leading', '-leading', 'has space', 'a'.repeat(161), 'café', 42, null]) {
      expect(errorOf(parsePackageId(bad))).toBe('invalid-package-id');
    }
  });

  it('trims names and rejects empty, oversized, and control-character names', () => {
    expect(parseLibraryName('  Notes  ')).toEqual({ ok: true, value: 'Notes' });
    expect(parseLibraryName('a'.repeat(160)).ok).toBe(true);
    expect(errorOf(parseLibraryName('a'.repeat(161)))).toBe('invalid-name');
    expect(errorOf(parseLibraryName('   '))).toBe('invalid-name');
    expect(errorOf(parseLibraryName('a\tb'))).toBe('invalid-name');
    expect(errorOf(parseLibraryName('a\u007fb'))).toBe('invalid-name');
    expect(errorOf(parseLibraryName('x'.repeat(LIBRARY_LIMITS.NAME_MAX * 4 + 1)))).toBe('invalid-name');
    expect(errorOf(parseLibraryName(7))).toBe('invalid-name');
  });

  it('counts name length in code points, matching PostgreSQL length()', () => {
    expect(parseLibraryName('😀'.repeat(160)).ok).toBe(true);
    expect(errorOf(parseLibraryName('😀'.repeat(161)))).toBe('invalid-name');
  });

  it('accepts strict semver and rejects loose or oversized versions', () => {
    expect(parseInstalledVersion('1.2.3', 'installed')).toEqual({ ok: true, value: '1.2.3' });
    expect(parseInstalledVersion('1.0.0-beta.1+build.5', 'installed').ok).toBe(true);
    for (const bad of ['v1.2.3', '01.2.3', '1.2', '1.2.3.4', '']) {
      expect(errorOf(parseInstalledVersion(bad, 'installed'))).toBe('invalid-version');
    }
    expect(errorOf(parseInstalledVersion(`1.2.3-${'a'.repeat(64)}`, 'installed'))).toBe('invalid-version');
  });

  it('requires a version for an installed intent but not for a removed one', () => {
    expect(errorOf(parseInstalledVersion(null, 'installed'))).toBe('invalid-version');
    expect(parseInstalledVersion(null, 'removed')).toEqual({ ok: true, value: null });
  });

  it('rejects unknown trust and entitlement values', () => {
    expect(errorOf(parseLibraryTrust('trusted-first-party'))).toBe('invalid-trust');
    expect(errorOf(parseLibraryTrust('local-built'))).toBe('invalid-trust');
    expect(parseLibraryTrust('signed-first-party')).toEqual({ ok: true, value: 'signed-first-party' });
    expect(errorOf(parseLibraryEntitlement('Free'))).toBe('invalid-entitlement');
    expect(parseLibraryEntitlement('paid')).toEqual({ ok: true, value: 'paid' });
  });

  it('normalizes device IDs to lowercase and rejects nil unless allowed for stored rows', () => {
    expect(parseDeviceId(DEVICE_A.toUpperCase())).toEqual({ ok: true, value: DEVICE_A });
    expect(errorOf(parseDeviceId('not-a-uuid'))).toBe('invalid-device-id');
    expect(errorOf(parseDeviceId('00000000-0000-0000-0000-000000000000'))).toBe('invalid-device-id');
    expect(parseDeviceId('00000000-0000-0000-0000-000000000000', { allowNil: true }).ok).toBe(true);
  });
});

describe('intent clamp (section 5.3)', () => {
  it('keeps an intent inside the window unchanged', () => {
    const recent = new Date(NOW - DAY).toISOString();
    expect(clampIntentAt(recent, NOW)).toBe(recent);
  });

  it('accepts the exact window edges and replaces values just outside them', () => {
    const exactPast = new Date(NOW - 90 * DAY).toISOString();
    const exactFuture = new Date(NOW + 5 * 60 * 1000).toISOString();
    expect(clampIntentAt(exactPast, NOW)).toBe(exactPast);
    expect(clampIntentAt(exactFuture, NOW)).toBe(exactFuture);
    expect(clampIntentAt(new Date(NOW - 90 * DAY - 1).toISOString(), NOW)).toBe(new Date(NOW).toISOString());
    expect(clampIntentAt(new Date(NOW + 5 * 60 * 1000 + 1).toISOString(), NOW)).toBe(new Date(NOW).toISOString());
  });

  it('uses now for missing, unparseable, or wrong-type values', () => {
    expect(clampIntentAt(undefined, NOW)).toBe(new Date(NOW).toISOString());
    expect(clampIntentAt('yesterday', NOW)).toBe(new Date(NOW).toISOString());
    expect(clampIntentAt(12345, NOW)).toBe(new Date(NOW).toISOString());
    expect(clampIntentAt('2026-13-40T00:00:00Z', NOW)).toBe(new Date(NOW).toISOString());
  });

  it('truncates PostgreSQL microseconds and honours numeric offsets', () => {
    expect(clampIntentAt('2026-10-16T11:00:00.123456+00:00', NOW)).toBe('2026-10-16T11:00:00.123Z');
    expect(clampIntentAt('2026-10-16T18:00:00+07:00', NOW)).toBe('2026-10-16T11:00:00.000Z');
  });
});

describe('last-intent ordering (section 5.2)', () => {
  const at = (ms: number) => new Date(ms).toISOString();

  it('applies when no stored row exists', () => {
    expect(shouldApplyIntent(null, { intentAt: at(NOW), deviceId: DEVICE_A })).toBe(true);
  });

  it('applies a strictly newer intent and rejects an older one', () => {
    const stored = { intentAt: at(NOW), deviceId: DEVICE_A };
    expect(shouldApplyIntent(stored, { intentAt: at(NOW + 1), deviceId: DEVICE_B })).toBe(true);
    expect(shouldApplyIntent(stored, { intentAt: at(NOW - 1), deviceId: DEVICE_B })).toBe(false);
  });

  it('breaks ties with the larger device ID', () => {
    const stored = { intentAt: at(NOW), deviceId: DEVICE_A };
    expect(shouldApplyIntent(stored, { intentAt: at(NOW), deviceId: DEVICE_B })).toBe(true);
    expect(shouldApplyIntent({ intentAt: at(NOW), deviceId: DEVICE_B }, { intentAt: at(NOW), deviceId: DEVICE_A })).toBe(false);
    expect(shouldApplyIntent(stored, { intentAt: at(NOW), deviceId: DEVICE_A })).toBe(false);
  });

  it('keeps a newer tombstone against an older installed intent (tombstone precedence)', () => {
    const tombstone = { intentAt: at(NOW + 2000), deviceId: DEVICE_A };
    expect(shouldApplyIntent(tombstone, { intentAt: at(NOW), deviceId: DEVICE_B })).toBe(false);
    expect(shouldApplyIntent(tombstone, { intentAt: at(NOW + 3000), deviceId: DEVICE_B })).toBe(true);
  });

  it('fails closed on an unparseable stamp', () => {
    expect(shouldApplyIntent({ intentAt: 'bad', deviceId: DEVICE_A }, { intentAt: at(NOW), deviceId: DEVICE_B })).toBe(false);
  });
});

describe('local intent build and RPC args', () => {
  const input = {
    packageId: 'org.example.notes',
    name: ' Notes ',
    state: 'installed',
    installedVersion: '1.2.3',
    trust: 'signed-store',
    entitlement: 'free',
    intentAt: new Date(NOW - DAY).toISOString(),
    deviceId: DEVICE_A.toUpperCase(),
  };

  it('validates, normalizes, and clamps a local intent', () => {
    const built = buildLibraryIntent(input, NOW);
    expect(built).toEqual({
      ok: true,
      value: {
        packageId: 'org.example.notes',
        name: 'Notes',
        state: 'installed',
        installedVersion: '1.2.3',
        trust: 'signed-store',
        entitlement: 'free',
        intentAt: new Date(NOW - DAY).toISOString(),
        deviceId: DEVICE_A,
      },
    });
  });

  it('rejects an installed intent without a version and a nil device', () => {
    expect(errorOf(buildLibraryIntent({ ...input, installedVersion: null }, NOW))).toBe('invalid-version');
    expect(errorOf(buildLibraryIntent({ ...input, deviceId: '00000000-0000-0000-0000-000000000000' }, NOW))).toBe(
      'invalid-device-id',
    );
    expect(errorOf(buildLibraryIntent('not-an-object', NOW))).toBe('invalid-intent');
  });

  it('maps a removed tombstone with no version to RPC arguments', () => {
    const built = buildLibraryIntent({ ...input, state: 'removed', installedVersion: null }, NOW);
    if (!built.ok) throw new Error('expected a valid intent');
    expect(toApplyIntentArgs(built.value)).toEqual({
      p_package_id: 'org.example.notes',
      p_name: 'Notes',
      p_state: 'removed',
      p_installed_version: null,
      p_trust: 'signed-store',
      p_entitlement: 'free',
      p_intent_at: new Date(NOW - DAY).toISOString(),
      p_device_id: DEVICE_A,
    });
  });
});

describe('server row and snapshot parsing', () => {
  it('accepts a legacy row with a null version and a nil device', () => {
    const parsed = parseLibraryRow(dbRow({ installed_version: null, device_id: '00000000-0000-0000-0000-000000000000' }));
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.value.installedVersion).toBeNull();
    expect(parsed.value.intentAt).toBe('2026-10-16T11:00:00.123Z');
    expect(parsed.value.updatedAt).toBe('2026-10-16T11:00:00.200Z');
  });

  it('enforces that a tombstone has removed_at and an installed row does not', () => {
    expect(errorOf(parseLibraryRow(dbRow({ state: 'removed', removed_at: null })))).toBe('invalid-row');
    expect(errorOf(parseLibraryRow(dbRow({ state: 'installed', removed_at: '2026-10-16T11:00:00Z' })))).toBe('invalid-row');
    expect(parseLibraryRow(dbRow({ state: 'removed', removed_at: '2026-10-16T11:00:00Z' })).ok).toBe(true);
  });

  it('rejects rows with bad enums, versions, IDs, or non-object values', () => {
    expect(errorOf(parseLibraryRow(dbRow({ trust: 'local-built' })))).toBe('invalid-row');
    expect(errorOf(parseLibraryRow(dbRow({ entitlement: 'lifetime' })))).toBe('invalid-row');
    expect(errorOf(parseLibraryRow(dbRow({ installed_version: 'v1' })))).toBe('invalid-row');
    expect(errorOf(parseLibraryRow(dbRow({ package_id: '.bad' })))).toBe('invalid-row');
    expect(errorOf(parseLibraryRow(dbRow({ user_id: 'nope' })))).toBe('invalid-row');
    expect(errorOf(parseLibraryRow(['not', 'a', 'row']))).toBe('invalid-row');
  });

  it('accepts an installed snapshot and rejects an invalid row for the whole list', () => {
    const good = parseLibrarySnapshot([dbRow(), dbRow({ package_id: 'org.example.two' })]);
    expect(good.ok).toBe(true);
    expect(errorOf(parseLibrarySnapshot([dbRow(), dbRow({ trust: 'x' })]))).toBe('invalid-snapshot');
    expect(errorOf(parseLibrarySnapshot({ rows: [] }))).toBe('invalid-snapshot');
  });

  it('rejects duplicate package IDs, tombstones in the installed snapshot, and more than the row cap', () => {
    expect(errorOf(parseLibrarySnapshot([dbRow(), dbRow()]))).toBe('invalid-snapshot');
    expect(errorOf(parseLibrarySnapshot([dbRow({ state: 'removed', removed_at: '2026-10-16T11:00:00Z' })]))).toBe(
      'invalid-snapshot',
    );
    const tooMany = Array.from({ length: LIBRARY_LIMITS.INSTALLED_ROWS_MAX + 1 }, (_, index) =>
      dbRow({ package_id: `org.example.app${index}` }),
    );
    expect(errorOf(parseLibrarySnapshot(tooMany))).toBe('library-limit');
    const atCap = tooMany.slice(0, LIBRARY_LIMITS.INSTALLED_ROWS_MAX);
    expect(parseLibrarySnapshot(atCap).ok).toBe(true);
  });
});

describe('onboarding parsing (brand-new detection)', () => {
  it('treats an empty array as no decision yet, which is brand-new', () => {
    expect(parseOnboardingSnapshot([])).toEqual({ ok: true, value: null });
  });

  it('parses a single decision row', () => {
    expect(
      parseOnboardingSnapshot([{ decision: 'skipped', decided_at: '2026-10-16T11:00:00.5+00:00' }]),
    ).toEqual({ ok: true, value: { decision: 'skipped', decidedAt: '2026-10-16T11:00:00.500Z' } });
  });

  it('never treats a failed or malformed read as brand-new', () => {
    expect(errorOf(parseOnboardingSnapshot(null))).toBe('invalid-onboarding');
    expect(errorOf(parseOnboardingSnapshot({ decision: 'installed' }))).toBe('invalid-onboarding');
    expect(errorOf(parseOnboardingSnapshot([{ decision: 'deleted', decided_at: '2026-10-16T11:00:00Z' }]))).toBe(
      'invalid-onboarding',
    );
    expect(errorOf(parseOnboardingSnapshot([{ decision: 'installed', decided_at: 'x' }, {}]))).toBe('invalid-onboarding');
  });
});
