/**
 * @license
 * Copyright 2025 Tomny (github.com/VNDT1625/OmniAgent)
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState } from 'react';
import { Tabs } from '@arco-design/web-react';
import ModelModalContent from '@/renderer/components/settings/SettingsModal/contents/ModelModalContent';
import AgentModalContent from '@/renderer/components/settings/SettingsModal/contents/AgentModalContent';
import { useTranslation } from 'react-i18next';
import SettingsPageWrapper from './components/SettingsPageWrapper';
import DefaultAgentModelSettings from './components/DefaultAgentModelSettings';

/**
 * Models & Agents — model connections and gateway management, plus agent configuration.
 */
const ModeSettings: React.FC = () => {
    const { t } = useTranslation();
  const [activeTab, setActiveTab] = useState<string>('models');

  return (
    <SettingsPageWrapper contentClassName='max-w-1100px'>
      <Tabs
        activeTab={activeTab}
        onChange={setActiveTab}
        type='line'
        className='flex flex-col flex-1 min-h-0 [&>.arco-tabs-content]:pt-0'
      >
                <Tabs.TabPane key='models' title={t('settings.modelsProvidersTab', { defaultValue: 'Models & Providers' })}>
                    <DefaultAgentModelSettings />
          <div data-tomny-guide='settings.model.providers'>
            <ModelModalContent />
          </div>
        </Tabs.TabPane>
        <Tabs.TabPane key='agents' title={t('settings.agentsMeshTab', { defaultValue: 'Agents & Mesh' })}>
          <div data-tomny-guide='settings.model.agents'><AgentModalContent /></div>
        </Tabs.TabPane>
      </Tabs>
    </SettingsPageWrapper>
  );
};

export default ModeSettings;
