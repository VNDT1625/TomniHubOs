/**
 * @license
 * Copyright 2025 Tomny (github.com/VNDT1625/OmniAgent)
 * SPDX-License-Identifier: Apache-2.0
 */

import type { IConversationMcpStatus, IMcpServer } from '@/common/config/storage';
import { ipcBridge } from '@/common';
import { mcpService } from '@/common/adapter/ipcBridge';
import { Button, Message, Trigger } from '@arco-design/web-react';
import { Close, Code, Paperclip, Plus, Puzzle, Right, Robot, Shield, UploadOne } from '@icon-park/react';
import { useConversationContextSafe } from '@/renderer/hooks/context/ConversationContext';
import { iconColors } from '@/renderer/styles/colors';
import { isElectronDesktop } from '@/renderer/utils/platform';
import { FileService } from '@/renderer/services/FileService';
import type { FileMetadata } from '@/renderer/services/FileService';
import { SkillDocumentModal } from '@/renderer/components/skills/SkillDocumentModal';
import type { AssistantPickerButtonProps } from '@/renderer/components/agent/AssistantPickerButton';
import {
  ATTACH_MENU_TRIGGER,
  packageIdOfMcp,
  type AttachSkillEntry,
  type SkillViewerTarget,
} from '@/renderer/components/media/attachMenu/attachMenuModel';
import { MenuItem } from '@/renderer/components/media/attachMenu/AttachMenuItem';
import { AutoSelectRow } from '@/renderer/components/media/attachMenu/AutoSelectRow';
import { ConnectorsMenuPanel } from '@/renderer/components/media/attachMenu/ConnectorsMenuPanel';
import { PluginsMenuPanel } from '@/renderer/components/media/attachMenu/PluginsMenuPanel';
import {
  useEnableInstalledPlugin,
  useInstalledPackages,
} from '@/renderer/components/media/attachMenu/useInstalledPlugins';
import { emitter } from '@/renderer/utils/emitter';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router-dom';
import useSWR from 'swr';

/**
 * The one "+" menu of every send box (home and chat detail). Groups: characters, plugins and connectors; the Auto row
 * sits at the bottom. Skills and hooks appear only inside their plugin. Connectors are switchable for this chat when
 * `mcpServers` is given (home); otherwise they show the conversation's read-only status (chat detail).
 */
export type FileAttachButtonProps = {
  openFileSelector: () => void;
  onLocalFilesAdded?: (files: FileMetadata[]) => void;
  /** Conversation connection statuses (chat detail). Used when `mcpServers` is not given. */
  loadedMcpStatuses?: IConversationMcpStatus[];
  /** Every MCP server known to the app (home). Makes the standalone connectors switchable per chat. */
  mcpServers?: IMcpServer[];
  selectedMcpServerIds?: string[];
  onToggleMcpServer?: (serverId: string) => void;
  /** Auto mode: when true the manual lists are hidden. The switch row renders only when the toggle is provided. */
  autoSelect?: boolean;
  onToggleAutoSelect?: () => void;
  /** Character picker of the send box. The "Character" row renders only when it is provided. */
  assistantPicker?: AssistantPickerButtonProps;
  /** Replaces the default round "+" button as the menu trigger. */
  trigger?: React.ReactElement;
  onVisibleChange?: (visible: boolean) => void;
};

/** Shared attach-menu model; re-exported so existing imports of this module keep working. */
export {
  ATTACH_MENU_TRIGGER,
  buildAttachMenuModel,
  packageIdOfMcp,
} from '@/renderer/components/media/attachMenu/attachMenuModel';

/** A second column that opens beside the main menu. */
type ChatCategory = 'characters' | 'plugins' | 'connectors';

const TOOLS_SETTINGS_PATH = '/settings/capabilities?tab=tools';
const STORE_PATH = '/store';

const buildLoadedMcpStatuses = (
  statuses?: IConversationMcpStatus[],
  legacyNames?: string[]
): IConversationMcpStatus[] => {
  if (Array.isArray(statuses) && statuses.length > 0) {
    return statuses;
  }

  return (legacyNames ?? []).map((name) => ({
    id: name,
    name,
    status: 'loaded',
  }));
};

const FileAttachButton: React.FC<FileAttachButtonProps> = ({
  openFileSelector,
  onLocalFilesAdded,
  loadedMcpStatuses,
  mcpServers,
  selectedMcpServerIds = [],
  onToggleMcpServer,
  autoSelect = false,
  onToggleAutoSelect,
  assistantPicker,
  trigger,
  onVisibleChange,
}) => {
  const conversationContext = useConversationContextSafe();
  const { t } = useTranslation();
  const navigate = useNavigate();
  const fileInputRef = useRef<HTMLInputElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const [uploading, setUploading] = useState(false);
  const [open, setOpen] = useState(false);
  const [category, setCategory] = useState<ChatCategory | undefined>(undefined);
  const [viewer, setViewer] = useState<SkillViewerTarget | undefined>(undefined);
  const installedPackages = useInstalledPackages();
  const enablePlugin = useEnableInstalledPlugin();
  const isDesktop = isElectronDesktop();

  const { data: skillIndex } = useSWR('attach-menu-skills-index', () => ipcBridge.fs.listAvailableSkills.invoke());
  const { data: fetchedServers } = useSWR(mcpServers ? null : 'attach-menu-mcp-servers', () =>
    mcpService.listServers.invoke()
  );
  const servers: IMcpServer[] = mcpServers ?? fetchedServers ?? [];

  // Home: every server is a row and the selection decides which are on. Chat: the conversation's statuses, read-only.
  const selectable = mcpServers !== undefined && onToggleMcpServer !== undefined;
  const statusRows = useMemo<IConversationMcpStatus[]>(
    () =>
      mcpServers
        ? mcpServers.map((server) => ({ id: server.id, name: server.name, status: 'loaded' }))
        : buildLoadedMcpStatuses(loadedMcpStatuses ?? conversationContext?.loadedMcpStatuses, conversationContext?.loadedMcpServers),
    [mcpServers, loadedMcpStatuses, conversationContext?.loadedMcpStatuses, conversationContext?.loadedMcpServers]
  );
  // Connectors that belong to no plugin; the ones inside a plugin are listed under that plugin.
  const standaloneConnectors = statusRows.filter((item) => packageIdOfMcp(item, servers) === undefined);
  const liveRows = selectable ? statusRows.filter((row) => selectedMcpServerIds.includes(row.id)) : statusRows;

  // Every skill of an installed plugin, loaded or not: the Plugin group lists them inside each plugin.
  const pluginSkills = (skillIndex ?? []).flatMap((skill): AttachSkillEntry[] =>
    skill.packageId ? [{ name: skill.name, description: skill.description || undefined, packageId: skill.packageId }] : []
  );

  // A package with an MCP connection and no skills or hooks is a connector; the rest that carry skills, hooks or an MCP
  // connection are plugins. Packages with none of these (apps, launchers only) are in neither list.
  const { pluginPackages, connectorPackages } = useMemo(() => {
    const plugins: typeof installedPackages = [];
    const connectors: typeof installedPackages = [];
    for (const pkg of installedPackages) {
      const hasMcp = pkg.connections.some((c) => c.kind === 'mcp');
      const hasHook = pkg.connections.some((c) => c.kind === 'hook');
      const hasSkill = pluginSkills.some((s) => s.packageId === pkg.packageId);
      if (hasMcp && !hasHook && !hasSkill) connectors.push(pkg);
      else if (hasMcp || hasHook || hasSkill) plugins.push(pkg);
    }
    return { pluginPackages: plugins, connectorPackages: connectors };
  }, [installedPackages, pluginSkills]);

  const closeMenu = useCallback(() => {
    setOpen(false);
    setCategory(undefined);
    onVisibleChange?.(false);
  }, [onVisibleChange]);

  const handleVisibleChange = useCallback(
    (visible: boolean) => {
      setOpen(visible);
      if (!visible) setCategory(undefined);
      onVisibleChange?.(visible);
    },
    [onVisibleChange]
  );

  // Opening the menu focuses its first item so the arrow keys work straight away.
  useEffect(() => {
    if (!open) return;
    const timer = window.setTimeout(() => {
      menuRef.current?.querySelector<HTMLElement>('[role="menuitem"]')?.focus();
    }, 0);
    return () => window.clearTimeout(timer);
  }, [open]);

  const handleSkillClick = useCallback(
    (name: string) => {
      closeMenu();
      emitter.emit('sendbox.fill', `/${name} `);
    },
    [closeMenu]
  );

  const navigateFromMenu = useCallback(
    (path: string) => {
      closeMenu();
      void navigate(path);
    },
    [closeMenu, navigate]
  );

  const handleLocalFileChange = useCallback(
    async (e: React.ChangeEvent<HTMLInputElement>) => {
      const fileList = e.target.files;
      if (!fileList || fileList.length === 0 || !onLocalFilesAdded) return;
      setUploading(true);
      try {
        const processed = await FileService.processDroppedFiles(fileList, conversationContext?.conversation_id);
        if (processed.length > 0) onLocalFilesAdded(processed);
      } catch {
        Message.error(t('common.fileAttach.failed'));
      } finally {
        setUploading(false);
      }
      e.target.value = '';
    },
    [conversationContext?.conversation_id, onLocalFilesAdded, t]
  );

  /** Moves focus to the next or previous item of the column that has focus. */
  const moveFocus = (delta: 1 | -1): void => {
    const root = menuRef.current;
    if (!root) return;
    const active = document.activeElement;
    const inPanel = active instanceof HTMLElement && active.closest('.attach-menu__panel') !== null;
    const items = [...root.querySelectorAll<HTMLElement>(`${inPanel ? '.attach-menu__panel' : '.attach-menu__main'} [role="menuitem"]`)];
    if (items.length === 0) return;
    const index = items.indexOf(active as HTMLElement);
    const nextIndex = index < 0 ? (delta > 0 ? 0 : items.length - 1) : (index + delta + items.length) % items.length;
    items[nextIndex]?.focus();
  };

  const handleMenuKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    switch (event.key) {
      case 'Escape':
        event.stopPropagation();
        closeMenu();
        break;
      case 'ArrowDown':
        event.preventDefault();
        moveFocus(1);
        break;
      case 'ArrowUp':
        event.preventDefault();
        moveFocus(-1);
        break;
      case 'ArrowRight': {
        const active = document.activeElement;
        if (active instanceof HTMLElement && active.hasAttribute('aria-haspopup')) {
          event.preventDefault();
          active.click();
        }
        break;
      }
      case 'ArrowLeft':
        if (category !== undefined) {
          event.preventDefault();
          setCategory(undefined);
        }
        break;
      default:
        break;
    }
  };

  const plusIcon = <Plus theme='outline' size='14' strokeWidth={2} fill={iconColors.primary} />;
  const chevron = <Right theme='outline' size={12} strokeWidth={3} style={{ color: '#c9cdd4' }} />;

  /** Character list of the send box picker. Picking a row or an action closes the menu. */
  const renderCharactersPanel = (picker: AssistantPickerButtonProps): React.ReactNode => {
    const choose = (action: () => void) => {
      closeMenu();
      action();
    };
    const visible = picker.assistants.filter((assistant) => assistant.enabled !== false);
    return (
      <>
        <div className='attach-menu__panel-scroll' data-testid='attach-characters-list'>
          {visible.length === 0 ? (
            <div className='attach-menu__note'>
              {t('conversation.attachMenu.characterEmpty', { defaultValue: 'No characters yet' })}
            </div>
          ) : (
            visible.map((assistant) => (
              <MenuItem
                key={`character-${assistant.id}`}
                icon={<Robot theme='outline' size={15} strokeWidth={2.5} />}
                label={assistant.name_i18n?.[picker.localeKey] || assistant.name}
                description={assistant.description_i18n?.[picker.localeKey] || assistant.description || undefined}
                active={assistant.id === picker.selectedAssistantId}
                onClick={() => choose(() => picker.onSelectAssistant(assistant.id))}
                testId={`attach-character-${assistant.id}`}
              />
            ))
          )}
        </div>
        <div className='attach-menu__panel-footer'>
          <div className='attach-menu__divider' />
          <MenuItem
            icon={<Close theme='outline' size={15} strokeWidth={2.5} />}
            label={t('conversation.attachMenu.characterNone', { defaultValue: 'No character' })}
            onClick={() => choose(picker.onClearAssistant)}
            testId='attach-character-none'
          />
          <MenuItem
            icon={<Plus theme='outline' size={15} strokeWidth={2.5} />}
            label={t('conversation.attachMenu.characterCreate', { defaultValue: 'Create character' })}
            onClick={() => choose(picker.onCreateAssistant)}
            testId='attach-character-create'
          />
        </div>
      </>
    );
  };

  const renderPanel = (): React.ReactNode => {
    if (category === 'connectors') {
      return (
        <ConnectorsMenuPanel
          packageConnectors={connectorPackages.map((pkg) => ({ packageId: pkg.packageId, name: pkg.name, enabled: pkg.enabled }))}
          onTogglePackage={(packageId, enabled) => void enablePlugin(packageId, enabled)}
          connectors={standaloneConnectors}
          selectedIds={selectable ? selectedMcpServerIds : undefined}
          onToggle={selectable ? onToggleMcpServer : undefined}
          onManage={() => navigateFromMenu(TOOLS_SETTINGS_PATH)}
          onAdd={() => navigateFromMenu(TOOLS_SETTINGS_PATH)}
        />
      );
    }
    if (category === 'plugins') {
      return (
        <PluginsMenuPanel
          packages={pluginPackages}
          skills={pluginSkills}
          statuses={liveRows}
          onToggle={(packageId, enabled) => void enablePlugin(packageId, enabled)}
          onPickSkill={handleSkillClick}
          onViewSkill={(target: SkillViewerTarget) => {
            closeMenu();
            setViewer(target);
          }}
          onManage={() => navigateFromMenu(TOOLS_SETTINGS_PATH)}
          onBrowse={() => navigateFromMenu(STORE_PATH)}
        />
      );
    }
    if (category === 'characters' && assistantPicker) return renderCharactersPanel(assistantPicker);
    return null;
  };

  const menu = (
    <div
      className='attach-menu'
      onClick={(e) => e.stopPropagation()}
      onKeyDown={handleMenuKeyDown}
      ref={menuRef}
      data-testid='attach-menu'
    >
      <div className='attach-menu__main'>
        <div className='px-6px'>
          <MenuItem
            icon={<Paperclip theme='outline' size={15} strokeWidth={2.5} />}
            label={t('conversation.attachMenu.addFilesOrPhotos', { defaultValue: 'Add files or photos' })}
            onClick={() => {
              openFileSelector();
              closeMenu();
            }}
            testId='attach-add-files'
          />
          {!isDesktop && (
            <MenuItem
              icon={<UploadOne theme='outline' size={15} strokeWidth={2.5} />}
              label={t('common.fileAttach.myDevice', { defaultValue: 'Upload from device' })}
              onClick={() => {
                fileInputRef.current?.click();
                closeMenu();
              }}
              testId='attach-my-device'
            />
          )}
          <MenuItem
            icon={<Code theme='outline' size={15} strokeWidth={2.5} />}
            label={t('conversation.attachMenu.slashCommands', { defaultValue: 'Slash commands' })}
            onClick={() => {
              closeMenu();
              emitter.emit('sendbox.fill', '/');
            }}
            testId='attach-slash-commands'
          />
        </div>
        {assistantPicker ? (
          <>
            <div className='attach-menu__divider' />
            <div className='px-6px' onMouseEnter={() => setCategory('characters')}>
              <MenuItem
                icon={<Robot theme='outline' size={15} strokeWidth={2.5} />}
                label={t('conversation.attachMenu.characterLabel', { defaultValue: 'Character' })}
                suffix={chevron}
                active={category === 'characters'}
                ariaHasPopup
                onClick={() => setCategory('characters')}
                testId='attach-category-characters'
              />
            </div>
          </>
        ) : null}
        {!autoSelect && (
          <>
            <div className='attach-menu__divider' />
            <div className='px-6px' onMouseEnter={() => setCategory('plugins')}>
              <MenuItem
                icon={<Puzzle theme='outline' size={15} strokeWidth={2.5} />}
                label={t('conversation.attachMenu.pluginLabel', { defaultValue: 'Plugin' })}
                suffix={chevron}
                active={category === 'plugins'}
                ariaHasPopup
                onClick={() => setCategory('plugins')}
                testId='attach-category-plugins'
              />
            </div>
            <div className='px-6px' onMouseEnter={() => setCategory('connectors')}>
              <MenuItem
                icon={<Shield theme='outline' size={15} strokeWidth={2.5} />}
                label={t('conversation.attachMenu.connectors', { defaultValue: 'Connectors' })}
                suffix={chevron}
                active={category === 'connectors'}
                ariaHasPopup
                onClick={() => setCategory('connectors')}
                testId='attach-category-connectors'
              />
            </div>
          </>
        )}
        {onToggleAutoSelect ? (
          <>
            <div className='attach-menu__divider' />
            <AutoSelectRow autoSelect={autoSelect} onToggleAutoSelect={onToggleAutoSelect} />
          </>
        ) : null}
      </div>
      {category !== undefined ? (
        <div className='attach-menu__panel' data-testid='attach-menu-panel' data-category={category}>
          {renderPanel()}
        </div>
      ) : null}
    </div>
  );

  const defaultTrigger = (
    <Button
      type='secondary'
      shape='circle'
      icon={plusIcon}
      loading={uploading}
      disabled={uploading}
      data-testid='tomnyagentic-attach-folder-btn'
    />
  );

  return (
    <>
      <Trigger popup={() => menu} {...ATTACH_MENU_TRIGGER} popupVisible={open} onVisibleChange={handleVisibleChange}>
        {trigger ?? defaultTrigger}
      </Trigger>
      <input
        ref={fileInputRef}
        type='file'
        multiple
        style={{ display: 'none' }}
        onChange={handleLocalFileChange}
        data-testid='tomnyagentic-file-upload-input'
      />
      {viewer ? (
        <SkillDocumentModal
          name={viewer.name}
          packageId={viewer.packageId}
          packageName={viewer.packageName}
          onClose={() => setViewer(undefined)}
        />
      ) : null}
    </>
  );
};

export default FileAttachButton;
