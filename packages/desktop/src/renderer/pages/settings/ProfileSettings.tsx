/**
 * @license
 * Copyright 2026 Tomny
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useEffect, useRef, useState } from 'react';
import { Alert, Button, Card, Divider, Modal, Switch } from '@arco-design/web-react';
import { Delete, Download, Logout } from '@icon-park/react';
import { useTranslation } from 'react-i18next';
import { ipcBridge } from '@/common';
import { configService } from '@/common/config/configService';
import type { TChatConversation } from '@/common/config/storage';
import { useAuth } from '@/renderer/hooks/context/AuthContext';
import NotActiveNotice from './components/NotActiveNotice';
import SettingsPageWrapper from './components/SettingsPageWrapper';

/**
 * Profile: account, sign-out, the offline-first and training opt-out preferences, local data export and
 * clearing local history are real. Cloud sync still has no backend, so its button stays off.
 */

export const PROFILE_OFFLINE_FIRST_KEY = 'profile.offlineFirst' as const;
export const PROFILE_TRAINING_OPT_OUT_KEY = 'profile.trainingOptOut' as const;

export type ProfileDataPreferences = { offlineFirst: boolean; trainingOptOut: boolean };

/** Privacy-safe defaults: local-first on, training opt-out on until the user chooses otherwise. */
export const DEFAULT_PROFILE_DATA_PREFERENCES: ProfileDataPreferences = { offlineFirst: true, trainingOptOut: true };

const isBoolean = (value: unknown): value is boolean => typeof value === 'boolean';

export const resolveProfileDataPreferences = (saved: {
  offlineFirst?: unknown;
  trainingOptOut?: unknown;
}): ProfileDataPreferences => ({
  offlineFirst: isBoolean(saved.offlineFirst) ? saved.offlineFirst : DEFAULT_PROFILE_DATA_PREFERENCES.offlineFirst,
  trainingOptOut: isBoolean(saved.trainingOptOut)
    ? saved.trainingOptOut
    : DEFAULT_PROFILE_DATA_PREFERENCES.trainingOptOut,
});

const SECRET_KEY_PATTERN = /secret|token|password|passwd|api[_-]?key|credential/i;

/** Deep-copy a settings snapshot without any secret-bearing keys, at any depth. */
export const redactSecretKeys = (value: unknown): unknown => {
  if (Array.isArray(value)) return value.map(redactSecretKeys);
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [key, entry] of Object.entries(value as Record<string, unknown>)) {
      if (!SECRET_KEY_PATTERN.test(key)) out[key] = redactSecretKeys(entry);
    }
    return out;
  }
  return value;
};

export type ProfileExportConversation = { id: string; name: string; created_at: number; modified_at: number };

export const buildProfileExport = (input: {
  exportedAt: string;
  account: { username?: string; email?: string } | null;
  preferences: ProfileDataPreferences;
  settings?: Record<string, unknown>;
  conversations?: ProfileExportConversation[];
}) => ({
  format: 'tomny-profile-export',
  version: 1,
  exportedAt: input.exportedAt,
  account: input.account,
  preferences: input.preferences,
  settings: redactSecretKeys(input.settings ?? {}),
  conversations: input.conversations ?? [],
});

export const profileExportFilename = (date: Date): string =>
  `tomny-profile-export-${date.toISOString().replace(/[:.]/g, '-')}.json`;

/** Same visibility rule as the history list: team and legacy health-check rows are not user history. */
export const selectClearableConversationIds = (
  items: Array<Pick<TChatConversation, 'id' | 'extra'>>
): string[] =>
  items
    .filter((conversation) => {
      const extra = conversation.extra as
        | { is_health_check?: boolean; team_id?: string; teamId?: string }
        | undefined;
      return extra?.is_health_check !== true && !extra?.team_id && !extra?.teamId;
    })
    .map((conversation) => conversation.id);

export const clearConversationHistory = async (deps: {
  list: () => Promise<Array<Pick<TChatConversation, 'id' | 'extra'>>>;
  remove: (id: string) => Promise<boolean>;
}): Promise<{ cleared: number; failed: number }> => {
  const ids = selectClearableConversationIds(await deps.list());
  let cleared = 0;
  let failed = 0;
  for (const id of ids) {
        try {
      // Sequential on purpose: one bridge removal at a time keeps counts exact and avoids flooding Main.
      // eslint-disable-next-line no-await-in-loop
      if (await deps.remove(id)) cleared += 1;
      else failed += 1;
    } catch {
      failed += 1;
    }
  }
  return { cleared, failed };
};
const ProfileSettings: React.FC = () => {
  const { t } = useTranslation();
  const { user, logout } = useAuth();
  const username = user?.username || t('settings.profileSettings.noAccount');
  const [preferences, setPreferences] = useState<ProfileDataPreferences | undefined>(undefined);
  const [loadFailed, setLoadFailed] = useState(false);
    const [busy, setBusy] = useState(false);
    const [clearConfirmOpen, setClearConfirmOpen] = useState(false);
  const [notice, setNotice] = useState<{ type: 'success' | 'error'; text: string } | null>(null);
  const lock = useRef(false);
  const mounted = useRef(false);

  const readPreferences = async (): Promise<ProfileDataPreferences> => {
    const [offlineFirst, trainingOptOut] = await Promise.all([
      configService.refresh(PROFILE_OFFLINE_FIRST_KEY),
      configService.refresh(PROFILE_TRAINING_OPT_OUT_KEY),
    ]);
    return resolveProfileDataPreferences({ offlineFirst, trainingOptOut });
  };

  const reload = async () => {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    setLoadFailed(false);
    try {
      await configService.whenReady();
      const actual = await readPreferences();
      if (mounted.current) setPreferences(actual);
    } catch {
      if (mounted.current) {
        setPreferences(undefined);
        setLoadFailed(true);
      }
    } finally {
      lock.current = false;
      if (mounted.current) setBusy(false);
    }
  };

  useEffect(() => {
    mounted.current = true;
    void reload();
    return () => {
      mounted.current = false;
    };
  }, []);

  const savePreference = async (patch: Partial<ProfileDataPreferences>) => {
    if (lock.current || preferences === undefined) return;
    const next = { ...preferences, ...patch };
    lock.current = true;
    setBusy(true);
    setLoadFailed(false);
    try {
      if (patch.offlineFirst !== undefined) await configService.set(PROFILE_OFFLINE_FIRST_KEY, patch.offlineFirst);
      if (patch.trainingOptOut !== undefined)
        await configService.set(PROFILE_TRAINING_OPT_OUT_KEY, patch.trainingOptOut);
      const actual = await readPreferences();
      if (actual.offlineFirst !== next.offlineFirst || actual.trainingOptOut !== next.trainingOptOut)
        throw new Error('PROFILE_PREFERENCE_READBACK_MISMATCH');
      if (mounted.current) setPreferences(actual);
    } catch {
      try {
        const actual = await readPreferences();
        if (mounted.current) setPreferences(actual);
      } catch {
        if (mounted.current) setPreferences(undefined);
      }
      if (mounted.current) setLoadFailed(true);
    } finally {
      lock.current = false;
      if (mounted.current) setBusy(false);
    }
  };

  const exportData = async () => {
    if (lock.current || preferences === undefined) return;
    lock.current = true;
    setBusy(true);
    try {
      const result = await ipcBridge.database.getUserConversations.invoke({ limit: 10000 });
      const conversations = (result?.items ?? []).map((conversation) => ({
        id: conversation.id,
        name: conversation.name,
        created_at: conversation.created_at,
        modified_at: conversation.modified_at,
      }));
      const payload = buildProfileExport({
        exportedAt: new Date().toISOString(),
        account: user ? { username: user.username, email: user.email } : null,
        preferences,
        settings: {
          language: configService.get('language'),
          theme: configService.get('theme'),
          colorScheme: configService.get('colorScheme'),
        },
        conversations,
      });
      const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = profileExportFilename(new Date());
      anchor.click();
      URL.revokeObjectURL(url);
            if (mounted.current) setNotice({ type: 'success', text: t('settings.profileSettings.exportedNotice') });
    } catch {
      if (mounted.current)
        setNotice({
          type: 'error',
          text: t('settings.profileSettings.exportFailed', {
            defaultValue: 'Could not export your data. Please retry.',
          }),
        });
    } finally {
      lock.current = false;
      if (mounted.current) setBusy(false);
    }
  };

    const confirmClearHistory = () => setClearConfirmOpen(true);

  const runClearHistory = async () => {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    try {
      const { cleared, failed } = await clearConversationHistory({
        list: async () => (await ipcBridge.database.getUserConversations.invoke({ limit: 10000 }))?.items ?? [],
        remove: (id) => ipcBridge.conversation.remove.invoke({ id }),
      });
      if (failed > 0) throw new Error(`PROFILE_CLEAR_PARTIAL_${cleared}_${failed}`);
            if (mounted.current) setNotice({ type: 'success', text: t('settings.profileSettings.historyClearedNotice') });
    } catch {
      if (mounted.current)
        setNotice({
          type: 'error',
          text: t('settings.profileSettings.clearFailed', {
            defaultValue: 'Could not clear all history. Some conversations may remain.',
          }),
        });
    } finally {
      lock.current = false;
      if (mounted.current) {
        setBusy(false);
        setClearConfirmOpen(false);
      }
    }
  };

  return (
    <SettingsPageWrapper contentClassName='max-w-960px'>
      <div className='settings-stack'>
        <Card bordered={false} className='settings-flat-section settings-profile-hero'>
          <div className='flex flex-wrap items-center justify-between gap-12px'>
            <div className='flex items-center gap-16px min-w-0'>
              <div className='settings-profile-avatar'>{username.charAt(0).toUpperCase()}</div>
              <div className='flex flex-col gap-4px min-w-0'>
                <span className='text-18px font-bold text-t-primary' data-testid='profile-username'>
                  {username}
                </span>
                {user?.email && <span className='text-13px text-t-secondary'>{user.email}</span>}
              </div>
            </div>
            {user && (
              <Button type='outline' status='danger' icon={<Logout />} onClick={logout}>
                {t('settings.profileSettings.logout')}
              </Button>
            )}
          </div>
        </Card>

                <NotActiveNotice detail={t('settings.notActive.profile')} />
                {notice && <Alert type={notice.type} closable content={notice.text} onClose={() => setNotice(null)} />}
        {loadFailed && (
                    <Alert
            type='error'

            content={t('settings.profileSettings.loadFailed', {
              defaultValue: 'Could not verify these preferences. Refresh and try again.',
            })}
            action={
              <Button size='mini' type='text' onClick={() => void reload()}>
                {t('settings.profileSettings.retry', { defaultValue: 'Refresh' })}
              </Button>
            }
          />
        )}

        <Card title={t('settings.profileSettings.identityTitle')} bordered={false} className='settings-flat-section'>
          <div className='flex flex-col gap-12px'>
            <div className='settings-preference-row'>
              <div>
                <strong className='text-14px text-t-primary'>{t('settings.profileSettings.offlineFirstTitle')}</strong>
                                <p className='text-12px text-t-tertiary m-0 mt-2px'>{t('settings.profileSettings.offlineFirstDesc')}</p>
              </div>
                            <Switch
                data-tomny-guide='settings.profile.offlineFirst'
                checked={preferences?.offlineFirst ?? DEFAULT_PROFILE_DATA_PREFERENCES.offlineFirst}
                disabled={busy || preferences === undefined}
                onChange={(offlineFirst) => void savePreference({ offlineFirst })}
              />
            </div>
            <Divider className='!my-0' />
            <div className='settings-preference-row'>
              <div>
                <strong className='text-14px text-t-primary'>{t('settings.profileSettings.cloudSyncTitle')}</strong>
                <p className='text-12px text-t-tertiary m-0 mt-2px'>{t('settings.profileSettings.cloudSyncDesc')}</p>
              </div>
              <Button type='secondary' size='small' disabled>
                {t('settings.profileSettings.configSync')}
              </Button>
            </div>
          </div>
        </Card>

        <Card title={t('settings.profileSettings.privacyDataTitle')} bordered={false} className='settings-flat-section'>
          <div className='flex flex-col gap-14px'>
            <div className='settings-preference-row'>
              <div>
                <strong className='text-14px text-t-primary'>
                  {t('settings.profileSettings.trainingOptOutTitle')}
                </strong>
                                <p className='text-12px text-t-tertiary m-0 mt-2px'>
                  {t('settings.profileSettings.trainingOptOutDesc')}
                </p>
              </div>
                            <Switch
                data-tomny-guide='settings.profile.trainingOptOut'
                checked={preferences?.trainingOptOut ?? DEFAULT_PROFILE_DATA_PREFERENCES.trainingOptOut}
                disabled={busy || preferences === undefined}
                onChange={(trainingOptOut) => void savePreference({ trainingOptOut })}
              />
            </div>
            <Divider className='!my-0' />
            <div className='settings-preference-row'>
              <div>
                <strong className='text-14px text-t-primary'>{t('settings.profileSettings.exportDataTitle')}</strong>
                <p className='text-12px text-t-tertiary m-0 mt-2px'>{t('settings.profileSettings.exportDataDesc')}</p>
              </div>
                            <Button
                type='outline'
                icon={<Download />}
                disabled={busy || preferences === undefined}
                onClick={() => void exportData()}
              >
                {t('settings.profileSettings.exportDataBtn')}
              </Button>
            </div>
            <Divider className='!my-0' />
            <div className='settings-preference-row'>
              <div>
                <strong className='text-14px text-t-primary'>{t('settings.profileSettings.clearHistoryTitle')}</strong>
                <p className='text-12px text-t-tertiary m-0 mt-2px'>{t('settings.profileSettings.clearHistoryDesc')}</p>
              </div>
                            <Button
                type='outline'
                status='danger'
                icon={<Delete />}
                disabled={busy || preferences === undefined}
                onClick={confirmClearHistory}
              >
                {t('settings.profileSettings.clearHistoryBtn')}
              </Button>
            </div>
          </div>
                </Card>
      </div>
      <Modal
        visible={clearConfirmOpen}
        title={t('settings.profileSettings.clearConfirmTitle', { defaultValue: 'Clear local chat history?' })}
        okButtonProps={{ status: 'danger', loading: busy }}
        cancelButtonProps={{ disabled: busy }}
        onOk={() => void runClearHistory()}
        onCancel={() => setClearConfirmOpen(false)}
      >
        {t('settings.profileSettings.clearConfirmDesc', {
          defaultValue: 'All local conversations on this device will be deleted. This cannot be undone.',
        })}
      </Modal>
    </SettingsPageWrapper>
  );
};

export default ProfileSettings;
