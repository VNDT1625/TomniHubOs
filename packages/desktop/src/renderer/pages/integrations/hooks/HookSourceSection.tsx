/**
 * @license
 * Copyright 2026 Tomny
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useId } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router-dom';
import {
  UNKNOWN_PLUGIN_GROUP,
  hookPluginGroupOf,
  type HookSettingsRow,
  type HookSettingsSource,
} from '@/common/integrations/hooks/hookSettings';
import {
  PluginOriginGroup,
  groupByPlugin,
  usePluginNames,
} from '@/renderer/pages/settings/ToolsSettings/CapabilityKindUi';
import HookRow from './HookRow';

type HookSourceSectionProps = {
  source: HookSettingsSource;
  hooks: HookSettingsRow[];
  enabled: boolean;
  busy: boolean;
  onToggleSource: (source: HookSettingsSource, enabled: boolean) => void;
  onReview: (hook: HookSettingsRow) => void;
  onSetEnabled: (hook: HookSettingsRow, enabled: boolean) => void;
  onRemove: (hook: HookSettingsRow) => void;
};

/**
 * The hooks of one source. User and workspace hooks keep their source switch: turning it off stops all of them on the
 * next call. Package hooks follow their plugin: every one sits inside its plugin's group (collapsed by default, no
 * switch or actions of its own). A package hook without a plugin id is kept in a group of its own, never as a loose
 * row. The plugin's detail page is where they are turned on, reviewed or removed.
 */
const HookSourceSection: React.FC<HookSourceSectionProps> = ({
  source,
  hooks,
  enabled,
  busy,
  onToggleSource,
  onReview,
  onSetEnabled,
  onRemove,
}) => {
  const { t } = useTranslation();
  const headingId = useId();
  const navigate = useNavigate();
  const pluginNames = usePluginNames();
  const followsPlugin = source === 'package';

  const renderRows = (rows: HookSettingsRow[]) => (
    <ul className='hooks-list'>
      {rows.map((hook) => (
        <HookRow
          key={hook.id}
          hook={hook}
          busy={busy}
          readOnly={followsPlugin}
          onReview={onReview}
          onSetEnabled={onSetEnabled}
          onRemove={onRemove}
        />
      ))}
    </ul>
  );

  const renderBody = () => {
    if (hooks.length === 0) return <p className='hooks-empty'>{t('settings.hooks.sourceEmpty')}</p>;
    if (!followsPlugin) return renderRows(hooks);
    const groups = groupByPlugin(hooks, (hook) => hookPluginGroupOf(hook));
    return groups.map((group) => {
      const unknown = group.pluginId === UNKNOWN_PLUGIN_GROUP;
      const name = unknown ? t('settings.hooks.unknownPluginGroup') : (pluginNames[group.pluginId] ?? group.pluginId);
      return (
        <PluginOriginGroup
          key={group.pluginId}
          pluginId={group.pluginId}
          testId={`hook-plugin-group-${group.pluginId}`}
          label={t('settings.capabilitiesTab.fromPluginHooks', { name, count: group.items.length })}
          onManage={(pluginId) => navigate(unknown ? '/store' : `/store/package/${encodeURIComponent(pluginId)}`)}
        >
          {renderRows(group.items)}
        </PluginOriginGroup>
      );
    });
  };

  return (
    <section className='hooks-section' aria-labelledby={headingId} data-testid={`hook-source-${source}`}>
      <header className='hooks-section-head'>
        <h3 id={headingId} className='hooks-section-title'>
          {t(`settings.hooks.source.${source}`)}
        </h3>
        {followsPlugin ? null : (
          <label className='hooks-switch'>
            <input
              type='checkbox'
              role='switch'
              checked={enabled}
              disabled={busy}
              onChange={(event) => onToggleSource(source, event.target.checked)}
            />
            <span>{t('settings.hooks.sourceSwitch')}</span>
          </label>
        )}
      </header>
      <p className='hooks-hint'>{t(`settings.hooks.sourceHint.${source}`)}</p>
      <div
        className='settings-list-scroll'
        role='region'
        aria-labelledby={headingId}
        tabIndex={hooks.length ? 0 : undefined}
      >
        {renderBody()}
      </div>
    </section>
  );
};

export default HookSourceSection;
