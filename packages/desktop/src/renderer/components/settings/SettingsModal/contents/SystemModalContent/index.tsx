/**
 * @license
 * Copyright 2025 Tomny (github.com/VNDT1625/OmniAgent)
 * SPDX-License-Identifier: Apache-2.0
 */

import { ipcBridge } from '@/common';
import type { IGpuStatus, IStartOnBootStatus } from '@/common/adapter/ipcBridge';

import TomnyScrollArea from '@/renderer/components/base/TomnyScrollArea';
import FeedbackButton from '@/renderer/components/base/FeedbackButton';
import LanguageSwitcher from '@/renderer/components/settings/LanguageSwitcher';
import { iconColors } from '@/renderer/styles/colors';
import { isElectronDesktop } from '@/renderer/utils/platform';
import { Alert, Button, Form, InputNumber, Message, Modal, Switch, Tooltip } from '@arco-design/web-react';
import { FolderSearch } from '@icon-park/react';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import useSWR from 'swr';
import { useSettingsViewMode } from '../../settingsViewContext';
import DevSettings from './DevSettings';
import BackgroundServicesPanel from './BackgroundServicesPanel';
import LocalVoicePanel from './LocalVoicePanel';
import { ComponentCenter } from '@/renderer/components/settings/ComponentSetup';
import BlenderDataFolderPanel from './BlenderDataFolderPanel';
import DefaultWorkspacePanel from './DefaultWorkspacePanel';
import DirInputItem from './DirInputItem';
import PreferenceRow from './PreferenceRow';
import StorageCenter from './StorageCenter';

/**
 * System settings content component
 *
 * Provides system-level configuration options including language, directory config,
 * and developer tools (dev mode only).
 */
const SystemModalContent: React.FC = () => {
  const { t } = useTranslation();
  const isDesktop = isElectronDesktop();
  const [form] = Form.useForm();
  const [modal, modalContextHolder] = Modal.useModal();
  const [error, setError] = useState<string | null>(null);
  const viewMode = useSettingsViewMode();
  const isPageMode = viewMode === 'page';
  const initializingRef = useRef(true);

  const [startOnBoot, setStartOnBoot] = useState<IStartOnBootStatus>({
    supported: false,
    enabled: false,
    isPackaged: false,
    platform: 'web',
  });
  const [closeToTray, setCloseToTray] = useState(false);
  const [gpuStatus, setGpuStatus] = useState<IGpuStatus | null>(null);
  const [promptTimeout, setPromptTimeout] = useState<number>(300);
  const [agentIdleTimeout, setAgentIdleTimeout] = useState<number>(5);
  const [saveUploadToWorkspace, setSaveUploadToWorkspace] = useState(false);
  const [autoPreviewOfficeFiles, setAutoPreviewOfficeFiles] = useState(true);
  const [settingsLoadFailed, setSettingsLoadFailed] = useState(false);
  const promptTimeoutRef = useRef(300);
  const agentIdleTimeoutRef = useRef(5);

  useEffect(() => {
    if (!isDesktop) {
      return;
    }

    ipcBridge.application.getStartOnBootStatus
      .invoke()
      .then((result) => {
        if (result.success && result.data) {
          setStartOnBoot(result.data);
        }
      })
      .catch(() => {});

    ipcBridge.application.getGpuStatus
      .invoke()
      .then((result) => {
        if (result.success && result.data) {
          setGpuStatus(result.data);
        }
      })
      .catch(() => {});
  }, [isDesktop]);

  const loadSystemSettings = useCallback(async () => {
    if (!isDesktop) return;
    try {
      const [nextCloseToTray, nextSaveUpload, nextAutoPreview, nextPrompt, nextIdle] = await Promise.all([
        ipcBridge.systemSettings.getCloseToTray.invoke(),
        ipcBridge.systemSettings.getSaveUploadToWorkspace.invoke(),
        ipcBridge.systemSettings.getAutoPreviewOfficeFiles.invoke(),
        ipcBridge.systemSettings.getPromptTimeout.invoke(),
        ipcBridge.systemSettings.getAgentIdleTimeout.invoke(),
      ]);
      promptTimeoutRef.current = nextPrompt;
      agentIdleTimeoutRef.current = nextIdle;
      setCloseToTray(nextCloseToTray);
      setSaveUploadToWorkspace(nextSaveUpload);
      setAutoPreviewOfficeFiles(nextAutoPreview);
      setPromptTimeout(nextPrompt);
      setAgentIdleTimeout(nextIdle);
      setSettingsLoadFailed(false);
    } catch {
      setSettingsLoadFailed(true);
      Message.error(t('settings.systemSettingsLoadFailed'));
    }
  }, [isDesktop, t]);

  useEffect(() => {
    void loadSystemSettings();
  }, [loadSystemSettings]);

      useEffect(()=>{
    if(!isDesktop)return;
    return ipcBridge.systemSettings.closeToTrayChanged.on(setCloseToTray);
  },[isDesktop]);

      const handleCloseToTrayChange = useCallback(async (checked: boolean) => {
    const previous = closeToTray;
    setCloseToTray(checked);
    try {
      await ipcBridge.systemSettings.setCloseToTray.invoke({ enabled: checked });
      const persisted = await ipcBridge.systemSettings.getCloseToTray.invoke();
      if (persisted !== checked) throw new Error('CLOSE_TO_TRAY_READBACK_MISMATCH');
    } catch {
      setCloseToTray(previous);
      Message.error(t('settings.systemSettingUpdateFailed'));
    }
  }, [closeToTray, t]);

  const handleHardwareAccelerationChange = useCallback(
    (checked: boolean) => {
      const previous = gpuStatus;
      const optimistic: IGpuStatus = {
        userOverride: checked ? 'force-on' : 'force-off',
        autoDisabled: false,
        crashCount: 0,
        lastCrashAt: gpuStatus?.lastCrashAt ?? null,
      };
      setGpuStatus(optimistic);

      const apply = () => {
        ipcBridge.application.setGpuOverride
          .invoke({ override: checked ? 'force-on' : 'force-off' })
          .then((result) => {
            if (result.success && result.data) {
              setGpuStatus(result.data);
              ipcBridge.application.restart.invoke().catch(() => {});
            } else {
              setGpuStatus(previous);
              Message.error(t('settings.hardwareAccelerationUpdateFailed'));
            }
          })
          .catch(() => {
            setGpuStatus(previous);
            Message.error(t('settings.hardwareAccelerationUpdateFailed'));
          });
      };

      modal.confirm({
        title: t('settings.updateConfirm'),
        content: t('settings.hardwareAccelerationRestartConfirm'),
        onOk: apply,
        onCancel: () => setGpuStatus(previous),
      });
    },
    [gpuStatus, modal, t]
  );

  const handleStartOnBootChange = useCallback(
    (checked: boolean) => {
      const previousStatus = startOnBoot;
      setStartOnBoot((prev) => ({ ...prev, enabled: checked }));

      ipcBridge.application.setStartOnBoot
        .invoke({ enabled: checked })
        .then((result) => {
          if (result.success && result.data) {
            setStartOnBoot(result.data);
            return;
          }

          setStartOnBoot(previousStatus);
          Message.error(result.msg || t('settings.startOnBootUpdateFailed'));
        })
        .catch(() => {
          setStartOnBoot(previousStatus);
          Message.error(t('settings.startOnBootUpdateFailed'));
        });
    },
    [startOnBoot, t]
  );

  const handlePromptTimeoutChange = useCallback((val: number | undefined) => {
    setPromptTimeout(val as number);
  }, []);

  const handlePromptTimeoutBlur = useCallback(() => {
    const previous = promptTimeoutRef.current;
    const clamped = Math.max(30, Math.min(3600, promptTimeout || 300));
    setPromptTimeout(clamped);
    void (async () => {
      try {
        await ipcBridge.systemSettings.setPromptTimeout.invoke({ seconds: clamped });
        const persisted = await ipcBridge.systemSettings.getPromptTimeout.invoke();
        if (persisted !== clamped) throw new Error('PROMPT_TIMEOUT_READBACK_MISMATCH');
        promptTimeoutRef.current = clamped;
      } catch {
        setPromptTimeout(previous);
        Message.error(t('settings.systemSettingUpdateFailed'));
      }
    })();
  }, [promptTimeout, t]);

  const handleAgentIdleTimeoutChange = useCallback((val: number | undefined) => {
    setAgentIdleTimeout(val as number);
  }, []);

  const handleAgentIdleTimeoutBlur = useCallback(() => {
    const previous = agentIdleTimeoutRef.current;
    const clamped = Math.max(1, Math.min(60, agentIdleTimeout || 5));
    setAgentIdleTimeout(clamped);
    void (async () => {
      try {
        await ipcBridge.systemSettings.setAgentIdleTimeout.invoke({ minutes: clamped });
        const persisted = await ipcBridge.systemSettings.getAgentIdleTimeout.invoke();
        if (persisted !== clamped) throw new Error('AGENT_IDLE_TIMEOUT_READBACK_MISMATCH');
        agentIdleTimeoutRef.current = clamped;
      } catch {
        setAgentIdleTimeout(previous);
        Message.error(t('settings.systemSettingUpdateFailed'));
      }
    })();
  }, [agentIdleTimeout, t]);

      const handleSaveUploadToWorkspaceChange = useCallback(async (checked: boolean) => {
    const previous = saveUploadToWorkspace;
    setSaveUploadToWorkspace(checked);
    try {
      await ipcBridge.systemSettings.setSaveUploadToWorkspace.invoke({ enabled: checked });
      const persisted = await ipcBridge.systemSettings.getSaveUploadToWorkspace.invoke();
      if (persisted !== checked) throw new Error('SAVE_UPLOAD_READBACK_MISMATCH');
    } catch {
      setSaveUploadToWorkspace(previous);
      Message.error(t('settings.systemSettingUpdateFailed'));
    }
  }, [saveUploadToWorkspace, t]);

      const handleAutoPreviewOfficeFilesChange = useCallback(async (checked: boolean) => {
    const previous = autoPreviewOfficeFiles;
    setAutoPreviewOfficeFiles(checked);
    try {
      await ipcBridge.systemSettings.setAutoPreviewOfficeFiles.invoke({ enabled: checked });
      const persisted = await ipcBridge.systemSettings.getAutoPreviewOfficeFiles.invoke();
      if (persisted !== checked) throw new Error('AUTO_PREVIEW_READBACK_MISMATCH');
    } catch {
      setAutoPreviewOfficeFiles(previous);
      Message.error(t('settings.systemSettingUpdateFailed'));
    }
  }, [autoPreviewOfficeFiles, t]);

  // Get system directory info
  const { data: systemInfo } = useSWR('system.dir.info', () => ipcBridge.application.systemInfo.invoke());

  const handleOpenLogDir = useCallback(() => {
    if (!systemInfo?.logDir) return;
    void ipcBridge.shell.openFolderWith
      .invoke({ folder_path: systemInfo.logDir, tool: 'explorer' })
      .catch((caughtError) => {
        console.error('[SystemModalContent] Failed to open log directory:', caughtError);
      });
  }, [systemInfo?.logDir]);

  // Initialize form data
  useEffect(() => {
    if (systemInfo) {
      initializingRef.current = true;
      form.setFieldsValue({ workDir: systemInfo.workDir });
      requestAnimationFrame(() => {
        initializingRef.current = false;
      });
    }
  }, [systemInfo, form]);

  const preferenceItems = [
        { key: 'language', label: t('settings.language'), component: <span data-tomny-guide='settings.profile.language'><LanguageSwitcher /></span> },
    {
      key: 'startOnBoot',
      label: t('settings.startOnBoot'),
      description: startOnBoot.supported ? t('settings.startOnBootDesc') : t('settings.startOnBootUnsupported'),
      component: (
        <span data-tomny-guide='settings.system.startOnBoot'><Switch checked={startOnBoot.enabled} onChange={handleStartOnBootChange} disabled={!startOnBoot.supported} /></span>
      ),
    },
    {
      key: 'closeToTray',
      label: t('settings.closeToTray'),
                        component: <span data-tomny-guide='settings.close_to_tray'><span data-tomny-guide='settings.system.closeToTray'><Switch checked={closeToTray} onChange={handleCloseToTrayChange} /></span></span>,
    },
    ...(isDesktop && gpuStatus
      ? [
          {
            key: 'hardwareAcceleration',
            label: t('settings.hardwareAcceleration'),
            description: gpuStatus.autoDisabled
              ? t('settings.hardwareAccelerationAutoDisabled')
              : t('settings.hardwareAccelerationDesc'),
            component: (
              <Switch
                data-tomny-guide='settings.system.hardwareAcceleration'
                checked={gpuStatus.userOverride !== 'force-off' && !gpuStatus.autoDisabled}
                onChange={handleHardwareAccelerationChange}
              />
            ),
          },
        ]
      : []),
    {
      key: 'promptTimeout',
      label: t('settings.promptTimeout'),
            component: (
        <span data-tomny-guide='settings.system.promptTimeout'>
        <InputNumber
          value={promptTimeout}
          onChange={handlePromptTimeoutChange}
          onBlur={handlePromptTimeoutBlur}
          max={3600}
          step={30}
          style={{ width: 120 }}
                    suffix='s'
        />
        </span>
      ),
    },
    {
      key: 'agentIdleTimeout',
      label: t('settings.agentIdleTimeout'),
      description: t('settings.agentIdleTimeoutDesc'),
            component: (
        <span data-tomny-guide='settings.system.agentIdleTimeout'>
        <InputNumber
          value={agentIdleTimeout}
          onChange={handleAgentIdleTimeoutChange}
          onBlur={handleAgentIdleTimeoutBlur}
          max={60}
          step={5}
          style={{ width: 120 }}
                    suffix='min'
        />
        </span>
      ),
    },
    {
      key: 'saveUploadToWorkspace',
      label: t('settings.saveUploadToWorkspace'),
            component: <span data-tomny-guide='settings.system.saveUploadToWorkspace'><Switch checked={saveUploadToWorkspace} onChange={handleSaveUploadToWorkspaceChange} /></span>,
    },
    {
      key: 'autoPreviewOfficeFiles',
      label: t('settings.autoPreviewOfficeFiles'),
      description: t('settings.autoPreviewOfficeFilesDesc'),
            component: <span data-tomny-guide='settings.system.autoPreviewOfficeFiles'><Switch checked={autoPreviewOfficeFiles} onChange={handleAutoPreviewOfficeFilesChange} /></span>,
    },
  ];

  const saveDirConfigValidate = (_values: { workDir: string }): Promise<unknown> => {
    return new Promise((resolve, reject) => {
      modal.confirm({
        title: t('settings.updateConfirm'),
        content: t('settings.restartConfirm'),
        onOk: resolve,
        onCancel: reject,
      });
    });
  };

  const savingRef = useRef(false);

  const handleValuesChange = useCallback(
    async (_changedValue: unknown, allValues: Record<string, string>) => {
      if (initializingRef.current || savingRef.current || !systemInfo) return;
      const { workDir } = allValues;
      const needsRestart = workDir !== systemInfo.workDir;
      if (!needsRestart) return;

      savingRef.current = true;
      setError(null);
      try {
        await saveDirConfigValidate({ workDir });
        // Pass systemInfo.cacheDir as-is: cacheDir is no longer user-editable
        // (removed from UI), but the backend IPC interface still expects it.
        // Passing the current value ensures existing custom paths are preserved.
        await ipcBridge.application.updateSystemInfo.invoke({ cacheDir: systemInfo.cacheDir, workDir });
        await ipcBridge.application.restart.invoke();
      } catch (caughtError: unknown) {
        form.setFieldValue('workDir', systemInfo.workDir);
        if (caughtError) {
          setError(caughtError instanceof Error ? caughtError.message : String(caughtError));
        }
      } finally {
        savingRef.current = false;
      }
    },
    [systemInfo, form, saveDirConfigValidate]
  );

  return (
    <div className='flex flex-col h-full w-full'>
      {modalContextHolder}

      <TomnyScrollArea className='flex-1 min-h-0 pb-16px' disableOverflow={isPageMode}>
        <div className='space-y-16px'>
          {settingsLoadFailed && (
            <Alert
              type='error'
              content={
                <span>
                  {t('settings.systemSettingsLoadFailed')}{' '}
                  <Button type='text' onClick={() => void loadSystemSettings()}>
                    {t('settings.systemSettingsRetry')}
                  </Button>
                </span>
              }
            />
          )}
          <div className='settings-panel space-y-12px'>
            <div className='w-full flex flex-col divide-y divide-border-2'>
              {preferenceItems.map((item) => (
                <PreferenceRow key={item.key} label={item.label} description={item.description}>
                  {item.component}
                </PreferenceRow>
              ))}
            </div>
          </div>
          <div className='settings-panel'>
            <Form form={form} layout='vertical' className='space-y-12px' onValuesChange={handleValuesChange}>
              <DirInputItem label={t('settings.workDir')} field='workDir' />
              {/* Log directory (read-only, click to open in file manager) */}
              <div>
                <Form.Item label={t('settings.logDir')}>
                  <div className='tomny-dir-input h-[32px] flex items-center rounded-8px border border-solid border-transparent pl-14px bg-[var(--fill-0)] '>
                    <Tooltip content={systemInfo?.logDir || ''} position='top'>
                      <div className='flex-1 min-w-0 text-13px text-t-primary truncate'>{systemInfo?.logDir || ''}</div>
                    </Tooltip>
                    <Button
                      type='text'
                      style={{ borderLeft: '1px solid var(--color-border-2)', borderRadius: '0 8px 8px 0' }}
                      icon={<FolderSearch theme='outline' size='18' fill={iconColors.primary} />}
                      onClick={(e) => {
                        e.stopPropagation();
                        handleOpenLogDir();
                      }}
                    />
                  </div>
                </Form.Item>
              </div>
              {error && (
                <Alert
                  className='mt-16px'
                  type='error'
                  content={
                    <span>
                      {typeof error === 'string' ? error : JSON.stringify(error)}
                      <FeedbackButton module='system-settings' className='ml-6px' />
                    </span>
                  }
                />
              )}
            </Form>
          </div>

          {isDesktop && <DefaultWorkspacePanel />}
          {isDesktop && <BlenderDataFolderPanel />}
          {isDesktop && <BackgroundServicesPanel />}
          {isDesktop && <ComponentCenter />}
          {isDesktop && (
            <div id='component-voice-models'>
              <LocalVoicePanel />
            </div>
          )}
          <StorageCenter isDesktop={isDesktop} />

          {/* Developer settings: DevTools + CDP (only visible in dev mode) */}
          <DevSettings />
        </div>
      </TomnyScrollArea>
    </div>
  );
};

export default SystemModalContent;
