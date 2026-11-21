import { describe, expect, it } from 'vitest';
import {
  LIBRARY_LIMITS,
  LIBRARY_SYNC_CHANNELS,
  isTrustedLibrarySender,
  parseLibraryDeclineRequest,
  parseLibraryLegacyImportRequest,
  parseLibraryRestoreRequest,
  parseLibrarySnapshotRequest,
  type LibrarySenderFacts,
} from '@/common/packages/libraryContract';

const ALL_TRUE: LibrarySenderFacts = {
  windowOpen: true,
  fromWindowContents: true,
  fromMainFrame: true,
  senderAlive: true,
  accountVerified: true,
};

describe('account library IPC channels', () => {
  it('uses the channel names from section 11 (T7) and the legacy import channel', () => {
    expect(LIBRARY_SYNC_CHANNELS).toEqual({
      snapshot: 'library.snapshot',
      decline: 'library.decline',
      restore: 'library.restore',
      importLegacyOutbox: 'library.importLegacyOutbox',
    });
  });
});

describe('snapshot request', () => {
  it.each([undefined, {}])('accepts %j (no arguments)', (value) => {
    expect(parseLibrarySnapshotRequest(value)).toEqual({ ok: true, value: null });
  });

  it.each([null, 'x', [], { packageIds: [] }, { any: 1 }])('rejects %j', (value) => {
    expect(parseLibrarySnapshotRequest(value)).toEqual({ ok: false, error: 'INVALID_REQUEST' });
  });
});

describe('decline request', () => {
  it('accepts distinct valid package ids', () => {
    expect(parseLibraryDeclineRequest({ packageIds: ['org.a', 'org.b-1'] })).toEqual({
      ok: true,
      value: { packageIds: ['org.a', 'org.b-1'] },
    });
  });

  it.each([
    ['empty list', { packageIds: [] }],
    ['duplicate id', { packageIds: ['org.a', 'org.a'] }],
    ['path-like id', { packageIds: ['../evil'] }],
    ['empty id', { packageIds: [''] }],
    ['id over 160 characters', { packageIds: ['a'.repeat(LIBRARY_LIMITS.PACKAGE_ID_MAX + 1)] }],
    ['non-string id', { packageIds: [42] }],
    ['extra key', { packageIds: ['org.a'], token: 'x' }],
    ['not an array', { packageIds: 'org.a' }],
    ['missing key', {}],
    ['over the row cap', { packageIds: Array.from({ length: LIBRARY_LIMITS.INSTALLED_ROWS_MAX + 1 }, (_, i) => `org.p${i}`) }],
    ['not an object', 'org.a'],
  ])('rejects %s', (_name, value) => {
    expect(parseLibraryDeclineRequest(value)).toEqual({ ok: false, error: 'INVALID_REQUEST' });
  });
});

describe('restore request', () => {
  it('accepts one valid package id', () => {
    expect(parseLibraryRestoreRequest({ packageId: 'org.a' })).toEqual({ ok: true, value: { packageId: 'org.a' } });
  });

  it.each([
    ['missing id', {}],
    ['invalid id', { packageId: '../x' }],
    ['extra key (path)', { packageId: 'org.a', path: '/tmp/x' }],
    ['not an object', 'org.a'],
  ])('rejects %s', (_name, value) => {
    expect(parseLibraryRestoreRequest(value)).toEqual({ ok: false, error: 'INVALID_REQUEST' });
  });
});

describe('legacy outbox import request', () => {
  const USER = 'AAAAAAAA-aaaa-4aaa-8aaa-aaaaaaaaaaaa';

  it('accepts a canonical account id (lowercased) with a string or null raw value', () => {
    expect(parseLibraryLegacyImportRequest({ userId: USER, raw: '[]' })).toEqual({
      ok: true,
      value: { userId: USER.toLowerCase(), raw: '[]' },
    });
    expect(parseLibraryLegacyImportRequest({ userId: USER.toLowerCase(), raw: null })).toEqual({
      ok: true,
      value: { userId: USER.toLowerCase(), raw: null },
    });
  });

  it.each([
    ['missing key', { userId: USER }],
    ['extra key', { userId: USER, raw: null, path: '/tmp/x' }],
    ['malformed account id', { userId: 'not-a-uuid', raw: null }],
    ['non-string raw', { userId: USER, raw: 42 }],
    ['raw over the bound', { userId: USER, raw: 'x'.repeat(LIBRARY_LIMITS.LEGACY_RAW_MAX + 1) }],
    ['not an object', 'x'],
  ])('rejects %s', (_name, value) => {
    expect(parseLibraryLegacyImportRequest(value)).toEqual({ ok: false, error: 'INVALID_REQUEST' });
  });
});

describe('sender validation', () => {
  it('trusts a sender only when every fact holds', () => {
    expect(isTrustedLibrarySender(ALL_TRUE)).toBe(true);
  });

  it.each(Object.keys(ALL_TRUE) as Array<keyof LibrarySenderFacts>)('denies when %s is false', (key) => {
    expect(isTrustedLibrarySender({ ...ALL_TRUE, [key]: false })).toBe(false);
  });

  it('denies a sub-frame that is not the main frame even when the window matches', () => {
    expect(isTrustedLibrarySender({ ...ALL_TRUE, fromMainFrame: false })).toBe(false);
  });
});
