import { Button, Card, Input, Switch } from '@arco-design/web-react';
import type { PackageSettingContribution } from '@/common/packages';
import React, { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  defaultPackageSettingValue,
  isPackageSettingValueValid,
  readPackageSettingValues,
  savePackageSettingValue,
  type PackageSettingValue,
  type PackageSettingValues,
} from '../packageSettings';

type PackageSettingSaveStatus = 'pending' | 'done' | 'error';
type PackageSettingSave = (packageId: string, settingId: string, value: PackageSettingValue) => Promise<void>;

type PackageSettingsSectionProps = {
  packageId: string;
  settings: readonly PackageSettingContribution[];
  onSave?: PackageSettingSave;
};

const settingDraft = (value: PackageSettingValue): string => String(value);
const parseDraft = (setting: PackageSettingContribution, draft: string): unknown => {
  if (setting.type === 'number') return draft.trim() === '' ? Number.NaN : Number(draft);
  return draft;
};

const PackageSettingsSection: React.FC<PackageSettingsSectionProps> = ({ packageId, settings, onSave }) => {
  const { t, i18n } = useTranslation();
  const vi = i18n.language.startsWith('vi');
  const [values, setValues] = useState<PackageSettingValues>(() => readPackageSettingValues(packageId, settings));
  const [drafts, setDrafts] = useState<Record<string, string>>(() =>
    Object.fromEntries(settings.filter((setting) => setting.type !== 'boolean').map((setting) => [
      setting.id,
      settingDraft(readPackageSettingValues(packageId, settings)[setting.id] ?? defaultPackageSettingValue(setting)),
    ]))
  );
  const [statuses, setStatuses] = useState<Record<string, PackageSettingSaveStatus | undefined>>({});

  useEffect(() => {
    const next = readPackageSettingValues(packageId, settings);
    setValues(next);
    setDrafts(
      Object.fromEntries(
        settings
          .filter((setting) => setting.type !== 'boolean')
          .map((setting) => [setting.id, settingDraft(next[setting.id] ?? defaultPackageSettingValue(setting))])
      )
    );
    setStatuses({});
  }, [packageId, settings]);

  if (settings.length === 0) return null;

  const save = async (setting: PackageSettingContribution, value: unknown): Promise<void> => {
    if (!isPackageSettingValueValid(setting, value)) {
      setStatuses((current) => ({ ...current, [setting.id]: 'error' }));
      return;
    }
    const previous = values[setting.id] ?? defaultPackageSettingValue(setting);
    setStatuses((current) => ({ ...current, [setting.id]: 'pending' }));
    try {
      if (onSave) {
        await onSave(packageId, setting.id, value);
      } else {
        await Promise.resolve();
        savePackageSettingValue(packageId, settings, setting.id, value);
      }
      setValues((current) => ({ ...current, [setting.id]: value }));
      setDrafts((current) => ({ ...current, [setting.id]: settingDraft(value) }));
      setStatuses((current) => ({ ...current, [setting.id]: 'done' }));
    } catch {
      setDrafts((current) => ({ ...current, [setting.id]: settingDraft(previous) }));
      setStatuses((current) => ({ ...current, [setting.id]: 'error' }));
    }
  };

  const statusText = (status: PackageSettingSaveStatus | undefined): string => {
    if (status === 'pending') return vi ? 'Đang lưu…' : 'Saving…';
    if (status === 'done') return vi ? 'Đã lưu' : 'Saved';
    if (status === 'error') return vi ? 'Không lưu được' : 'Could not save';
    return '';
  };

  return (
    <Card bordered data-testid='store-package-settings'>
      <div className='mb-3'>
        <h3 className='m-0'>{vi ? 'Cài đặt nội bộ' : 'Package settings'}</h3>
        <p className='mt-1 mb-0 text-sm text-t-secondary'>
          {vi ? 'Các tùy chọn do package khai báo; chỉ hiển thị trường hợp lệ.' : 'Options declared by this package; only validated fields are shown.'}
        </p>
      </div>
      <div className='flex flex-col gap-3'>
        {settings.map((setting) => {
          const title = setting.titleKey
            ? t(setting.titleKey, { defaultValue: setting.title })
            : setting.title;
          const status = statuses[setting.id];
          const current = values[setting.id] ?? defaultPackageSettingValue(setting);
          const draft = drafts[setting.id] ?? settingDraft(current);
          const nextValue = setting.type === 'boolean' ? undefined : parseDraft(setting, draft);
          const valid = setting.type === 'boolean' || isPackageSettingValueValid(setting, nextValue);

          return (
            <div
              key={setting.id}
              className='flex flex-wrap items-center justify-between gap-3 border-b border-line pb-3 last:border-b-0 last:pb-0'
              data-testid={`package-setting-${setting.id}`}
            >
              <div className='min-w-0 flex-1'>
                <strong>{title}</strong>
                <div className='text-xs text-t-secondary'>{setting.id}</div>
                <div role='status' data-testid={`package-setting-status-${setting.id}`} className='text-xs text-t-secondary'>
                  {statusText(status)}
                </div>
              </div>
              {setting.type === 'boolean' ? (
                <Switch
                  checked={current === true}
                  disabled={status === 'pending'}
                  onChange={(checked) => void save(setting, checked)}
                  aria-label={title}
                  data-testid={`package-setting-toggle-${setting.id}`}
                />
              ) : (
                <div className='flex items-center gap-2'>
                  <Input
                    type={setting.type === 'number' ? 'number' : 'text'}
                    value={draft}
                    disabled={status === 'pending'}
                    onChange={(next) => {
                      setDrafts((currentDrafts) => ({ ...currentDrafts, [setting.id]: next }));
                      setStatuses((current) => ({ ...current, [setting.id]: undefined }));
                    }}
                    aria-label={title}
                    data-testid={`package-setting-input-${setting.id}`}
                  />
                  <Button
                    size='small'
                    type='primary'
                    disabled={!valid || status === 'pending'}
                    loading={status === 'pending'}
                    onClick={() => void save(setting, nextValue)}
                    data-testid={`package-setting-save-${setting.id}`}
                  >
                    {vi ? 'Lưu' : 'Save'}
                  </Button>
                </div>
              )}
            </div>
          );
        })}
      </div>
    </Card>
  );
};

export default PackageSettingsSection;
