/**
 * @license
 * Copyright 2025 Tomny (github.com/VNDT1625/OmniAgent)
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * 系统设置桥接模块
 * System Settings Bridge Module
 *
 * 负责���理系统级设置的读写操作（如关闭到托盘）
 * Handles read/write operations for system-level settings (e.g. close to tray)
 */

import { ipcBridge } from '@/common';
import { searchYoutubeVideos } from '@process/browser/research/youtubeVideoSearch';
import { getComponentSetupSnapshot } from '../system/componentSetupService';
import { handleLocalModelLibrary } from '../system/localModelLibraryBridge';
import { ollamaSetupAdapter } from '../system/ollamaSetupAdapter';
import { changeOptionalChromium } from '@process/browser/engine/optionalChromiumService';
import { startOptionalAiSetup } from '../system/optionalAiSetup';
import { getPlatformServices } from '@/common/platform';
import { app, ipcMain } from 'electron';
import { readSemanticEgressSummary } from '@process/services/security/readSemanticEgressSummary';
import { mkdir, stat } from 'node:fs/promises';
import path from 'node:path';
import { ProcessConfig } from '@process/utils/initStorage';
import { applyOmniGatewayConfig } from '@process/omni-gateway/registerOmniGateway';
import {
  createDefaultWorkspaceManager,
  DEFAULT_WORKSPACE_DIRNAME,
  type DefaultWorkspaceManager,
  type DefaultWorkspaceStore,
} from '@process/workspace/defaultWorkspace';
import { changeLanguage } from '@process/services/i18n';
import {
  setPetPackageConfirmEnabled,
  setPetPackageDnd,
  setPetPackageEnabled,
  setPetPackageSize,
} from '@process/resources/packageProcessRuntime/petPackageRuntime';
import type { PetSize } from '@process/pet/petTypes';

import { getCloseToTrayEnabled } from '@process/utils/tray';
import { initAppPermissionPromptBridge } from '@process/system/desktopAgent/appPermissionPrompt';
import { writeCloseToTray, reportAppGuide } from '@process/system/desktopAgent/tomnyAppControl';
import type { SleepMetricsMonitor } from '@process/system/backgroundMedia/sleepMetrics';

let backgroundSleepMetrics: SleepMetricsMonitor | undefined;
/** Bind read-only sleep measurements without creating a second metrics sampler. */
export const registerSleepMetricsMonitor = (monitor: SleepMetricsMonitor): void => {
    backgroundSleepMetrics = monitor;
};

export const getBackgroundSleepMetrics = () => {
  if (!backgroundSleepMetrics) throw new Error('APP_CONTROL_BACKGROUND_SLEEP_UNAVAILABLE');
  return backgroundSleepMetrics.snapshot();
};

// Keep-awake power blocker state
let _keepAwakeBlockerId: number | null = null;

/** Persist the keep-awake preference and apply its live OS power blocker. */
export const applyKeepAwakeSetting = async (enabled: boolean): Promise<void> => {
  await ProcessConfig.set('system.keepAwake', enabled);
  const power = getPlatformServices().power;
  if (enabled && _keepAwakeBlockerId === null) {
    _keepAwakeBlockerId = power.preventDisplaySleep();
  } else if (!enabled && _keepAwakeBlockerId !== null) {
    power.allowSleep(_keepAwakeBlockerId);
    _keepAwakeBlockerId = null;
  }
};

type LanguageChangeListener = (language: string) => void;
let _languageChangeListener: LanguageChangeListener | null = null;

/**
 * 注册语言变更监听器（供主进程 index.ts 使用）
 * Register a listener for language changes (used by main process index.ts)
 */
export function onLanguageChanged(listener: LanguageChangeListener): void {
  _languageChangeListener = listener;
}

let defaultWorkspaceManager: DefaultWorkspaceManager | undefined;

/** Config-backed store for the remembered and Settings default workspace folders. */
const defaultWorkspaceStore: DefaultWorkspaceStore = {
  readRemembered: async () => ProcessConfig.get('workspace.lastUsed'),
  writeRemembered: async (value) => {
    if (value === undefined) await ProcessConfig.remove('workspace.lastUsed');
    else await ProcessConfig.set('workspace.lastUsed', value);
  },
  readConfigured: async () => ProcessConfig.get('workspace.defaultPath'),
  writeConfigured: async (value) => {
    if (value === undefined) await ProcessConfig.remove('workspace.defaultPath');
    else await ProcessConfig.set('workspace.defaultPath', value);
  },
};

/**
 * Process-wide default workspace resolver. The built-in folder is a stable app-data folder, never a
 * per-conversation one; the surface scratch root is excluded so it can never be remembered.
 */
export const getDefaultWorkspaceManager = (): DefaultWorkspaceManager => {
  defaultWorkspaceManager ??= createDefaultWorkspaceManager({
    store: defaultWorkspaceStore,
    fs: {
      isDirectory: (target) =>
        stat(target)
          .then((info) => info.isDirectory())
          .catch(() => false),
      ensureDirectory: async (target) => {
        await mkdir(target, { recursive: true });
      },
    },
    builtinPath: path.join(app.getPath('userData'), 'workspaces', DEFAULT_WORKSPACE_DIRNAME),
    ephemeralRoots: [path.join(app.getPath('userData'), 'tomny-core', 'surface-workspaces')],
    onNotice: (status) => ipcBridge.systemSettings.defaultWorkspaceChanged.emit(status),
  });
  return defaultWorkspaceManager;
};

export function initSystemSettingsBridge(): void {
    initAppPermissionPromptBridge();
  ipcMain.handle('tomny-security:egress-summary', async event => {
    const main = (await import('@process/bridge/applicationBridge')).getApplicationMainWindow();
    if (!main || main.isDestroyed() || event.sender !== main.webContents || event.senderFrame !== main.webContents.mainFrame) throw new Error('AUDIT_ACCESS_DENIED');
    return readSemanticEgressSummary(path.join(app.getPath('userData'), 'tomny-security', 'semantic-egress-audit.jsonl'));
  });
  ipcBridge.systemSettings.searchYoutubeVideos.provider(params => searchYoutubeVideos(params?.query));
            ipcBridge.systemSettings.getComponentSetup.provider(() => getComponentSetupSnapshot());
  ipcBridge.systemSettings.localModelLibrary.provider(handleLocalModelLibrary);
    ipcBridge.systemSettings.changeOptionalChromium.provider(params => changeOptionalChromium(params?.action));
  ipcBridge.systemSettings.startOptionalAiSetup.provider(async (params) => { startOptionalAiSetup(params?.component); });
  ipcBridge.systemSettings.pullSetupOllamaModel.provider((params) => ollamaSetupAdapter.pull(params?.model));
  ipcBridge.systemSettings.cancelSetupOllamaPull.provider(async () => { ollamaSetupAdapter.cancel(); });
  ipcBridge.systemSettings.getDefaultWorkspace.provider(() => getDefaultWorkspaceManager().resolve());

      ipcBridge.systemSettings.setDefaultWorkspace.provider(async ({ path: folder }) => {
    if (folder !== null && typeof folder !== 'string') throw new Error('Invalid workspace folder.');
    const next = await getDefaultWorkspaceManager().setConfigured(folder);
    // The External MCP Gateway has a separate persisted rootPath. Keep it in
    // sync with an explicit Settings change so external IDE sessions do not
    // remain pinned to the previously selected repository.
    await applyOmniGatewayConfig({ rootPath: folder === null ? next.path : next.configuredPath ?? folder });
    return next;
  });

  ipcBridge.systemSettings.rememberLastUsedWorkspace.provider(async ({ path: folder }) => {
    if (typeof folder !== 'string') return;
    await getDefaultWorkspaceManager().rememberUsed(folder);
  });

  ipcBridge.systemSettings.forgetRememberedWorkspace.provider(async ({ path: folder }) => {
    if (folder !== undefined && typeof folder !== 'string') return;
    await getDefaultWorkspaceManager().forgetRemembered(folder);
  });

    ipcBridge.systemSettings.getBackgroundSleepMetrics.provider(async () => getBackgroundSleepMetrics());

  // Set "keep awake" — toggle prevent-display-sleep blocker.
  // getKeepAwake is served by the backend via HTTP; only the setter remains
  // because it drives the local power.preventDisplaySleep blocker.
  ipcBridge.systemSettings.getCloseToTray.provider(async () => getCloseToTrayEnabled());
  ipcBridge.systemSettings.appGuideReport.provider(async payload => reportAppGuide(payload));

  ipcBridge.systemSettings.setCloseToTray.provider(async ({ enabled }) => {
        await writeCloseToTray(enabled);
  });

  ipcBridge.systemSettings.getNotificationEnabled.provider(async () => {
    return (await ProcessConfig.get('system.notificationEnabled')) ?? true;
  });

  ipcBridge.systemSettings.setNotificationEnabled.provider(async ({ enabled }) => {
    await ProcessConfig.set('system.notificationEnabled', enabled);
  });

  ipcBridge.systemSettings.getCronNotificationEnabled.provider(async () => {
    return (await ProcessConfig.get('system.cronNotificationEnabled')) ?? false;
  });

  ipcBridge.systemSettings.setCronNotificationEnabled.provider(async ({ enabled }) => {
    await ProcessConfig.set('system.cronNotificationEnabled', enabled);
  });

  ipcBridge.systemSettings.getKeepAwake.provider(async () => {
    return (await ProcessConfig.get('system.keepAwake')) ?? false;
  });

    ipcBridge.systemSettings.setKeepAwake.provider(async ({ enabled }) => {
    await applyKeepAwakeSetting(enabled);
  });

  ipcBridge.systemSettings.getSaveUploadToWorkspace.provider(async () => {
    return (await ProcessConfig.get('upload.saveToWorkspace')) ?? false;
  });

  ipcBridge.systemSettings.setSaveUploadToWorkspace.provider(async ({ enabled }) => {
    await ProcessConfig.set('upload.saveToWorkspace', enabled);
  });

  ipcBridge.systemSettings.getAutoPreviewOfficeFiles.provider(async () => {
    return (await ProcessConfig.get('system.autoPreviewOfficeFiles')) ?? true;
  });

  ipcBridge.systemSettings.setAutoPreviewOfficeFiles.provider(async ({ enabled }) => {
    await ProcessConfig.set('system.autoPreviewOfficeFiles', enabled);
  });

  ipcBridge.systemSettings.getPromptTimeout.provider(async () => {
    return (await ProcessConfig.get('acp.promptTimeout')) ?? 300;
  });

  ipcBridge.systemSettings.setPromptTimeout.provider(async ({ seconds }) => {
    if (!Number.isSafeInteger(seconds) || seconds < 30 || seconds > 3600) {
      throw new Error('Invalid prompt timeout.');
    }
    await ProcessConfig.set('acp.promptTimeout', seconds);
  });

  ipcBridge.systemSettings.getAgentIdleTimeout.provider(async () => {
    return (await ProcessConfig.get('acp.agentIdleTimeout')) ?? 5;
  });

  ipcBridge.systemSettings.setAgentIdleTimeout.provider(async ({ minutes }) => {
    if (!Number.isSafeInteger(minutes) || minutes < 1 || minutes > 60) {
      throw new Error('Invalid agent idle timeout.');
    }
        await ProcessConfig.set('acp.agentIdleTimeout', minutes);
    // Do not spawn the Agent Mesh just to change a preference. Re-arm only
    // sessions that are already running; future sessions read this at startup.
    const { updateActiveAgentIdleTimeout } = await import('@process/agentRuntime/agentMesh/mcp/wiring');
    updateActiveAgentIdleTimeout(minutes);
  });

  // 语言变更通知，同步主进程 i18n 并通知托盘重建
  // Language change notification, sync main process i18n and notify tray rebuild
  ipcBridge.systemSettings.changeLanguage.provider(async ({ language }) => {
    // Broadcast to all renderers FIRST (desktop + WebUI) for real-time sync.
    // This must happen before the potentially slow main-process i18n switch.
    ipcBridge.systemSettings.languageChanged.emit({ language });
    _languageChangeListener?.(language);

    await ProcessConfig.set('language', language);

    // Update main process i18n (non-blocking – don't let a hang here block the provider)
    changeLanguage(language).catch((error) => {
      console.error('[SystemSettings] Main process changeLanguage failed:', error);
    });
  });

  // Restore keep-awake state on startup
  ProcessConfig.get('system.keepAwake')
    .then((enabled) => {
      if (enabled) {
        _keepAwakeBlockerId = getPlatformServices().power.preventDisplaySleep();
        console.log('[SystemSettings] Keep-awake restored on startup');
      }
    })
    .catch((err) => {
      console.warn('[SystemSettings] Failed to restore keep-awake:', err);
    });

  // Desktop pet settings
  ipcBridge.systemSettings.getPetEnabled.provider(async () => {
    const value = await ProcessConfig.get('pet.enabled');
    return value ?? false;
  });

  ipcBridge.systemSettings.setPetEnabled.provider(async ({ enabled }) => {
    await setPetPackageEnabled(enabled);
  });

  ipcBridge.systemSettings.getPetSize.provider(async () => {
    const value = await ProcessConfig.get('pet.size');
    return value ?? 280;
  });

  ipcBridge.systemSettings.setPetSize.provider(async ({ size }) => {
    if (size !== 200 && size !== 280 && size !== 360) throw new Error('Invalid pet size.');
    await setPetPackageSize(size as PetSize);
  });

  ipcBridge.systemSettings.getPetDnd.provider(async () => {
    const value = await ProcessConfig.get('pet.dnd');
    return value ?? false;
  });

  ipcBridge.systemSettings.setPetDnd.provider(async ({ dnd }) => {
    await setPetPackageDnd(dnd);
  });

  // Pet confirm-bubble toggle: when disabled, AI tool-call confirmations
  // are not routed to the pet's bubble window. Default true.
  ipcBridge.systemSettings.getPetConfirmEnabled.provider(async () => {
    const value = await ProcessConfig.get('pet.confirmEnabled');
    return value ?? true;
  });

  ipcBridge.systemSettings.setPetConfirmEnabled.provider(async ({ enabled }) => {
    await setPetPackageConfirmEnabled(enabled);
  });

  ipcBridge.systemSettings.getClientConfig.provider(async () => {
    return ((await ProcessConfig.toJson()) as unknown as Record<string, unknown>) ?? {};
  });

  ipcBridge.systemSettings.setClientConfig.provider(async ({ key, value }) => {
    await ProcessConfig.set(key as never, value as never);
  });

  ipcBridge.systemSettings.removeClientConfig.provider(async ({ key }) => {
    await ProcessConfig.remove(key as never);
  });

  ipcBridge.systemSettings.setBatchClientConfig.provider(async ({ entries }) => {
    for (const [key, value] of Object.entries(entries)) {
      await ProcessConfig.set(key as never, value as never);
    }
  });
}
