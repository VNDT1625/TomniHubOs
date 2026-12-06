/**
 * @license
 * Copyright 2025 Tomny (github.com/VNDT1625/OmniAgent)
 * SPDX-License-Identifier: Apache-2.0
 */

import type { IConversationMcpStatus } from '@/common/config/storage';
import type { PackageConnectionView } from '@/common/types/platform/packageConnections';
import { Button } from '@arco-design/web-react';
import { Lightning, Link, Puzzle, Shield } from '@icon-park/react';
import React from 'react';
import { useTranslation } from 'react-i18next';
import { MenuItem } from './AttachMenuItem';
import { PluginGroup } from './PluginGroup';
import type { AttachSkillEntry, SkillViewerTarget } from './attachMenuModel';
import type { InstalledPackageView } from './useInstalledPlugins';

/** Prefix of a connection key that is an MCP connection. */
const MCP_KEY_PREFIX = 'mcp:';

/** The server id a plugin connection gets while it is on: `pkgconn:<package>:<connection>`. */
const serverIdOf = (packageId: string, connection: PackageConnectionView): string =>
  `pkgconn:${packageId}:${connection.key.slice(MCP_KEY_PREFIX.length)}`;

export type PluginsMenuPanelProps = {
  packages: readonly InstalledPackageView[];
  /** Skills of the installed plugins; each entry carries the id of the plugin that owns it. */
  skills: readonly AttachSkillEntry[];
  /** Live connection statuses; a plugin connection shows as loaded when its server id is in this list. */
  statuses: readonly IConversationMcpStatus[];
  /** Plugin whose switch is being saved. Its switch ignores clicks until the save finishes. */
  pendingPackageId?: string;
  onToggle: (packageId: string, enabled: boolean) => void;
  onPickSkill: (name: string) => void;
  onViewSkill: (target: SkillViewerTarget) => void;
  onManage: () => void;
  onBrowse: () => void;
};

const dotClassName = (loaded: boolean): string =>
  loaded ? 'attach-menu__dot attach-menu__dot--on' : 'attach-menu__dot';

/**
 * The Plugins column of the chat "+" menu. Each installed plugin is one collapsed group whose switch turns everything inside
 * it on or off. Inside the group, skills are listed (click to insert, or view), and hooks and connectors are read-only: they
 * follow the plugin.
 */
export const PluginsMenuPanel: React.FC<PluginsMenuPanelProps> = ({
  packages,
  skills,
  statuses,
  pendingPackageId,
  onToggle,
  onPickSkill,
  onViewSkill,
  onManage,
  onBrowse,
}) => {
  const { t } = useTranslation();
  const loadedServerIds = new Set(statuses.filter((item) => item.status === 'loaded').map((item) => item.id));

  const renderPlugin = (pkg: InstalledPackageView) => {
    const pluginSkills = skills.filter((skill) => skill.packageId === pkg.packageId && (pkg.pluginPath ? skill.pluginPath === pkg.pluginPath : !skill.pluginPath));
    const scopeId = pkg.scopeId ?? pkg.packageId;
    const hooks = pkg.connections.filter((connection) => connection.kind === 'hook');
    const connectors = pkg.connections.filter(
      (connection) => connection.kind === 'mcp' && connection.key.startsWith(MCP_KEY_PREFIX)
    );
    const itemCount = pluginSkills.length + hooks.length + connectors.length;
    return (
      <PluginGroup
        key={scopeId}
        groupKey={`plugins:${scopeId}`}
        testId={`attach-plugin-${scopeId}`}
        name={pkg.name}
        countLabel={String(itemCount)}
        check={{
          state: pkg.enabled ? 'checked' : 'unchecked',
          label: t('conversation.attachMenu.pluginSwitch', { defaultValue: 'Turn plugin on or off' }),
          testId: `attach-plugin-switch-${scopeId}`,
          onToggle: () => {
            if (pendingPackageId !== pkg.packageId) onToggle(scopeId, !pkg.enabled);
          },
        }}
      >
        {itemCount === 0 ? (
          <div className='attach-menu__note'>
            {t('conversation.attachMenu.pluginNoItems', {
              defaultValue: 'This plugin has no skills, hooks or connectors',
            })}
          </div>
        ) : null}
        {pluginSkills.length > 0 ? (
          <div className='attach-menu__section-label'>{t('settings.capabilitiesTab.skills')}</div>
        ) : null}
        {pluginSkills.map((skill) => (
          <div key={`skill-${pkg.packageId}-${skill.name}`} className='attach-menu__skill-row' data-testid={`attach-plugin-skill-${skill.name}`}>
            <MenuItem
              icon={<Lightning theme='outline' size={15} strokeWidth={2.5} />}
              label={skill.displayName ?? skill.name}
              description={skill.description}
                            onClick={skill.pluginPath ? undefined : () => onPickSkill(skill.name)}
              title={skill.pluginPath ? `${skill.pluginPath} / ${skill.displayName ?? skill.name}` : skill.displayName ?? skill.name}
              className='attach-menu__skill-main'
            />
            <Button
              type='text'
              size='mini'
              className='attach-menu__view'
              data-testid={`attach-plugin-skill-view-${skill.name}`}
              onClick={(event) => {
                event.stopPropagation();
                onViewSkill({ name: skill.name, packageId: pkg.packageId, packageName: pkg.name });
              }}
            >
              {t('conversation.attachMenu.viewSkill', { defaultValue: 'View' })}
            </Button>
          </div>
        ))}
        {hooks.length > 0 ? (
          <div className='attach-menu__section-label'>
            {t('conversation.attachMenu.hookLabel', { defaultValue: 'Hook' })}
          </div>
        ) : null}
        {hooks.map((hook) => (
          <MenuItem
            key={`hook-${pkg.packageId}-${hook.key}`}
            icon={<Link theme='outline' size={15} strokeWidth={2.5} />}
            label={hook.title}
            description={hook.description || undefined}
            className='cursor-default'
            testId={`attach-plugin-hook-${hook.key}`}
          />
        ))}
        {connectors.length > 0 ? (
          <div className='attach-menu__section-label'>{t('conversation.attachMenu.connectors')}</div>
        ) : null}
        {connectors.map((connection) => {
          const serverId = serverIdOf(pkg.packageId, connection);
          return (
            <MenuItem
              key={`connector-${pkg.packageId}-${connection.key}`}
              icon={<Shield theme='outline' size={15} strokeWidth={2.5} />}
              label={connection.title}
              suffix={<span className={dotClassName(loadedServerIds.has(serverId))} aria-hidden='true' />}
              className='cursor-default'
              testId={`attach-plugin-connector-${connection.key}`}
            />
          );
        })}
      </PluginGroup>
    );
  };

  return (
    <>
      <div className='attach-menu__panel-scroll' data-testid='attach-plugins-list'>
        {packages.length === 0 ? (
          <div className='attach-menu__note'>
            {t('conversation.attachMenu.pluginsEmpty', { defaultValue: 'No plugins installed' })}
          </div>
        ) : (
          packages.map((pkg) => renderPlugin(pkg))
        )}
      </div>
      <div className='attach-menu__panel-footer'>
        <div className='attach-menu__divider' />
        <MenuItem
          icon={<Puzzle theme='outline' size={15} strokeWidth={2.5} />}
          label={t('conversation.attachMenu.managePlugins', { defaultValue: 'Manage plugins' })}
          onClick={onManage}
          testId='attach-plugins-manage'
        />
        <MenuItem
          icon={<Puzzle theme='outline' size={15} strokeWidth={2.5} />}
          label={t('conversation.attachMenu.browsePlugins', { defaultValue: 'Browse plugins' })}
          onClick={onBrowse}
          testId='attach-plugins-browse'
        />
      </div>
    </>
  );
};
