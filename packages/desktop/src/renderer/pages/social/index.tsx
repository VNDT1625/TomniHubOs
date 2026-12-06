/**
 * @license
 * Copyright 2026 Tomny
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState, useEffect, useCallback, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { SocialHubHeader, type SocialTabId } from './SocialHubHeader';
import { socialWebSections, type SocialAccount, type SocialWebSection } from '@/common/types/social';
import { social as socialApi } from '@/common/adapter/ipcBridge';
import styles from './SocialHub.module.css';

// Lazy load tab components
const UnifiedFeedView = React.lazy(() => import('./feed/UnifiedFeedView'));
const ReelsPlayerView = React.lazy(() => import('./reels/ReelsPlayerView'));
const UnifiedMessengerView = React.lazy(() => import('./messages/UnifiedMessengerView'));
const SocialSettingsView = React.lazy(() => import('./settings/SocialSettingsView'));
const SocialWebView = React.lazy(() => import('./web/SocialWebView'));

export const SocialHubPage: React.FC = () => {
  const { t } = useTranslation();
  const accountRequestId = useRef(0);
  const [accountsLoading, setAccountsLoading] = useState(true);
  const [accountsError, setAccountsError] = useState(false);
  const [activeTab, setActiveTab] = useState<SocialTabId>('feed');
  const [accounts, setAccounts] = useState<SocialAccount[]>([]);
  const [selectedAccountId, setSelectedAccountId] = useState<string | null>(null);
  const [refreshTick, setRefreshTick] = useState(0);

  const loadAccounts = useCallback(async () => {
    const version = ++accountRequestId.current;
    setAccountsLoading(true);
    setAccountsError(false);
    try {
      if (typeof socialApi?.listAccounts?.invoke !== 'function') throw new Error('SOCIAL_ACCOUNT_SERVICE_UNAVAILABLE');
      const list = await socialApi.listAccounts.invoke();
      if (version !== accountRequestId.current) return;
      if (!Array.isArray(list)) throw new Error('SOCIAL_ACCOUNT_RESPONSE_INVALID');
      setAccounts(list);
      setActiveTab((current) =>
        current === 'feed' && list.length > 0 && !list.some((item) => item.status === 'connected' && item.permissions.canSyncFeed)
          ? 'web'
          : current
      );
      setSelectedAccountId((current) => (current && !list.some((item) => item.id === current) ? null : current));
    } catch {
      if (version === accountRequestId.current) setAccountsError(true);
    } finally {
      if (version === accountRequestId.current) setAccountsLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadAccounts();
    return () => {
      accountRequestId.current += 1;
    };
  }, [loadAccounts]);

    const handleRefresh = useCallback(() => {
    setRefreshTick((value) => value + 1);
  }, []);
  const scoped = selectedAccountId ? accounts.filter((account) => account.id === selectedAccountId) : accounts;
  const section: SocialWebSection | undefined = activeTab === 'feed' || activeTab === 'reels' || activeTab === 'messages' ? activeTab : undefined;
  const permission = section === 'feed' ? 'canSyncFeed' : section === 'reels' ? 'canSyncReels' : 'canReadMessages';
  const needsWeb = Boolean(section && scoped.length && !scoped.some((account) => account.status === 'connected' && account.permissions[permission]));
  const webAccount = needsWeb && section ? scoped.find((account) => socialWebSections(account.platform).includes(section)) : undefined;
  const showWebFallback = needsWeb && Boolean(webAccount);
  const unsupportedSection = needsWeb && !webAccount;

  return (
    <div className={styles.container}>
      <SocialHubHeader
        activeTab={activeTab}
        onTabChange={setActiveTab}
        onRefresh={handleRefresh}
        accounts={accounts}
        selectedAccountId={selectedAccountId}
        onSelectAccount={setSelectedAccountId}
      />

      <main className={styles.contentArea}>
        {accountsError && (
          <div role='alert'>
            {t('guid.hubHome.socialWeb.accountsError')}
            <button type='button' onClick={() => void loadAccounts()}>
              {t('guid.hubHome.socialWeb.accountsRetry')}
            </button>
          </div>
        )}
        {accountsLoading && accounts.length === 0 && (
          <div role='status'>{t('guid.hubHome.socialWeb.accountsLoading')}</div>
        )}
        {!accountsLoading && (!accountsError || accounts.length > 0) && (
          <React.Suspense
            fallback={<div style={{ padding: '24px', textAlign: 'center', opacity: 0.5 }}>Đang tải...</div>}
          >
                        {unsupportedSection && <div role='status' className={styles.contentArea}>
              <p>{t('guid.hubHome.socialWeb.sectionUnavailable')}</p>
              <button type='button' onClick={() => setActiveTab('web')}>{t('guid.hubHome.socialWeb.browserNav')}</button>
              <button type='button' onClick={() => setActiveTab('settings')}>{t('guid.hubHome.shell.nav.settings')}</button>
            </div>}
            {showWebFallback && webAccount && section && <SocialWebView key={webAccount.id + ':' + section} accounts={accounts} selectedAccountId={webAccount.id} initialSection={section} refreshKey={refreshTick} onOpenSettings={() => setActiveTab('settings')} />}
            {activeTab === 'feed' && !needsWeb && (
              <UnifiedFeedView
                selectedAccountId={selectedAccountId}
                refreshKey={refreshTick}
                accounts={accounts}
                                onOpenSettings={() => setActiveTab('settings')}
                onOpenWeb={(accountId) => { setSelectedAccountId(accountId); setActiveTab('web'); }}
              />
            )}
            {activeTab === 'reels' && !needsWeb && (
              <ReelsPlayerView selectedAccountId={selectedAccountId} refreshKey={refreshTick} />
            )}
            {activeTab === 'messages' && !needsWeb && (
              <UnifiedMessengerView selectedAccountId={selectedAccountId} refreshKey={refreshTick} />
            )}
            {activeTab === 'web' && (
              <SocialWebView
                accounts={accounts}
                selectedAccountId={selectedAccountId}
                refreshKey={refreshTick}
                onOpenSettings={() => setActiveTab('settings')}
              />
            )}
            {activeTab === 'settings' && (
              <SocialSettingsView accounts={accounts} onAccountsChanged={loadAccounts} onSelectTab={setActiveTab} />
            )}
          </React.Suspense>
        )}
      </main>
    </div>
  );
};

export default SocialHubPage;
