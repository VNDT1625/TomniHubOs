/**
 * @license
 * Copyright 2025 Tomny (github.com/VNDT1625/OmniAgent)
 * SPDX-License-Identifier: Apache-2.0
 */

import type { IConversationMcpStatus, IConversationMcpStatusKind } from '@/common/config/storage';
import { Shield, Plus } from '@icon-park/react';
import React from 'react';
import { useTranslation } from 'react-i18next';
import { MenuItem } from './AttachMenuItem';

const DOT_CLASS_NAME: Record<IConversationMcpStatusKind, string> = {
  loaded: 'attach-menu__dot attach-menu__dot--on',
  failed: 'attach-menu__dot attach-menu__dot--failed',
  unsupported: 'attach-menu__dot attach-menu__dot--warn',
};

/** An installed package that is only a connector (an MCP connection, no skills or hooks), on or off. */
export type ConnectorPackageRow = { packageId: string; name: string; enabled: boolean };

export type ConnectorsMenuPanelProps = {
  /** Connector packages, listed with an on/off switch that follows the package. */
  packageConnectors?: readonly ConnectorPackageRow[];
  onTogglePackage?: (packageId: string, enabled: boolean) => void;
  /** Connections that belong to no plugin, as the conversation sees them. */
  connectors: readonly (IConversationMcpStatus & {displayName?:string})[];
  /** Selection mode (send box): ids switched on for this chat. Rows then show a check instead of a status dot. */
  selectedIds?: readonly string[];
    onToggle?: (id: string) => void;
  canToggle?: (id:string)=>boolean;
  onManage: () => void;
    onAdd?: () => void;
  internalTools?:boolean;
};

/**
 * The Connectors column of the chat "+" menu: connections that are not part of a plugin. Each row shows its status dot;
 * a connection that is not loaded also shows its status word. Enabling per conversation is not offered here.
 */
export const ConnectorsMenuPanel: React.FC<ConnectorsMenuPanelProps> = ({
  packageConnectors = [],
  onTogglePackage,
  connectors,
  selectedIds,
    onToggle,
  canToggle,
  onManage,
    onAdd,
  internalTools=false,
}) => {
  const { t } = useTranslation();
  return (
    <>
      <div className='attach-menu__panel-scroll' data-testid='attach-connectors-list'>
        {packageConnectors.map((row) => (
          <MenuItem
            key={`connector-package-${row.packageId}`}
            icon={<Shield theme='outline' size={15} strokeWidth={2.5} />}
            label={row.name}
            suffix={<span className={row.enabled ? 'attach-menu__dot attach-menu__dot--on' : 'attach-menu__dot'} aria-hidden='true' />}
            active={row.enabled}
            onClick={() => onTogglePackage?.(row.packageId, !row.enabled)}
            testId={`attach-connector-package-${row.packageId}`}
          />
        ))}
        {connectors.length === 0 && packageConnectors.length === 0 ? (
          <div className='attach-menu__note'>
            {t('conversation.attachMenu.connectorsEmpty', { defaultValue: 'No connectors yet' })}
          </div>
        ) : (
          connectors.map((connector) =>
                        onToggle && (!canToggle || canToggle(connector.id)) ? (
              <MenuItem
                key={`connector-${connector.id}`}
                icon={<Shield theme='outline' size={15} strokeWidth={2.5} />}
                label={connector.displayName??connector.name}
                description={selectedIds?.includes(connector.id)?t('conversation.attachMenu.selectedForChat',{defaultValue:'Selected for chat'}):t('conversation.attachMenu.notSelectedForChat',{defaultValue:'Not selected for chat'})}
                suffix={
                  <span
                    className={
                      selectedIds?.includes(connector.id) ? 'attach-menu__dot attach-menu__dot--on' : 'attach-menu__dot'
                    }
                    aria-hidden='true'
                  />
                }
                active={selectedIds?.includes(connector.id) ?? false}
                onClick={() => onToggle(connector.id)}
                title={connector.reason}
                testId={`attach-connector-${connector.id}`}
              />
            ) : (
              <MenuItem
                key={`connector-${connector.id}`}
                icon={<Shield theme='outline' size={15} strokeWidth={2.5} />}
                label={connector.displayName??connector.name}
                suffix={
                  <>
                    <span className={DOT_CLASS_NAME[connector.status]} aria-hidden='true' />
                    {connector.status === 'loaded' ? null : (
                      <span className='text-12px leading-none text-t-secondary'>
                        {t(`conversation.mcp.status.${connector.status}` as const)}
                      </span>
                    )}
                  </>
                }
                className='cursor-default'
                title={connector.reason}
                testId={`attach-connector-${connector.id}`}
              />
            )
          )
        )}
      </div>
      <div className='attach-menu__panel-footer'>
        <div className='attach-menu__divider' />
        <MenuItem
          icon={<Shield theme='outline' size={15} strokeWidth={2.5} />}
                    label={internalTools?t('conversation.attachMenu.manageMcpTools',{defaultValue:'Manage MCP tools'}):t('conversation.attachMenu.manageConnectors', { defaultValue: 'Manage connectors' })}
          onClick={onManage}
          testId='attach-connectors-manage'
        />
                {onAdd&&<MenuItem
          icon={<Plus theme='outline' size={15} strokeWidth={2.5} />}
          label={t('conversation.attachMenu.addConnector', { defaultValue: 'Add connector' })}
          onClick={onAdd}
                    testId='attach-connectors-add'
        />}
      </div>
    </>
  );
};
