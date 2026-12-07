/**
 * @license
 * Copyright 2025 Tomny (github.com/VNDT1625/OmniAgent)
 * SPDX-License-Identifier: Apache-2.0
 */

import React from 'react';
import { useTranslation } from 'react-i18next';
import { Switch, Tabs } from '@arco-design/web-react';
import FontSizeControl from '@/renderer/components/settings/FontSizeControl';
import { ThemeSwitcher } from '@/renderer/components/settings/ThemeSwitcher';
import CssThemeSettings from '@renderer/pages/settings/DisplaySettings/CssThemeSettings';
import WallpaperControl from '@renderer/pages/settings/DisplaySettings/WallpaperControl';
import MarkdownTextColorSettings from '@renderer/pages/settings/DisplaySettings/MarkdownTextColorSettings';
import UconDisplayPanel from '@renderer/pages/settings/DisplaySettings/UconDisplayPanel';
import TomnyScrollArea from '@/renderer/components/base/TomnyScrollArea';

import { configService } from '@/common/config/configService';
import { useSettingsViewMode } from '../settingsViewContext';
import PreferenceRow from './SystemModalContent/PreferenceRow';

/**
 * 偏好设置行组件 / Preference row component
 * 用于显示标签和对应的控件，统一的水平布局 / Used for displaying labels and corresponding controls in a unified horizontal layout
 */

/**
 * 显示设置内容组件 / Display settings content component
 *
 * 提供显示相关的配置选项，包括主题、缩放比例和自定义CSS
 * Provides display-related configuration options including theme, zoom scale and custom CSS
 *
 * @features
 * - 主题切换：亮色/暗色/跟随系统 / Theme: light/dark/system
 * - 缩放比例控制 / Zoom scale control
 * - 壁纸选择 / Wallpaper selection
 * - 自定义CSS编辑器 / Custom CSS editor
 */
const DisplayModalContent: React.FC = () => {
  const { t } = useTranslation();
  const viewMode = useSettingsViewMode();
  const isPageMode = viewMode === 'page';
  const [activeTab, setActiveTab] = React.useState('general');

  // Developer console overlay toggle (Settings → Display → General).
  const [devConsole, setDevConsole] = React.useState<boolean>(
    () => configService.get('developer.consoleOverlay') ?? false
  );

  React.useEffect(() => {
    const unsubscribe = configService.subscribe('developer.consoleOverlay', (value) => setDevConsole(Boolean(value)));
    return unsubscribe;
  }, []);

  const handleDevConsoleChange = React.useCallback((checked: boolean) => {
    setDevConsole(checked);
    configService.set('developer.consoleOverlay', checked).catch(() => setDevConsole(!checked));
  }, []);

  // 显示设置项配置 / Display items configuration
  const displayItems = [
    { key: 'theme', label: t('settings.theme'), component: <div data-tomny-guide='settings.display.theme'><ThemeSwitcher /></div> },
    { key: 'fontSize', label: t('settings.fontSize'), component: <div data-tomny-guide='settings.display.fontSize'><FontSizeControl /></div> },
    {
      key: 'wallpaper',
      label: t('settings.wallpaper.label'),
      description: t('settings.wallpaper.description'),
            component: <div data-tomny-guide='settings.display.wallpaper'><WallpaperControl /></div>,
    },
  ];

  return (
    <div className='flex flex-col h-full w-full'>
      {/* 内容区域 / Content Area */}
      <TomnyScrollArea className='flex-1 min-h-0 pb-16px' disableOverflow={isPageMode}>
        <Tabs
          className='settings-display-tabs'
          type='line'
          activeTab={activeTab}
          onChange={setActiveTab}
          lazyload
          destroyOnHide={false}
        >
          <Tabs.TabPane key='general' title={t('settings.displayTabs.general', { defaultValue: 'General' })}>
            <div hidden={activeTab !== 'general'} className='settings-panel settings-display-general'>
              <div className='w-full flex flex-col divide-y divide-border-2'>
                {displayItems.map((item) => (
                  <PreferenceRow key={item.key} label={item.label} description={item.description}>
                    {item.component}
                  </PreferenceRow>
                ))}
              </div>
              <section
                className='settings-display-developer'
                aria-label={t('settings.displayTabs.developer', { defaultValue: 'Developer' })}
              >
                <h2 className='settings-panel__heading'>
                  {t('settings.displayTabs.developer', { defaultValue: 'Developer' })}
                </h2>
                <PreferenceRow
                  label={t('settings.devConsole.toggleLabel')}
                  description={t('settings.devConsole.toggleDescription')}
                >
                  <Switch checked={devConsole} onChange={handleDevConsoleChange} />
                </PreferenceRow>
              </section>
            </div>
          </Tabs.TabPane>
          <Tabs.TabPane key='themes' title={t('settings.displayTabs.themes', { defaultValue: 'Themes' })}>
            <div hidden={activeTab !== 'themes'} className='settings-panel'>
                            <div data-tomny-guide='settings.display.customCss'><CssThemeSettings /></div>
            </div>
          </Tabs.TabPane>
          <Tabs.TabPane key='chat' title={t('settings.displayTabs.chat', { defaultValue: 'Chat' })}>
            <div hidden={activeTab !== 'chat'} className='settings-panel space-y-10px'>
              <h2 className='settings-panel__heading'>{t('settings.markdownColors.label')}</h2>
              <div className='text-12px text-t-tertiary leading-18px'>{t('settings.markdownColors.description')}</div>
                             <div data-tomny-guide='settings.display.markdownTextColors'><MarkdownTextColorSettings /></div>
            </div>
          </Tabs.TabPane>
          <Tabs.TabPane key='avatars' title={t('settings.displayTabs.avatars', { defaultValue: 'Avatars' })}>
            <div hidden={activeTab !== 'avatars'} className='settings-panel'>
                             <div data-tomny-guide='settings.display.uconDisplay'><UconDisplayPanel /></div>
            </div>
          </Tabs.TabPane>
        </Tabs>
      </TomnyScrollArea>
    </div>
  );
};

export default DisplayModalContent;
