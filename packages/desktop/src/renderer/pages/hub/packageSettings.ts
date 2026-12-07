import type { PackageSettingContribution } from '@/common/packages';

export type PackageSettingValue = boolean | number | string;
export type PackageSettingValues = Record<string, PackageSettingValue>;
export type PackageSettingsStorage = Pick<Storage, 'getItem' | 'setItem'>;

export const packageSettingsStorageKey = (packageId: string): string =>
  `tomni.package-settings.v1:${packageId}`;

export const isPackageSettingValueValid = (
  setting: PackageSettingContribution,
  value: unknown
): value is PackageSettingValue => {
  switch (setting.type) {
    case 'boolean':
      return typeof value === 'boolean';
    case 'number':
      return typeof value === 'number' && Number.isFinite(value);
    case 'string':
      return typeof value === 'string' && value.length <= 10_000;
    default:
      return false;
  }
};

export const defaultPackageSettingValue = (setting: PackageSettingContribution): PackageSettingValue => {
  if (isPackageSettingValueValid(setting, setting.default)) return setting.default;
  switch (setting.type) {
    case 'boolean':
      return false;
    case 'number':
      return 0;
    case 'string':
      return '';
  }
};

/** Project persisted data through the current signed declaration; unknown fields never reach the UI. */
export const normalizePackageSettingValues = (
  settings: readonly PackageSettingContribution[],
  raw: unknown
): PackageSettingValues => {
  const source =
    raw && typeof raw === 'object' && !Array.isArray(raw) ? (raw as Record<string, unknown>) : undefined;
  const values = Object.create(null) as PackageSettingValues;
  for (const setting of settings) {
    const candidate =
      source && Object.prototype.hasOwnProperty.call(source, setting.id) ? source[setting.id] : undefined;
    values[setting.id] = isPackageSettingValueValid(setting, candidate)
      ? candidate
      : defaultPackageSettingValue(setting);
  }
  return values;
};

const resolveStorage = (storage?: PackageSettingsStorage): PackageSettingsStorage | undefined => {
  if (storage) return storage;
  try {
    return typeof window === 'undefined' ? undefined : window.localStorage;
  } catch {
    return undefined;
  }
};

export const readPackageSettingValues = (
  packageId: string,
  settings: readonly PackageSettingContribution[],
  storage?: PackageSettingsStorage
): PackageSettingValues => {
  const defaults = normalizePackageSettingValues(settings, undefined);
  const target = resolveStorage(storage);
  if (!target) return defaults;
  try {
    const serialized = target.getItem(packageSettingsStorageKey(packageId));
    if (!serialized) return defaults;
    return normalizePackageSettingValues(settings, JSON.parse(serialized) as unknown);
  } catch {
    return defaults;
  }
};

export const savePackageSettingValue = (
  packageId: string,
  settings: readonly PackageSettingContribution[],
  settingId: string,
  value: unknown,
  storage?: PackageSettingsStorage
): PackageSettingValues => {
  const setting = settings.find((candidate) => candidate.id === settingId);
  if (!setting) throw new Error('PACKAGE_SETTING_UNKNOWN');
  if (!isPackageSettingValueValid(setting, value)) throw new Error('PACKAGE_SETTING_INVALID_VALUE');
  const target = resolveStorage(storage);
  if (!target) throw new Error('PACKAGE_SETTINGS_STORAGE_UNAVAILABLE');

  const next = readPackageSettingValues(packageId, settings, target);
  next[settingId] = value;
  target.setItem(packageSettingsStorageKey(packageId), JSON.stringify(next));
  return next;
};
