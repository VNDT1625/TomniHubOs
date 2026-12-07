/**
 * @license
 * Copyright 2025 Tomny (github.com/VNDT1625/OmniAgent)
 * SPDX-License-Identifier: Apache-2.0
 */

import { Alert, Button, Tabs } from '@arco-design/web-react';
import React, { useEffect, useState } from 'react';
import { Navigate, useSearchParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import AssistantSettings from './AssistantSettings';
import SkillsHubSettings from './SkillsHubSettings';
import HooksPage from '@/renderer/pages/integrations/hooks/HooksPage';
import PluginsSettingsTab from './ToolsSettings/PluginsSettingsTab';
import ConnectorsSettingsTab from './ToolsSettings/ConnectorsSettingsTab';
import SettingsPageWrapper from './components/SettingsPageWrapper';
import { packageClient } from '@/renderer/pages/hub/packageClient';
import { isPackageListingInstalled } from '@/renderer/pages/hub/installedPackageApps';
const ExtensionsTab = React.lazy(() =>
  import('@/renderer/pages/integrations/extensions/ExtensionsTab').then((module) => ({ default: module.ExtensionsTab }))
);

/** Customize tabs, in display order. */
export type CapabilitiesTab = 'assistants' | 'skills' | 'hooks' | 'plugins' | 'connectors' | 'extensions';

const CAPABILITIES_TABS: readonly CapabilitiesTab[] = [
  'assistants',
  'skills',
  'hooks',
  'plugins',
  'connectors',
  'extensions',
];

/**
 * Legacy MCP server configuration stays in Plugins' advanced section. App pairing is
 * separate: the Connectors tab never asks the user to create an MCP server.
 */
const LEGACY_TAB_REMAP: Readonly<Record<string, CapabilitiesTab>> = {
  tools: 'plugins',
  'mcp-gateway': 'plugins',
  connections: 'connectors',
};

/** Resolves a ?tab= value to a current tab, or undefined when it names nothing known. */
export const resolveCapabilitiesTab = (value: string | null): CapabilitiesTab | undefined => {
  if (value === null) return undefined;
  if ((CAPABILITIES_TABS as readonly string[]).includes(value)) return value as CapabilitiesTab;
  return LEGACY_TAB_REMAP[value];
};

const ExtensionsSettings: React.FC = () => {
  const { t } = useTranslation();
  const [ids, setIds] = useState<string[] | undefined>();
  const [failed, setFailed] = useState(false);
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    let active = true;
    setFailed(false);
    void packageClient
      .list({ installedOnly: true })
      .then((items) => {
        if (active) setIds(items.filter(isPackageListingInstalled).map((item) => item.manifest.id));
      })
      .catch(() => {
        if (active) setFailed(true);
      });
    const refresh = () => setRevision((value) => value + 1);
    window.addEventListener('tomni-packages-changed', refresh);
    return () => {
      active = false;
      window.removeEventListener('tomni-packages-changed', refresh);
    };
  }, [revision]);
  if (failed)
    return (
      <Alert
        type='error'
        content={
          <div>
            {t('guid.hubHome.connections.unavailable')}{' '}
            <Button size='mini' onClick={() => setRevision((value) => value + 1)}>
              {t('common.retry', { defaultValue: 'Retry' })}
            </Button>
          </div>
        }
      />
    );
  if (!ids) return <div role='status'>{t('common.loading', { defaultValue: 'Loading...' })}</div>;
  return (
    <React.Suspense fallback={<div>{t('common.loading', { defaultValue: 'Loading...' })}</div>}>
      <ExtensionsTab packageIds={ids} />
    </React.Suspense>
  );
};

const CapabilitiesSettings: React.FC = () => {
  const { t } = useTranslation();
  const [searchParams, setSearchParams] = useSearchParams();
  const rawTab = searchParams.get('tab');

  const [activeTab, setActiveTab] = useState<CapabilitiesTab>(() => resolveCapabilitiesTab(rawTab) ?? 'assistants');

  useEffect(() => {
    const tab = resolveCapabilitiesTab(searchParams.get('tab'));
    if (tab !== undefined && tab !== activeTab) {
      setActiveTab(tab);
    }
  }, [searchParams, activeTab]);

  const handleTabChange = (key: string) => {
    const tab = resolveCapabilitiesTab(key);
    if (tab === undefined) return;
    setActiveTab(tab);
    const next = new URLSearchParams(searchParams);
    next.set('tab', tab);
    setSearchParams(next, { replace: true });
  };

  if (rawTab === 'mcp-gateway') return <Navigate to='/settings/webui?tab=mcp' replace />;

  return (
    <SettingsPageWrapper contentClassName='max-w-1200px'>
      <Tabs
        activeTab={activeTab}
        onChange={handleTabChange}
        type='line'
        className='settings-capability-tabs flex flex-col flex-1 min-h-0 [&>.arco-tabs-content]:pt-0'
      >
        <Tabs.TabPane key='assistants' title={t('settings.capabilitiesTab.assistants', { defaultValue: 'Assistants' })}>
                    <div data-tomny-guide='settings.capabilities.assistants'>
            <AssistantSettings withWrapper={false} />
          </div>
        </Tabs.TabPane>
        <Tabs.TabPane key='skills' title={t('settings.capabilitiesTab.skills', { defaultValue: 'Skills' })}>
          <div data-tomny-guide='settings.capabilities.skills'><SkillsHubSettings withWrapper={false} /></div>
        </Tabs.TabPane>
        <Tabs.TabPane key='hooks' title={t('settings.capabilitiesTab.hooks', { defaultValue: 'Hooks' })}>
          <div data-tomny-guide='settings.capabilities.hooks'><HooksPage /></div>
        </Tabs.TabPane>
        <Tabs.TabPane key='plugins' title={t('settings.capabilitiesTab.plugins', { defaultValue: 'Plugins' })}>
          <div data-tomny-guide='settings.capabilities.plugins'><PluginsSettingsTab openExternal={rawTab === 'mcp-gateway'} /></div>
        </Tabs.TabPane>
        <Tabs.TabPane key='connectors' title={t('settings.capabilitiesTab.connectors', { defaultValue: 'Connectors' })}>
          <div data-tomny-guide='settings.capabilities.connectors'><ConnectorsSettingsTab /></div>
        </Tabs.TabPane>
        <Tabs.TabPane key='extensions' title={t('settings.capabilitiesTab.extensions', { defaultValue: 'Extensions' })}>
          {activeTab === 'extensions' && (
            <div className='settings-extensions-surface' data-tomny-guide='settings.capabilities.extensions'>
              <ExtensionsSettings />
            </div>
          )}
        </Tabs.TabPane>
      </Tabs>
    </SettingsPageWrapper>
  );
};

export default CapabilitiesSettings;
