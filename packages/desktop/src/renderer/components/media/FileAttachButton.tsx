/**
 * @license
 * Copyright 2025 Tomny (github.com/VNDT1625/OmniAgent)
 * SPDX-License-Identifier: Apache-2.0
 */

import type { IConversationMcpStatus, IMcpServer } from '@/common/config/storage';
import { ipcBridge } from '@/common';
import { mcpService } from '@/common/adapter/ipcBridge';
import { Button, Checkbox, Message, Trigger, Modal } from '@arco-design/web-react';
import { Close, Code, Left, Lightning, Link, Paperclip, Plus, Puzzle, Right, Robot, Shield, UploadOne } from '@icon-park/react';
import { useConversationContextSafe } from '@/renderer/hooks/context/ConversationContext';
import { iconColors } from '@/renderer/styles/colors';
import { isElectronDesktop } from '@/renderer/utils/platform';
import { FileService } from '@/renderer/services/FileService';
import type { FileMetadata } from '@/renderer/services/FileService';
import { SkillDocumentModal } from '@/renderer/components/skills/SkillDocumentModal';
import type { AssistantPickerButtonProps } from '@/renderer/components/agent/AssistantPickerButton';
import {
    ATTACH_MENU_TRIGGER,
  groupEntriesByPackage,
  groupCheckState,
  packageIdOfMcp,
  type AttachSkillEntry,
  type SkillViewerTarget,
} from '@/renderer/components/media/attachMenu/attachMenuModel';
import { MenuItem } from '@/renderer/components/media/attachMenu/AttachMenuItem';
import { PluginGroup } from './attachMenu/PluginGroup';
import { HookMenuList, useActiveHookRows } from './attachMenu/HookColumn';
import { ATTACH_MENU_MAX_WIDTH, computeAttachMenuPlacement, readAttachMenuArea, type AttachMenuPlacement } from './attachMenu/attachMenuPlacement';
import { AutoSelectRow } from '@/renderer/components/media/attachMenu/AutoSelectRow';
import { ConnectorsMenuPanel } from '@/renderer/components/media/attachMenu/ConnectorsMenuPanel';
import { PluginsMenuPanel } from '@/renderer/components/media/attachMenu/PluginsMenuPanel';
import {
  useEnableInstalledPlugin,
  useInstalledPackages,
} from '@/renderer/components/media/attachMenu/useInstalledPlugins';
import { emitter } from '@/renderer/utils/emitter';
import { CONNECTOR_CATALOG, connectorRegistryName } from '@/common/integrations/connectorCatalog';
import { setVerifiedConnectorForConversation } from '@/renderer/hooks/mcp/catalog';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router-dom';
import useSWR from 'swr';

/**
    * The shared send-box menu: attachments, slash commands, capabilities and characters. Skills are grouped by owning package;
 * hooks remain inside their plugin. Connectors are switchable for this chat when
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
  allSkills?: Array<{ name: string; description: string; isAuto: boolean }>;
  enabledSkills?: string[];
  disabledBuiltinSkills?: string[];
    onToggleSkill?: (name: string, isAuto: boolean) => void;
  appliedPluginScopes?: string[];
  onTogglePluginScope?: (scope: string, enabled: boolean) => void;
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
type ChatCategory = 'attachments' | 'characters' | 'capabilities' | 'skills' | 'plugins' | 'hooks' | 'connectors' | 'mcp';
const isCapabilityDetail = (category: ChatCategory | undefined): boolean =>
  category === 'skills' || category === 'plugins' || category === 'hooks' || category === 'mcp';

const TOOLS_SETTINGS_PATH = '/settings/capabilities?tab=tools';
const STORE_PATH = '/store';
const CONNECTORS_SETTINGS_PATH='/settings/capabilities?tab=connectors';
const presetLabels=new Map(CONNECTOR_CATALOG.map(p=>[connectorRegistryName(p),p.name]));
const isInternalMcp=(name:string,builtin?:boolean)=>builtin===true||/^(tomny-|tomni-|chrome-devtools$)/i.test(name);
const RemoteConnectorCatalog = React.lazy(() => import('@/renderer/pages/settings/ToolsSettings/RemoteConnectorCatalog').then(module=>({default:module.RemoteConnectorCatalog})));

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
  allSkills,
  enabledSkills = [],
  disabledBuiltinSkills = [],
    onToggleSkill,
  appliedPluginScopes,
  onTogglePluginScope,
  onToggleMcpServer,
  autoSelect = false,
  onToggleAutoSelect,
  assistantPicker,
  trigger,
  onVisibleChange,
}) => {
    const conversationContext = useConversationContextSafe();
  const conversationId = conversationContext?.conversation_id;
  const { data: chatPluginScopes, mutate: refreshChatPluginScopes } = useSWR(conversationId ? `attach-plugin-scopes:${conversationId}` : null, async () => (await ipcBridge.conversation.get.invoke({ id: conversationId! }))?.extra?.applied_plugin_scopes ?? []);
    const {data:chatConnectorIds,mutate:refreshChatConnectorIds}=useSWR(conversationId?`attach-connector-ids:${conversationId}`:null,async()=>{
    const extra=(await ipcBridge.conversation.get.invoke({id:conversationId!}))?.extra;
    return [...new Set([...(extra?.selected_session_mcp_servers??[]),...(extra?.session_mcp_servers??[])].map(server=>server.id))];
  });
  const connectorSavePending=useRef(false);
  const scopeSelection = appliedPluginScopes ?? chatPluginScopes ?? [];
  const scopeSavePending = useRef(false);
  const { t } = useTranslation();
  const navigate = useNavigate();
  const fileInputRef = useRef<HTMLInputElement>(null);
    const menuRef = useRef<HTMLDivElement>(null);
  const anchorRef = useRef<HTMLElement | null>(null);
  const [placement, setPlacement] = useState<AttachMenuPlacement>({ position: 'tr', maxWidth: ATTACH_MENU_MAX_WIDTH, layout: 'columns' });
  const [uploading, setUploading] = useState(false);
    const [open, setOpen] = useState(false);
    const [connectorDialog,setConnectorDialog]=useState(false);
  const [connectorAttachError,setConnectorAttachError]=useState(false);
  const [category, setCategory] = useState<ChatCategory | undefined>(undefined);
  const [viewer, setViewer] = useState<SkillViewerTarget | undefined>(undefined);
    const installedPackages = useInstalledPackages();
  const activeHooks = useActiveHookRows();
  const enablePlugin = useEnableInstalledPlugin();
  const isDesktop = isElectronDesktop();

    const { data: skillIndex, mutate: refreshSkills } = useSWR('attach-menu-skills-index', () => ipcBridge.fs.listAvailableSkills.invoke());
  useEffect(() => {
    const refresh = () => { void refreshSkills(); };
    window.addEventListener('tomni-packages-changed', refresh);
    return () => window.removeEventListener('tomni-packages-changed', refresh);
  }, [refreshSkills]);
    const { data: fetchedServers, mutate:refreshMcpServers } = useSWR(mcpServers ? null : 'attach-menu-mcp-servers', () =>
    mcpService.listServers.invoke()
  );
    const servers: IMcpServer[] = mcpServers ?? fetchedServers ?? [];
  useEffect(()=>{const refresh=()=>{void refreshMcpServers();};window.addEventListener('tomni-connectors-changed',refresh);return()=>window.removeEventListener('tomni-connectors-changed',refresh);},[refreshMcpServers]);

  // Home: every server is a row and the selection decides which are on. Chat: the conversation's statuses, read-only.
    const selectable = mcpServers !== undefined && onToggleMcpServer !== undefined;
    const attachConnected=async(server:IMcpServer,enabled=true)=>{
    setConnectorAttachError(false);
        if(connectorSavePending.current|| (enabled&&(!server.enabled||server.last_test_status!=='connected')))return;
    connectorSavePending.current=true;
    try{
      if(selectable){
        if(selectedMcpServerIds.includes(server.id)!==enabled)onToggleMcpServer?.(server.id);
      }else if(conversationId){
        if(!(await setVerifiedConnectorForConversation(conversationId,server.id,enabled)))throw new Error('CONNECTOR_ATTACH_FAILED');
        await refreshChatConnectorIds();
      }
      setConnectorDialog(false);
      void refreshMcpServers();
        }catch{setConnectorAttachError(true);}
    finally{connectorSavePending.current=false;}
  };
  const statusRows = useMemo<IConversationMcpStatus[]>(
    () =>
      mcpServers
        ? mcpServers.map((server) => ({ id: server.id, name: server.name, status: 'loaded' }))
        : buildLoadedMcpStatuses(loadedMcpStatuses ?? conversationContext?.loadedMcpStatuses, conversationContext?.loadedMcpServers),
    [mcpServers, loadedMcpStatuses, conversationContext?.loadedMcpStatuses, conversationContext?.loadedMcpServers]
  );
  // Connectors that belong to no plugin; the ones inside a plugin are listed under that plugin.
    const standalone = statusRows.filter(item=>packageIdOfMcp(item,servers)===undefined);
  const internalMcp=standalone.filter(item=>isInternalMcp(item.name,servers.find(server=>server.id===item.id)?.builtin));
  const verifiedPreset=(server:IMcpServer|undefined)=>server?.enabled===true&&server.last_test_status==='connected';
  const standaloneConnectors=standalone.filter(item=>{
    if(isInternalMcp(item.name,servers.find(server=>server.id===item.id)?.builtin))return false;
    return !item.name.startsWith('connector-')||verifiedPreset(servers.find(server=>server.id===item.id&&server.name===item.name));
  });
    // A verified account connection may not yet be attached to the open conversation.
  const connectorCandidates=[...standaloneConnectors];
  if(conversationId&&!selectable){
    for(const server of servers){
      if(server.name.startsWith('connector-')&&verifiedPreset(server)&&!connectorCandidates.some(row=>row.id===server.id)){
        connectorCandidates.push({id:server.id,name:server.name,status:'loaded'});
      }
    }
  }
  const connectorRows=connectorCandidates.map(item=>({...item,displayName:presetLabels.get(item.name)??item.name}));
  const attachedConnectorIds=selectable?selectedMcpServerIds:chatConnectorIds??statusRows.filter(row=>row.status==='loaded').map(row=>row.id);
  const liveRows = selectable ? statusRows.filter((row) => selectedMcpServerIds.includes(row.id)) : statusRows;

  // Every skill of an installed plugin, loaded or not: the Plugin group lists them inside each plugin.
  const pluginSkills = (skillIndex ?? []).flatMap((skill): AttachSkillEntry[] =>
    skill.packageId ? [{ name: skill.name, displayName: skill.displayName, description: skill.description || undefined, packageId: skill.packageId, collectionId: skill.collectionId, pluginPath: skill.pluginPath }] : []
  );

  // A package with an MCP connection and no skills or hooks is a connector; the rest that carry skills, hooks or an MCP
  // connection are plugins. Packages with none of these (apps, launchers only) are in neither list.
  const { pluginPackages, connectorPackages } = useMemo(() => {
    const plugins: typeof installedPackages = [];
    const connectors: typeof installedPackages = [];
        for (const pkg of installedPackages) {
      const roots = new Set(pkg.connections.filter(c => c.pluginOwned && c.plugin).map(c => c.plugin!));
      for (const root of roots) {
        const connections = pkg.connections.filter(c => c.pluginOwned && c.plugin === root);
        const scopeId = `${pkg.packageId}:${root}`;
        plugins.push({ ...pkg, scopeId, pluginPath: root, name: root === 'source' ? pkg.name : `${pkg.name} / ${root.split('/').at(-1)}`, enabled: scopeSelection.includes(scopeId), connections });
      }
      if (roots.size) {
        const connections = pkg.connections.filter(c => !c.pluginOwned);
        if (connections.some(c => c.kind === 'mcp')) connectors.push({ ...pkg, connections, enabled: connections.some(c => c.enabled) });
        continue;
      }
      const hasMcp = pkg.connections.some((c) => c.kind === 'mcp');
      const hasHook = pkg.connections.some((c) => c.kind === 'hook');
            const hasSkill = pkg.connections.some((c) => c.kind === 'skill') || pluginSkills.some((s) => s.packageId === pkg.packageId);
      const hasOther = pkg.connections.some((c) => ['command', 'agent', 'rules'].includes(c.kind));
      if (hasMcp && !hasHook && !hasSkill && !hasOther) connectors.push(pkg);
      else if (hasOther || (hasMcp && (hasSkill || hasHook)) || pkg.connections.some((c) => c.kind === 'skill' && c.plugin) || activeHooks.some((hook) => hook.pluginId === pkg.packageId && hook.pluginOwned)) plugins.push(pkg);
    }
    return { pluginPackages: plugins, connectorPackages: connectors };
  }, [installedPackages, pluginSkills, activeHooks, scopeSelection]);

  const closeMenu = useCallback(() => {
    setOpen(false);
    setCategory(undefined);
    onVisibleChange?.(false);
  }, [onVisibleChange]);

  const handleVisibleChange = useCallback(
    (visible: boolean) => {
      setOpen(visible);
            if (visible) {
        const rect = anchorRef.current?.getBoundingClientRect();
        if (rect && rect.width > 0) setPlacement(computeAttachMenuPlacement(rect, readAttachMenuArea()));
        void refreshSkills();
      } else setCategory(undefined);
      onVisibleChange?.(visible);
    },
        [onVisibleChange, refreshSkills]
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
                    setCategory(isCapabilityDetail(category) ? 'capabilities' : undefined);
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

    const renderSkillsPanel = (): React.ReactNode => {
    const known = new Map((skillIndex ?? []).map((skill) => [skill.name, skill] as const));
        const entriesByName = new Map<string, AttachSkillEntry>();
    for (const skill of [...(allSkills ?? []), ...(skillIndex ?? [])]) {
      const metadata = known.get(skill.name);
      entriesByName.set(skill.name, { name: skill.name, displayName: metadata?.displayName, description: skill.description, packageId: metadata?.packageId, collectionId: metadata?.collectionId, pluginPath: metadata?.pluginPath });
    }
    const entries = [...entriesByName.values()].filter((skill) => !skill.pluginPath);
    const unavailableCollections = installedPackages.map((pkg) => ({
      ...pkg,
      missing: pkg.connections.filter((connection) => connection.kind === 'skill' && !connection.pluginOwned && !connection.enabled),
    })).filter((pkg) => pkg.missing.length > 0);
    const names = new Map(installedPackages.map((pkg) => [pkg.packageId, pkg.name] as const));
    const collectionNames = new Map(names);
    for (const skill of entries) if (skill.collectionId && skill.pluginPath) collectionNames.set(skill.collectionId, `${names.get(skill.packageId ?? '') ?? skill.packageId} / ${skill.pluginPath}`);
    const grouped = groupEntriesByPackage(entries.map((skill) => ({ ...skill, packageId: skill.collectionId ?? skill.packageId, ownerId: skill.packageId })), collectionNames);
    const isAuto = (name: string) => allSkills?.find((skill) => skill.name === name)?.isAuto ?? false;
    const checked = (name: string) => isAuto(name) ? !disabledBuiltinSkills.includes(name) : enabledSkills.includes(name);
    const pick = (name: string) => onToggleSkill ? onToggleSkill(name, isAuto(name)) : handleSkillClick(name);
    const renderSkill = (skill: AttachSkillEntry & { ownerId?: string }) => (
      <div key={`${skill.packageId ?? 'local'}:${skill.name}`} className='attach-menu__skill-row' data-testid={`attach-skill-${skill.name}`}>
        {onToggleSkill ? <Checkbox checked={checked(skill.name)} onChange={() => pick(skill.name)} aria-label={skill.name} /> : null}
        <MenuItem icon={<Lightning theme='outline' size={15} />} label={skill.displayName ?? skill.name} description={skill.description} onClick={() => pick(skill.name)} className='attach-menu__skill-main' />
        <Button type='text' size='mini' className='attach-menu__view' onClick={() => { closeMenu(); setViewer({ name: skill.name, packageId: skill.ownerId ?? skill.packageId, packageName: names.get(skill.ownerId ?? skill.packageId ?? '') }); }}>
          {t('conversation.attachMenu.viewSkill', { defaultValue: 'View' })}
        </Button>
      </div>
    );
    return <div className='attach-menu__panel-scroll' data-testid='attach-skills-list'>
      {entries.length === 0 && unavailableCollections.length === 0 ? <div className='attach-menu__note'>{t('settings.skillsHub.noSkills')}</div> : null}
      {grouped.standalone.map(renderSkill)}
      {grouped.groups.map((group) => <PluginGroup key={group.packageId} groupKey={`skills:${group.packageId}`} testId={`attach-skill-collection-${group.packageId}`} name={group.name} countLabel={t('conversation.attachMenu.skillCount', { count: group.items.length, defaultValue: '{{count}} skill' })}
        check={onToggleSkill ? { state: groupCheckState(group.items.map((skill) => checked(skill.name))), label: t('conversation.attachMenu.selectAllInPackage', { defaultValue: 'Select all in package' }), testId: `attach-skill-collection-check-${group.packageId}`, onToggle: () => { const target = !group.items.every((skill) => checked(skill.name)); for (const skill of group.items) if (checked(skill.name) !== target) pick(skill.name); } } : undefined}>
                {group.items.map(renderSkill)}
      </PluginGroup>)}
      {unavailableCollections.map((pkg) => <PluginGroup key={`off:${pkg.packageId}`} groupKey={`off-skills:${pkg.packageId}`} testId={`attach-unavailable-skills-${pkg.packageId}`} name={pkg.name} countLabel={t('guid.hubHome.connections.status.off', { defaultValue: 'Off' })}>
        {pkg.missing.map((connection) => <MenuItem key={connection.key} icon={<Lightning theme='outline' size={15} />} label={connection.title} description={connection.reason ?? t('guid.hubHome.connections.status.off', { defaultValue: 'Off' })} onClick={() => navigateFromMenu(`/store/package/${encodeURIComponent(pkg.packageId)}`)} />)}
      </PluginGroup>)}
    </div>;
  };

    const renderPanel = (): React.ReactNode => {
    if (category === 'attachments') return (
      <div className='attach-menu__panel-scroll'>
        <MenuItem icon={<Paperclip theme='outline' size={15} />} label={t('conversation.attachMenu.addFilesOrPhotos')} onClick={() => { openFileSelector(); closeMenu(); }} testId='attach-select-files' />
        <MenuItem icon={<UploadOne theme='outline' size={15} />} label={t('common.fileAttach.myDevice', { defaultValue: 'Upload from device' })} onClick={() => { fileInputRef.current?.click(); closeMenu(); }} testId='attach-my-device' />
      </div>
    );
    if (category === 'capabilities') return (
      <div className='attach-menu__panel-scroll' data-testid='attach-capabilities-list'>
        <MenuItem icon={<Lightning theme='outline' size={15} />} label={t('settings.capabilitiesTab.skills')} suffix={chevron} ariaHasPopup onClick={() => setCategory('skills')} testId='attach-category-skills' />
        <MenuItem icon={<Puzzle theme='outline' size={15} />} label={t('conversation.attachMenu.pluginLabel', { defaultValue: 'Plugin' })} suffix={chevron} ariaHasPopup onClick={() => setCategory('plugins')} testId='attach-category-plugins' />
        <MenuItem icon={<Link theme='outline' size={15} />} label={t('conversation.attachMenu.hookLabel', { defaultValue: 'Hook' })} suffix={chevron} ariaHasPopup onClick={() => setCategory('hooks')} testId='attach-category-hooks' />
                {internalMcp.length>0&&<MenuItem icon={<Shield theme='outline' size={15} />} label={t('conversation.attachMenu.internalMcpTools', { defaultValue: 'MCP tools' })} suffix={chevron} ariaHasPopup onClick={() => setCategory('mcp')} testId='attach-category-mcp' />}
      </div>
    );
    if (category === 'hooks') return <HookMenuList hooks={activeHooks.filter((hook) => !hook.pluginOwned)} packageNames={new Map(installedPackages.map((pkg) => [pkg.packageId, pkg.name]))} />;
    if (category === 'skills') return renderSkillsPanel();
        if(category==='mcp')return <ConnectorsMenuPanel connectors={internalMcp} selectedIds={selectable?selectedMcpServerIds:undefined} onToggle={selectable?onToggleMcpServer:undefined} onManage={()=>navigateFromMenu(TOOLS_SETTINGS_PATH)} internalTools/>;
    if (category === 'connectors') {
      return (
        <ConnectorsMenuPanel
          packageConnectors={connectorPackages.map((pkg) => ({ packageId: pkg.packageId, name: pkg.name, enabled: pkg.enabled }))}
          onTogglePackage={(packageId, enabled) => void enablePlugin(packageId, enabled)}
                    connectors={connectorRows}
                              selectedIds={selectable||conversationId?attachedConnectorIds:undefined}
          canToggle={selectable?undefined:(id)=>servers.some(row=>row.id===id&&row.name.startsWith('connector-')&&verifiedPreset(row))}
          onToggle={selectable?onToggleMcpServer:conversationId?(id)=>{
            const server=servers.find(row=>row.id===id&&row.name.startsWith('connector-'));
            if(server)void attachConnected(server,!attachedConnectorIds.includes(id));
          }:undefined}
                    onManage={() => navigateFromMenu(CONNECTORS_SETTINGS_PATH)}
                    onAdd={() => {closeMenu();setConnectorDialog(true);}}
        />
      );
    }
    if (category === 'plugins') {
      return (
        <PluginsMenuPanel
          packages={pluginPackages}
          skills={pluginSkills}
          statuses={liveRows}
                    onToggle={(id, enabled) => {
            const scope = pluginPackages.find(pkg => pkg.scopeId === id);
            if (scope) {
              if (onTogglePluginScope) onTogglePluginScope(id, enabled);
                            else if (conversationId && !scopeSavePending.current) {
                scopeSavePending.current = true;
                void (async () => {
                  try {
                    const current = await ipcBridge.conversation.get.invoke({ id: conversationId });
                    if (!current) throw new Error('Conversation unavailable');
                    const previous = current.extra?.applied_plugin_scopes ?? [];
                    const next = enabled ? [...new Set([...previous, id])] : previous.filter(value => value !== id);
                    const ok = await ipcBridge.conversation.update.invoke({ id: conversationId, updates: { extra: { applied_plugin_scopes: next } as never }, merge_extra: true });
                    if (!ok) throw new Error('Plugin scope could not be saved');
                    await refreshChatPluginScopes(next, false);
                  } catch { Message.error('Could not update plugin scope.'); }
                  finally { scopeSavePending.current = false; }
                })();
              } else if (!conversationId) Message.warning('Apply this plugin from Home or manage it in Settings.');
            } else void enablePlugin(id, enabled);
          }}
                    onPickSkill={(name) => onToggleSkill ? onToggleSkill(name, allSkills?.find((skill) => skill.name === name)?.isAuto ?? false) : handleSkillClick(name)}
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
            className={`attach-menu ${category !== undefined ? 'attach-menu--panel-open' : ''}`}
      data-layout={placement.layout}
      style={{ '--attach-menu-max-w': `${placement.maxWidth}px` } as React.CSSProperties}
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
                        suffix={!isDesktop ? chevron : undefined}
            ariaHasPopup={!isDesktop}
            onClick={() => {
              if (!isDesktop) { setCategory('attachments'); return; }
              openFileSelector();
              closeMenu();
            }}
            testId='attach-add-files'
          />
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
                        <div className='px-6px'>
                        <MenuItem icon={<Link theme='outline' size={15} />} label={t('conversation.attachMenu.connectors',{defaultValue:'Connectors'})} suffix={chevron} ariaHasPopup active={category==='connectors'} onClick={()=>setCategory('connectors')} testId='attach-category-connectors' />
                        {!autoSelect&&<MenuItem icon={<Puzzle theme='outline' size={15} />} label={t('conversation.attachMenu.capabilities', { defaultValue: 'Capabilities' })} suffix={chevron} active={category === 'capabilities' || isCapabilityDetail(category)} ariaHasPopup onClick={() => setCategory('capabilities')} testId='attach-category-capabilities' />}
          </div>
        {assistantPicker ? (
          <>
            <div className='attach-menu__divider' />
            <div className='px-6px'>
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
        
        {onToggleAutoSelect ? (
          <>
            <div className='attach-menu__divider' />
            <AutoSelectRow autoSelect={autoSelect} onToggleAutoSelect={() => { setCategory(undefined); onToggleAutoSelect(); }} />
          </>
        ) : null}
      </div>
      {category !== undefined ? (
        <div className='attach-menu__panel' data-testid='attach-menu-panel' data-category={category}>
                    <div className='attach-menu__panel-head'><button type='button' className='attach-menu__back' onClick={() => setCategory(undefined)}><Left theme='outline' size={14} /><span>{t('conversation.attachMenu.back', { defaultValue: 'Back' })}</span></button></div>
                    {category==='connectors'?<div className='px-12px py-6px font-500'>{t('conversation.attachMenu.connectors',{defaultValue:'Connectors'})}</div>:null}
                    {isCapabilityDetail(category) ? <MenuItem icon={<Left theme='outline' size={14} />} label={t('conversation.attachMenu.capabilities', { defaultValue: 'Capabilities' })} onClick={() => setCategory('capabilities')} testId='attach-capabilities-back' /> : null}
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

    const triggerElement = (trigger ?? defaultTrigger) as React.ReactElement<{ onClick?: (event: React.MouseEvent<HTMLElement>) => void }>;
  const anchoredTrigger = React.cloneElement(triggerElement, { onClick: (event: React.MouseEvent<HTMLElement>) => {
    anchorRef.current = event.currentTarget;
    triggerElement.props.onClick?.(event);
  } });
  return (
    <>
      <Trigger popup={() => menu} {...ATTACH_MENU_TRIGGER} position={placement.position} popupVisible={open} onVisibleChange={handleVisibleChange}>
        {anchoredTrigger}
      </Trigger>
      <input
        ref={fileInputRef}
        type='file'
        multiple
        style={{ display: 'none' }}
        onChange={handleLocalFileChange}
        data-testid='tomnyagentic-file-upload-input'
      />
            {connectorDialog && <Modal visible title={t('conversation.attachMenu.addConnector',{defaultValue:'Add connector'})} footer={null} style={{width:720,maxWidth:'94vw'}} onCancel={()=>setConnectorDialog(false)}><React.Suspense fallback={<p role='status'>{t('common.loading')}</p>}><div style={{maxHeight:'65vh',overflowY:'auto'}}>{connectorAttachError&&<p role='alert'>{t('conversation.attachMenu.connectorAttachFailed',{defaultValue:'Connected, but could not attach to this chat. Retry using the connected service.'})}</p>}<RemoteConnectorCatalog onConnected={server=>void attachConnected(server)} /></div></React.Suspense></Modal>}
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
