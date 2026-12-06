/**
 * @license
 * Copyright 2025 Tomny (github.com/VNDT1625/OmniAgent)
 * SPDX-License-Identifier: Apache-2.0
 */

import { ipcBridge } from '@/common';
import type { Router9ReasoningEffort } from '@/common/router9';
import type { IMcpServer } from '@/common/config/storage';
import AgentModeSelector from '@/renderer/components/agent/AgentModeSelector';
import { rememberApprovedWorkspace } from '@/renderer/components/workspace';
import { supportsModeSwitch, type AgentModeOption } from '@/renderer/utils/model/agentModes';
import { useLayoutContext } from '@/renderer/hooks/context/LayoutContext';
import { getCleanFileNames, type FileMetadata } from '@/renderer/services/FileService';
import { iconColors } from '@/renderer/styles/colors';
import { isElectronDesktop } from '@/renderer/utils/platform';
import type { AvailableAgent } from '../types';
import type { Assistant } from '@/common/types/agent/assistantTypes';
import PresetAgentTag, { type AgentSwitcherItem } from './PresetAgentTag';
import AssistantPickerButton, {
  type AssistantPickerButtonProps,
} from '@/renderer/components/agent/AssistantPickerButton';
import FileAttachButton from '@/renderer/components/media/FileAttachButton';
import { Button, Dropdown, Menu, Tooltip } from '@arco-design/web-react';
import {
    ArrowUp,
  Brain,
  Down,
    FolderOpen,
    More,
  Plus,
  Robot,
  Shield,
} from '@icon-park/react';
import React, { useCallback, useState } from 'react';
import { useTranslation } from 'react-i18next';
import styles from '../index.module.css';
import controls from '@/renderer/components/chat/composerControls.module.css';

type GuidActionRowProps = {
  // File handling
  files: string[];
  onFilesUploaded: (paths: string[], selections?: ReadonlyArray<{ attachmentId: string; path: string }>) => void;

  // Model selector node (rendered by parent)
    modelSelectorNode: React.ReactNode;
    harnessSelectorNode?: React.ReactNode;
    executionTargetNode?: React.ReactNode;
  /** Hub Home already exposes the folder picker in its lower context strip. */
  workspacePickerInFooter?: boolean;

  // Agent mode
  selectedAgent: string | 'custom';
  effectiveModeAgent?: string;
  selectedMode: string;
  onModeSelect: (mode: string) => void;

  // Preset agent tag
  is_presetAgent: boolean;
  selectedAgentInfo: AvailableAgent | undefined;
  /**
   * Backend-merged preset catalog — drives the preset tag label lookup. Not
   * the ACP engine-config list (custom agents from the AgentRegistry).
   */
  assistants: Assistant[];
  /** Chat-bar assistant picker button. Omitted when the host does not offer assistants. */
  assistantPicker?: AssistantPickerButtonProps;
  localeKey: string;
  onClosePresetTag: () => void;
  agentLogo?: string | null;
  agentSwitcherItems?: AgentSwitcherItem[];
  onAgentSwitch?: (key: string) => void;
  hidePresetTag?: boolean;

  // Skills management
  allSkills: Array<{ name: string; description: string; isAuto: boolean }>;
  disabledBuiltinSkills: string[];
  enabledSkills: string[];
    onToggleSkill: (name: string, isAuto: boolean) => void;
  appliedPluginScopes?: string[];
  onTogglePluginScope?: (scope: string, enabled: boolean) => void;
  mcpServers: IMcpServer[];
  selectedMcpServerIds: string[];
  onToggleMcpServer: (serverId: string) => void;
  /** Auto mode for the tools menu; the switch row renders only when onToggleAutoSelect is provided. */
  autoSelect?: boolean;
    onToggleAutoSelect?: () => void;

    variant?: 'default' | 'hub';
  onSelectWorkspace?: (dir: string) => void;

    attachmentCount?: number;
  attachmentExpanded?: boolean;
  onToggleAttachments?: () => void;
    /** Supported effort levels for the currently selected model (Auto is always offered). */
  reasoningEfforts?: readonly Router9ReasoningEffort[];
  reasoningEffort?: Router9ReasoningEffort;
  onReasoningEffortChange?: (effort?: Router9ReasoningEffort) => void;

  // Send button
  loading: boolean;
  isButtonDisabled: boolean;
  speechInputNode?: React.ReactNode;
  onSend: () => void;
};

const GuidActionRow: React.FC<GuidActionRowProps> = ({
  files,
  onFilesUploaded,
    modelSelectorNode,
    harnessSelectorNode,
    executionTargetNode,
  workspacePickerInFooter = false,

  selectedAgent,
  effectiveModeAgent,
  selectedMode,
  onModeSelect,
  is_presetAgent,
  assistantPicker,
  selectedAgentInfo,
  assistants,
  localeKey,
  onClosePresetTag,
  agentLogo,
  agentSwitcherItems,
    onAgentSwitch,
  allSkills,
  enabledSkills,
  disabledBuiltinSkills,
    onToggleSkill,
  appliedPluginScopes,
  onTogglePluginScope,
  mcpServers,
  selectedMcpServerIds,
  onToggleMcpServer,
  autoSelect = false,
    onToggleAutoSelect,
    variant = 'default',
  onSelectWorkspace,
  hidePresetTag = false,
  attachmentCount = 0,
  attachmentExpanded = false,
    onToggleAttachments,
    reasoningEfforts = [],
  reasoningEffort,
  onReasoningEffortChange,
  loading,
  isButtonDisabled,
  speechInputNode,
  onSend,
}) => {
  const { t } = useTranslation();
  const layout = useLayoutContext();
  const isMobile = layout?.isMobile ?? false;
      const [isPlusDropdownOpen, setIsPlusDropdownOpen] = useState(false);
  const modeBackend = effectiveModeAgent || selectedAgent;
  const showModeSwitch = supportsModeSwitch(modeBackend);
    const configOptionCount = (modelSelectorNode ? 1 : 0) + (harnessSelectorNode ? 1 : 0) + (showModeSwitch ? 1 : 0);

  const getModeDisplayLabel = (mode: AgentModeOption): string =>
    t(`agentMode.${mode.value}`, { defaultValue: mode.label });

  const isWebUI = !isElectronDesktop();

    const currentAgentItem = agentSwitcherItems?.find((item) => item.isCurrent) ?? agentSwitcherItems?.[0];

      const effortIndex = reasoningEffort && reasoningEfforts.includes(reasoningEffort)
    ? reasoningEfforts.indexOf(reasoningEffort) + 1
    : 0;
  const effortSteps: ReadonlyArray<Router9ReasoningEffort | undefined> = [undefined, ...reasoningEfforts];
  const autoEffortLabel = t('settings.router9.reasoning.auto').replace(/\s*\([^)]*\)\s*$/u, '');
  const effortLabel = effortIndex > 0
    ? t(`settings.router9.reasoning.${reasoningEffort}`)
        : autoEffortLabel;


  const combinedAgentModelMenu =
    currentAgentItem && agentSwitcherItems && agentSwitcherItems.length > 0 && onAgentSwitch ? (
      <div className={[styles.actionHubAgentModelPopover, controls.composerToolbar].join(' ')}>
        <section className={styles.actionHubAgentModelSection}>
          <span className={styles.actionHubAgentModelHeading}>{t('guid.agentSwitcherLabel')}</span>
          <Menu
            className={styles.actionHubAgentMenu}
            selectedKeys={[currentAgentItem.key]}
            onClickMenuItem={onAgentSwitch}
          >
            {agentSwitcherItems.map((item) => (
              <Menu.Item key={item.key}>
                <span className={styles.actionHubAgentMenuItem}>
                  {item.logo ? (
                    <img src={item.logo} alt='' className={styles.actionHubAgentLogo} />
                  ) : (
                    <Robot theme='outline' size='15' fill='currentColor' />
                  )}
                  <span>{item.label}</span>
                </span>
              </Menu.Item>
            ))}
          </Menu>
        </section>
                {modelSelectorNode && (
          <section className={styles.actionHubAgentModelSection}>
            <span className={styles.actionHubAgentModelHeading}>{t('common.defaultModel')}</span>
            <div className={styles.actionHubAgentModelControl}>{modelSelectorNode}</div>
          </section>
        )}
                        {harnessSelectorNode && (
          <section className={styles.actionHubAgentModelSection} data-testid='guid-agent-harness-section'>
            <span className={styles.actionHubAgentModelHeading}>{t('settings.harnessCenter.selector')}</span>
            <div className={styles.actionHubAgentModelControl}>{harnessSelectorNode}</div>
          </section>
        )}
        {modelSelectorNode && (
          <section className={styles.actionHubAgentModelSection} data-testid='guid-effort-section'>
            <div className={styles.actionHubEffortHeader}>
              <span className={styles.actionHubAgentModelHeading}>{t('settings.router9.reasoningLabel')}</span>
              <span className={styles.actionHubEffortValue} data-testid='guid-effort-current'>
                {effortLabel}
              </span>
            </div>
                        {reasoningEfforts.length === 0 ? (
              <div className={styles.actionHubEffortAutoHint} data-testid='guid-effort-auto-only'>
                {t('settings.router9.reasoningAutoHint')}
              </div>
            ) : (
              <>
              <div className={styles.actionHubEffortSliderWrap}>
                <div
                  className={styles.actionHubEffortTrack}
                  aria-hidden='true'
                  style={{ '--effort-fill': `${reasoningEfforts.length > 0 ? (effortIndex / reasoningEfforts.length) * 100 : 0}%` } as React.CSSProperties}
                >
                  {effortSteps.map((level, index) => (
                    <span
                      key={level ?? 'auto'}
                      className={styles.actionHubEffortTick}
                      data-selected={index === effortIndex}
                    />
                  ))}
                </div>
                <input
                  type='range'
                  className={styles.actionHubEffortSlider}
                  min={0}
                  max={Math.max(1, reasoningEfforts.length)}
                  step={1}
                  value={effortIndex}
                  disabled={reasoningEfforts.length === 0}
                  aria-label={t('settings.router9.reasoningLabel')}
                  aria-valuetext={effortLabel}
                  data-testid='guid-effort-slider'
                  onPointerDown={(event) => event.stopPropagation()}
                  onClick={(event) => event.stopPropagation()}
                  onChange={(event) => {
                    const index = Number(event.currentTarget.value);
                    onReasoningEffortChange?.(index === 0 ? undefined : reasoningEfforts[index - 1]);
                  }}
                />
              </div>
              <div
                className={styles.actionHubEffortLabels}
                style={{ gridTemplateColumns: `repeat(${effortSteps.length}, minmax(0, 1fr))` }}
              >
                {effortSteps.map((level, index) => {
                  const label = level ? t(`settings.router9.reasoning.${level}`) : autoEffortLabel;
                  const compactLabel = !level
                    ? 'Auto'
                    : localeKey.startsWith('vi')
                      ? ({ medium: 'TB', minimal: 'T.thiểu', xhigh: 'R.cao' } as Record<string, string>)[level] ?? label
                      : ({ medium: 'Med', minimal: 'Min', xhigh: 'XHigh' } as Record<string, string>)[level] ?? label;
                  return (
                    <button
                      key={level ?? 'auto'}
                      type='button'
                      className={styles.actionHubEffortMark}
                      aria-label={label}
                      aria-pressed={index === effortIndex}
                      title={label}
                      data-testid={`guid-effort-option-${level ?? 'auto'}`}
                      onClick={(event) => {
                        event.stopPropagation();
                        onReasoningEffortChange?.(level);
                      }}
                    >
                      {compactLabel}
                    </button>
                  );
                })}
              </div>
              </>
            )}
          </section>
                )}
        
      </div>
    ) : null;

  const handleWorkspaceSelect = useCallback(() => {
    ipcBridge.dialog.showOpen
      .invoke({ properties: ['openDirectory'] })
      .then((directories) => {
        const selectedDirectory = directories?.[0];
        if (selectedDirectory) {
          rememberApprovedWorkspace(selectedDirectory);
          onSelectWorkspace?.(selectedDirectory);
        }
      })
      .catch((error) => {
        console.error('Failed to open workspace dialog:', error);
      });
  }, [onSelectWorkspace]);

  const handleAddFiles = useCallback(() => {
    const selectFiles = isWebUI
      ? ipcBridge.dialog.showOpen
          .invoke({ properties: ['openFile', 'multiSelections'] })
          .then((paths) => {
            if (paths?.length) onFilesUploaded(paths);
          })
      : ipcBridge.fs.attachmentSelect.invoke({}).then((selections) => {
          if (selections.length > 0) {
            onFilesUploaded(
              selections.map((selection) => selection.path),
              selections
            );
          }
        });
    void selectFiles.catch((error) => {
      console.error('Failed to open file dialog:', error);
    });
  }, [isWebUI, onFilesUploaded]);

  const homeAttachProps = {
    openFileSelector: handleAddFiles,
    onLocalFilesAdded: (picked: FileMetadata[]) => onFilesUploaded(picked.map((file) => file.path)),
        allSkills,
    enabledSkills,
    disabledBuiltinSkills,
        onToggleSkill,
    appliedPluginScopes,
    onTogglePluginScope,
    mcpServers,
    selectedMcpServerIds,
    onToggleMcpServer,
    autoSelect,
    onToggleAutoSelect,
    assistantPicker,
  };

  if (variant === 'hub') {
    return (
      <div className={[styles.actionRow, styles.actionRowHub, controls.composerToolbar].join(' ')}>
                <div className={styles.actionHubPrimary}>
          {executionTargetNode}
          {currentAgentItem && combinedAgentModelMenu ? (
            <Tooltip content={t('guid.agentSwitcherLabel')}>
              <span className='inline-flex min-w-0' data-agent-switcher-tooltip-target>
                <Dropdown trigger='click' position='bl' droplist={combinedAgentModelMenu}>
                  <Button
                    type='secondary'
                    size='small'
                    className={[styles.actionHubAgent, controls.selectorControl].join(' ')}
                    aria-label={t('guid.agentSwitcherLabel')}
                  >
                    <span className={styles.actionHubAgentContent}>
                      {currentAgentItem.logo ? (
                        <img src={currentAgentItem.logo} alt='' className={styles.actionHubAgentLogo} />
                      ) : (
                        <Robot theme='outline' size='15' fill='currentColor' />
                      )}
                      <span className={styles.actionHubAgentLabel}>{currentAgentItem.label}</span>
                      <Down theme='outline' size='11' fill='currentColor' />
                    </span>
                  </Button>
                </Dropdown>
              </span>
            </Tooltip>
          ) : (
                        modelSelectorNode && <span className={styles.actionConfigItem}>{modelSelectorNode}</span>
                    )}
                    {!combinedAgentModelMenu && harnessSelectorNode}
          {showModeSwitch && (
            <span
              className={[styles.actionConfigItem, styles.actionConfigMode].join(' ')}
              data-mobile={isMobile ? 'true' : undefined}
            >
              <AgentModeSelector
                backend={modeBackend}
                compact
                initialMode={selectedMode}
                onModeSelect={onModeSelect}
                compactLeadingIcon={<Shield theme='outline' size='14' fill={iconColors.secondary} />}
                modeLabelFormatter={getModeDisplayLabel}
                compactLabelPrefix={t('agentMode.permission')}
                openUpward
              />
            </span>
          )}
        </div>

                <div className={styles.actionHubSecondary}>
                    {assistantPicker && <AssistantPickerButton {...assistantPicker} />}


                    {!workspacePickerInFooter && <Tooltip content={t('guid.workspace.specifyWorkspace')}>

            <Button
              type='text'
              shape='circle'
              size='small'
              className={[styles.actionHubIcon, controls.iconControl].join(' ')}
              icon={<FolderOpen theme='outline' size='15' fill='currentColor' />}
              onClick={handleWorkspaceSelect}
                            aria-label={t('guid.workspace.specifyWorkspace')}
            />
          </Tooltip>}
                    {attachmentCount > 0 && onToggleAttachments && (
            <button
              type='button'
              className='attachment-inventory__toggle hub-attachment-toggle'
              onClick={onToggleAttachments}
              aria-expanded={attachmentExpanded}
              aria-controls='attachment-inventory-rail'
              aria-label={t(
                attachmentExpanded
                  ? 'common.attachmentQuickView.hideAttachments'
                  : 'common.attachmentQuickView.showAttachments',
                { count: attachmentCount }
              )}
            >
              <span aria-hidden='true'>📄</span>
              <span>{attachmentCount}</span>
              <span aria-hidden='true'>{attachmentExpanded ? '⌃' : '⌄'}</span>
            </button>
          )}
          <FileAttachButton
            {...homeAttachProps}
            trigger={
              <Button
                type='text'
                shape='circle'
                size='small'
                className={[styles.actionHubIcon, controls.iconControl].join(' ')}
                icon={<More theme='outline' size='15' fill='currentColor' />}
                aria-label={t('guid.hubHome.shell.more')}
              />
            }
          />
                              {speechInputNode}
          <Button
            shape='circle'
            type='primary'
            loading={loading}
            disabled={isButtonDisabled}
            className={'send-button-custom '+controls.sendControl}
            icon={<ArrowUp theme='outline' size='18' fill='currentColor' strokeWidth={2.5} />}
            onClick={onSend}
            data-testid='guid-send-btn'
            aria-label={t('common.send')}
          />
        </div>
      </div>
    );
  }

  return (
    <div className={[styles.actionRow, controls.composerToolbar].join(' ')}>
      <div className={styles.actionTools}>
        {executionTargetNode}
        <div className={styles.actionEntry}>
          <FileAttachButton
            {...homeAttachProps}
            onVisibleChange={setIsPlusDropdownOpen}
            trigger={
              <span className='flex items-center gap-4px cursor-pointer lh-[1]'>
                <Button
                  type='secondary'
                  shape='circle'
                  className={isPlusDropdownOpen ? styles.plusButtonRotate : ''}
                  icon={<Plus theme='outline' size='14' strokeWidth={2} fill={iconColors.primary} />}
                  data-testid='file-upload-btn'
                />
                {files.length > 0 && (
                  <Tooltip
                    className={'!max-w-max'}
                    content={<span className='whitespace-break-spaces'>{getCleanFileNames(files).join('\n')}</span>}
                  >
                    <span className='text-t-primary'>File({files.length})</span>
                  </Tooltip>
                )}
              </span>
            }
          />
                                 </div>
      </div>
            <div className={styles.actionSubmit}>
        {configOptionCount > 0 && (
          <div className={styles.actionConfigGroup} data-mobile={isMobile ? 'true' : undefined}>
                        {modelSelectorNode}
            {harnessSelectorNode}

            {showModeSwitch && (
              <AgentModeSelector
                backend={modeBackend}
                compact
                initialMode={selectedMode}
                onModeSelect={onModeSelect}
                compactLeadingIcon={<Shield theme='outline' size='14' fill={iconColors.secondary} />}
                modeLabelFormatter={getModeDisplayLabel}
                compactLabelPrefix={t('agentMode.permission')}
                openUpward
              />
            )}
          </div>
        )}

        {assistantPicker && <AssistantPickerButton {...assistantPicker} />}
        {!hidePresetTag && is_presetAgent && selectedAgentInfo && (
          <div className={styles.actionPresetAgent}>
            <PresetAgentTag
              agentInfo={selectedAgentInfo}
              assistants={assistants}
              localeKey={localeKey}
              onClose={onClosePresetTag}
              agentLogo={agentLogo}
              agentSwitcherItems={agentSwitcherItems}
              onAgentSwitch={onAgentSwitch}
            />
          </div>
        )}

                        {speechInputNode}
        <Button
          shape='circle'
          type='primary'
          loading={loading}
          disabled={isButtonDisabled}
          className={'send-button-custom '+controls.sendControl}
          icon={<ArrowUp theme='outline' size='18' fill='currentColor' strokeWidth={2.5} />}
          onClick={onSend}
          data-testid='guid-send-btn'
        />
      </div>
    </div>
  );
};

export default GuidActionRow;