import { describe, expect, it } from 'vitest';
import type { PackageSettingContribution } from '@/common/packages';
import {
  defaultPackageSettingValue,
  normalizePackageSettingValues,
  packageSettingsStorageKey,
  readPackageSettingValues,
  savePackageSettingValue,
  type PackageSettingsStorage,
} from '@/renderer/pages/hub/packageSettings';

const settings: PackageSettingContribution[] = [
  { id: 'enabled', title: 'Enabled', type: 'boolean', default: true },
  { id: 'retry-count', title: 'Retry count', type: 'number', default: 3 },
  { id: 'label', title: 'Label', type: 'string', default: 'Primary' },
  { id: 'empty-note', title: 'Empty note', type: 'string' },
];

const createStorage = (initial: Record<string, string> = {}): PackageSettingsStorage => {
  const values = new Map(Object.entries(initial));
  return {
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => { values.set(key, value); },
  };
};

const plain = (value: Record<string, unknown>): Record<string, unknown> => Object.fromEntries(Object.entries(value));

describe('package settings values', () => {
  it('uses declared defaults including false, zero and empty string without truthiness fallbacks', () => {
    const declared = [
      { id: 'enabled', title: 'Enabled', type: 'boolean', default: false },
      { id: 'retry-count', title: 'Retry count', type: 'number', default: 0 },
      { id: 'label', title: 'Label', type: 'string', default: '' },
    ] as PackageSettingContribution[];

    expect(declared.map(defaultPackageSettingValue)).toEqual([false, 0, '']);
    expect(plain(normalizePackageSettingValues(declared, {}))).toEqual({
      enabled: false,
      'retry-count': 0,
      label: '',
    });
  });

  it('loads only declared fields and falls back to defaults for malformed stored values', () => {
    const storage = createStorage({
      [packageSettingsStorageKey('com.tomni.example')]: JSON.stringify({
        enabled: false,
        'retry-count': 'not-a-number',
        label: 'Saved',
        unknownSetting: 'must-not-render',
      }),
    });

    const values = readPackageSettingValues('com.tomni.example', settings, storage);
    expect(plain(values)).toEqual({
      enabled: false,
      'retry-count': 3,
      label: 'Saved',
      'empty-note': '',
    });
    expect(Object.keys(values)).not.toContain('unknownSetting');
  });

  it('uses safe defaults when persisted JSON is corrupt or not an object', () => {
    const corrupt = createStorage({ [packageSettingsStorageKey('com.tomni.example')]: '{broken' });
    const array = createStorage({ [packageSettingsStorageKey('com.tomni.example')]: '[]' });
    expect(plain(readPackageSettingValues('com.tomni.example', settings, corrupt))).toEqual({
      enabled: true,
      'retry-count': 3,
      label: 'Primary',
      'empty-note': '',
    });
    expect(plain(readPackageSettingValues('com.tomni.example', settings, array))).toEqual({
      enabled: true,
      'retry-count': 3,
      label: 'Primary',
      'empty-note': '',
    });
  });

  it('saves only schema-declared values and removes unknown persisted fields', () => {
    const storage = createStorage({
      [packageSettingsStorageKey('com.tomni.example')]: JSON.stringify({
        enabled: true,
        unknownSetting: 'unsafe',
      }),
    });

    const next = savePackageSettingValue('com.tomni.example', settings, 'retry-count', 5, storage);
    expect(plain(next)).toEqual({
      enabled: true,
      'retry-count': 5,
      label: 'Primary',
      'empty-note': '',
    });
    expect(JSON.parse(storage.getItem(packageSettingsStorageKey('com.tomni.example')) ?? '{}')).toEqual(plain(next));
  });

  it('rejects unknown setting ids, mismatched value types, non-finite numbers and oversized strings', () => {
    const storage = createStorage();
    expect(() => savePackageSettingValue('com.tomni.example', settings, 'unknown', true, storage)).toThrow(
      'PACKAGE_SETTING_UNKNOWN'
    );
    expect(() => savePackageSettingValue('com.tomni.example', settings, 'enabled', 'true', storage)).toThrow(
      'PACKAGE_SETTING_INVALID_VALUE'
    );
    expect(() => savePackageSettingValue('com.tomni.example', settings, 'retry-count', Number.NaN, storage)).toThrow(
      'PACKAGE_SETTING_INVALID_VALUE'
    );
    expect(() => savePackageSettingValue('com.tomni.example', settings, 'label', 'x'.repeat(10_001), storage)).toThrow(
      'PACKAGE_SETTING_INVALID_VALUE'
    );
  });
});
