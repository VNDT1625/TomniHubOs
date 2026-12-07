/**
 * @license
 * Copyright 2026 Tomny
 * SPDX-License-Identifier: Apache-2.0
 */

import { ipcBridge } from '@/common';
import React, { useEffect, useRef, useState } from 'react';
import { Alert, Button, Card, Divider, Switch, TimePicker } from '@arco-design/web-react';
import { useTranslation } from 'react-i18next';
import { notificationHubChannels, type NotificationRules } from '@/common/types/platform/notificationHub';
import NotificationSourcesPanel from '@/renderer/components/layout/Titlebar/NotificationHub/NotificationSourcesPanel';
import NotificationTriagePanel from '@/renderer/components/layout/Titlebar/NotificationHub/NotificationTriagePanel';
import { useNotificationHub } from '@/renderer/services/notificationService';
import SettingsPageWrapper from './components/SettingsPageWrapper';
import PreferenceRow from '@/renderer/components/settings/SettingsModal/contents/SystemModalContent/PreferenceRow';

const Row: React.FC<{ title: string; description: string; children: React.ReactNode }> = ({
  title,
  description,
  children,
}) => (
  <PreferenceRow label={title} description={description}>
    {children}
  </PreferenceRow>
);

/**
 * 3.2 Notification: the OS banner switch, the notification hub's alert rules
 * (sound, window attention, RAM alert, quiet hours), Laya triage and budget, and
 * the sources and accounts (also reachable from the notification drawer).
 */
const NotificationSettings: React.FC = () => {
  const { t } = useTranslation();
  const [desktopBanner, setDesktopBanner] = useState<boolean>();
  const [bannerBusy, setBannerBusy] = useState(false);
  const [rulesBusy, setRulesBusy] = useState(false);
  const [bannerError, setBannerError] = useState(false);
  const [rulesError, setRulesError] = useState(false);
  const [revision, setRevision] = useState(0);
  const bannerLock = useRef(false), rulesLock = useRef(false);
  const mounted = useRef(false);
  const [savedRules, setSavedRules] = useState<NotificationRules>();
  const hub = useNotificationHub();
  const rules = savedRules ?? hub.settings.rules;
  useEffect(() => { setSavedRules(undefined); }, [hub.settings.rules]);

  useEffect(() => {
        mounted.current = true;
    return () => { mounted.current = false; };
  }, []);
  useEffect(() => {
    let cancelled = false;
    setBannerError(false);
    setDesktopBanner(undefined);
    void ipcBridge.systemSettings.getNotificationEnabled
      .invoke()
      .then((enabled) => {
        if (!cancelled) setDesktopBanner(enabled);
      })
      .catch(() => { if (!cancelled) setBannerError(true); });
    return () => { cancelled = true; };
  }, [revision]);

  const saveBanner = async (enabled: boolean) => {
    if (bannerLock.current || desktopBanner === undefined) return;
    bannerLock.current = true;
    setBannerBusy(true); setBannerError(false);
    try {
      await ipcBridge.systemSettings.setNotificationEnabled.invoke({ enabled });
      const actual = await ipcBridge.systemSettings.getNotificationEnabled.invoke();
      if (mounted.current) { setDesktopBanner(actual); setBannerError(actual !== enabled); }
    } catch {
      try {
        const actual = await ipcBridge.systemSettings.getNotificationEnabled.invoke();
        if (mounted.current) setDesktopBanner(actual);
      } catch { if (mounted.current) setDesktopBanner(undefined); }
      if (mounted.current) setBannerError(true);
    } finally {
      bannerLock.current = false;
      if (mounted.current) setBannerBusy(false);
    }
  };
  const saveRules = async (patch: Partial<NotificationRules>): Promise<void> => {
    if (rulesLock.current) return;
    rulesLock.current = true;
    setRulesBusy(true); setRulesError(false);
    try {
      const result = await notificationHubChannels.saveRules.invoke({ ...rules, ...patch });
      if (!result) throw new Error('NOTIFICATION_RULES_REJECTED');
      if (mounted.current) setSavedRules(result);
    } catch {
      if (mounted.current) setRulesError(true);
    } finally {
      rulesLock.current = false;
      if (mounted.current) setRulesBusy(false);
    }
  };
  const setQuiet = (patch: Partial<NotificationRules['quietHours']>): void =>
    void saveRules({ quietHours: { ...rules.quietHours, ...patch } });

  return (
    <SettingsPageWrapper contentClassName='max-w-960px'>
      <div className='settings-stack'>
        {bannerError && <Alert type='error' content={<>{t('settings.notificationSettings.saveBannerFailed', {defaultValue:'Could not confirm notification setting.'})} <Button size='mini' disabled={bannerBusy} onClick={()=>setRevision(v=>v+1)}>{t('common.retry', {defaultValue:'Retry'})}</Button></>} />}
        {rulesError && <Alert type='error' content={t('settings.notificationSettings.saveRulesFailed', {defaultValue:'Could not save notification rules. Try again.'})} />}
        <Card
          title={t('settings.notificationSettings.channelsTitle')}
          bordered={false}
          className='settings-flat-section'
        >
          <div className='flex flex-col gap-2px'>
            <Row
              title={t('settings.notificationSettings.desktopBannerTitle')}
              description={t('settings.notificationSettings.desktopBannerDesc')}
            >
              <Switch
                                data-testid='notification-banner'
                data-tomny-guide='settings.notification.enabled'
                checked={desktopBanner === true}
                disabled={desktopBanner === undefined || bannerBusy}
                onChange={(enabled) => void saveBanner(enabled)}
              />
            </Row>
            <Divider className='!my-0' />
            <Row
              title={t('settings.notificationSettings.soundTitle')}
              description={t('settings.notificationSettings.soundDesc')}
            >
              <Switch
                                data-testid='notification-sound'
                data-tomny-guide='settings.notification.sound'
                disabled={desktopBanner !== true || bannerBusy || rulesBusy}
                checked={rules.sound}
                onChange={(sound) => saveRules({ sound })}
              />
            </Row>
            <Divider className='!my-0' />
            <div className='flex items-center justify-between gap-12px'>
              <p className='text-12px text-t-tertiary m-0'>{t('settings.notificationSettings.sourcesHint')}</p>
              <Button size='small' onClick={() => window.dispatchEvent(new CustomEvent('tomni-open-notifications'))}>
                {t('settings.notificationSettings.openCenter')}
              </Button>
            </div>
          </div>
        </Card>

        <Card title={t('settings.notificationSettings.alertTitle')} bordered={false} className='settings-flat-section'>
          <div className='flex flex-col gap-2px'>
            <Row
              title={t('settings.notificationSettings.permissionDialogTitle')}
              description={t('settings.notificationSettings.permissionDialogDesc')}
            >
              <Switch
                data-testid='notification-attention'
                disabled={rulesBusy}
                checked={rules.bringToFrontOnInput}
                onChange={(bringToFrontOnInput) => saveRules({ bringToFrontOnInput })}
              />
            </Row>
            <Divider className='!my-0' />
            <Row
              title={t('settings.notificationSettings.ramAlertTitle')}
              description={t('settings.notificationSettings.ramAlertDesc')}
            >
              <Switch
                data-testid='notification-ram'
                disabled={rulesBusy}
                checked={rules.ramAlert}
                onChange={(ramAlert) => saveRules({ ramAlert })}
              />
            </Row>
          </div>
        </Card>

        <Card
          title={t('settings.notificationSettings.quietHoursTitle')}
          bordered={false}
          className='settings-flat-section'
        >
          <div className='flex flex-col gap-2px'>
            <Row
              title={t('settings.notificationSettings.focusModeTitle')}
              description={t('settings.notificationSettings.focusModeDesc')}
            >
              <Switch
                                data-testid='notification-quiet'
                data-tomny-guide='settings.notification.quietHours'
                disabled={rulesBusy}
                checked={rules.quietHours.enabled}
                onChange={(enabled) => setQuiet({ enabled })}
              />
            </Row>
            <div className='settings-quiet-hours flex items-center gap-8px flex-wrap'>
              <span className='text-12px text-t-secondary'>{t('settings.notificationSettings.quietFrom')}</span>
              <TimePicker
                format='HH:mm'
                allowClear={false}
                disabled={!rules.quietHours.enabled || rulesBusy}
                value={rules.quietHours.start}
                onChange={(start) => start && setQuiet({ start })}
              />
              <span className='text-12px text-t-secondary'>{t('settings.notificationSettings.quietTo')}</span>
              <TimePicker
                format='HH:mm'
                allowClear={false}
                disabled={!rules.quietHours.enabled || rulesBusy}
                value={rules.quietHours.end}
                onChange={(end) => end && setQuiet({ end })}
              />
            </div>
          </div>
        </Card>

        <Card
          title={t('common.notificationHub.triage.cardTitle')}
          bordered={false}
          className='settings-flat-section tnh-scope'
        >
          <NotificationTriagePanel snapshot={hub} />
        </Card>

        <Card
          title={t('common.notificationHub.sources.cardTitle')}
          bordered={false}
          className='settings-flat-section tnh-scope'
        >
          <NotificationSourcesPanel snapshot={hub} showCatalog />
        </Card>
      </div>
    </SettingsPageWrapper>
  );
};

export default NotificationSettings;
