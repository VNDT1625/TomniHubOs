/**
 * @license
 * Copyright 2025 Tomny (github.com/VNDT1625/OmniAgent)
 * SPDX-License-Identifier: Apache-2.0
 */

import type { BrowserWindow, Tray as TrayInstance } from 'electron';
import {
  electronApp as app,
  electronMenu as Menu,
  electronNativeImage as nativeImage,
  electronTray as Tray,
} from '@/common/electronSafe';
import * as path from 'path';
import { ipcBridge } from '@/common';
import i18n from '@process/services/i18n';

import { requestAppRestart, requestUserQuit } from '@process/startup/appTermination';

let tray: TrayInstance | null = null;
let closeToTrayEnabled = false;
let isQuitting = false;
let mainWindowRef: BrowserWindow | null = null;
let cachedActiveCount = 0;
let cachedRecentConversations: Array<{ id: string; title: string }> = [];

export const setTrayMainWindow = (win: BrowserWindow): void => {
  mainWindowRef = win;
};

/** Open the actual conversation from an agent notice, never approve a request here. */
export const focusTrayConversation = (id: string): boolean => {
  if (!mainWindowRef || mainWindowRef.isDestroyed()) return false;
  if (process.platform === 'darwin' && app.dock) void app.dock.show();
  if (mainWindowRef.isMinimized()) mainWindowRef.restore();
  mainWindowRef.show();
  mainWindowRef.focus();
  mainWindowRef.webContents.send('tray:navigate-to-conversation', { conversation_id: id });
  return true;
};

/** Never hide the only main window unless a working tray can restore it. */
export const getCloseToTrayEnabled = (): boolean => closeToTrayEnabled && tray !== null;

export const setCloseToTrayEnabled = (enabled: boolean): void => {
  if (enabled) {
    // The preference may be switched on while Tomny is already running.
    // Starting a new instance is not necessary to create the tray icon.
    createOrUpdateTray();
    if (!tray) throw new Error('Could not create the system tray icon; Close to Tray remains disabled.');
    closeToTrayEnabled = true;
    return;
  }
  closeToTrayEnabled = false;
  destroyTray();
};

export const getIsQuitting = (): boolean => isQuitting;

export const setIsQuitting = (quitting: boolean): void => {
  isQuitting = quitting;
};

/**
 * Get tray icon.
 * macOS uses Template image to adapt to dark/light menu bar.
 */
const getTrayIcon = (): Electron.NativeImage => {
  const resourcesPath = app.isPackaged ? process.resourcesPath : path.join(process.cwd(), 'resources');
  const icon = nativeImage.createFromPath(path.join(resourcesPath, 'app.png'));
  if (process.platform === 'darwin') {
    return icon.resize({ width: 16, height: 16 });
  }
  return icon.resize({ width: 32, height: 32 });
};

/**
 * Build the context menu synchronously. A tray that is visible before IPC
 * finishes must already have a working Quit action on its very first right-click.
 */
const buildTrayContextMenu = (): Electron.Menu => {
  const recentConversations = cachedRecentConversations;
  const runningTasksCount = cachedActiveCount;

  const showAndFocus = () => {
    if (mainWindowRef && !mainWindowRef.isDestroyed()) {
      if (process.platform === 'darwin' && app.dock) {
        void app.dock.show();
      }
      if (mainWindowRef.isMinimized()) {
        mainWindowRef.restore();
      }
      mainWindowRef.show();
      mainWindowRef.focus();
    }
  };

  const hideToTray = () => {
    if (mainWindowRef && !mainWindowRef.isDestroyed()) {
      mainWindowRef.hide();
      if (process.platform === 'darwin' && app.dock) {
        void app.dock.hide();
      }
    }
  };

  const template: Electron.MenuItemConstructorOptions[] = [
    {
      label: i18n.t('common.tray.showWindow'),
      click: showAndFocus,
    },
    {
      label: i18n.t('common.tray.closeToTray'),
      click: hideToTray,
    },
    {
      label: i18n.t('common.tray.quit'),
      click: () => {
                void requestUserQuit();
      },
    },
    { type: 'separator' },
    {
      label: i18n.t('common.tray.newChat'),
      click: () => {
        showAndFocus();
        mainWindowRef?.webContents.send('tray:navigate-to-guid');
      },
    },
  ];

  if (recentConversations.length > 0) {
    template.push({ type: 'separator' });
    template.push({
      label: i18n.t('common.tray.recentChats'),
      enabled: false,
    });
    for (const conv of recentConversations) {
      const displayTitle = conv.title.length > 20 ? conv.title.slice(0, 20) + '...' : conv.title;
      template.push({
        label: displayTitle,
        click: () => {
          showAndFocus();
          mainWindowRef?.webContents.send('tray:navigate-to-conversation', {
            conversation_id: conv.id,
          });
        },
      });
    }
  }

  template.push({ type: 'separator' });
  template.push({
    label: `${i18n.t('common.tray.runningTasks')}: ${runningTasksCount}`,
    enabled: false,
  });
  template.push({
    label: i18n.t('common.tray.pauseAll'),
    click: () => {
      showAndFocus();
      mainWindowRef?.webContents.send('tray:pause-all-tasks');
    },
  });

  template.push({ type: 'separator' });
  template.push({
    label: `🐾 ${i18n.t('pet.desktopPet')}`,
    submenu: [
      {
        label: i18n.t('pet.showHide'),
        click: async () => {
          try {
            const petManager = await import('../pet/petManager');
            petManager.togglePetWindow();
          } catch {
            /* pet not available */
          }
        },
      },
      { type: 'separator' as const },
      {
        label: i18n.t('pet.sizeSmall', { px: 200 }),
        click: async () => {
          try {
            const { resizePetWindow } = await import('../pet/petManager');
            resizePetWindow(200);
          } catch {
            /* ignore */
          }
        },
      },
      {
        label: i18n.t('pet.sizeMedium', { px: 280 }),
        click: async () => {
          try {
            const { resizePetWindow } = await import('../pet/petManager');
            resizePetWindow(280);
          } catch {
            /* ignore */
          }
        },
      },
      {
        label: i18n.t('pet.sizeLarge', { px: 360 }),
        click: async () => {
          try {
            const { resizePetWindow } = await import('../pet/petManager');
            resizePetWindow(360);
          } catch {
            /* ignore */
          }
        },
      },
    ],
  });
  template.push({ type: 'separator' });
  template.push({
    label: i18n.t('common.tray.checkUpdate'),
    click: () => {
      showAndFocus();
      mainWindowRef?.webContents.send('tray:check-update');
    },
  });
  template.push({ type: 'separator' });
  template.push({
    label: i18n.t('common.tray.about'),
    click: () => {
      showAndFocus();
      mainWindowRef?.webContents.send('tray:open-about');
    },
  });
  template.push({
    label: i18n.t('common.tray.restart'),
    click: () => {
      isQuitting = true;
      requestAppRestart();
    },
  });
  return Menu.buildFromTemplate(template);
};

/**
 * Create system tray (idempotent — no-op if already exists).
 */
export const createOrUpdateTray = (): void => {
  if (tray) {
    return;
  }
  try {
    const icon = getTrayIcon();
    const instance = new Tray(icon);
    try {
      instance.setToolTip('Tomny');
      // Electron displays this attached menu on Windows right-click.
      // Do not await conversation queries before attaching it.
      instance.setContextMenu(buildTrayContextMenu());
    } catch (error) {
      instance.destroy();
      throw error;
    }
    tray = instance;

    tray.on('double-click', () => {
      if (mainWindowRef && !mainWindowRef.isDestroyed()) {
        if (process.platform === 'darwin' && app.dock) {
          void app.dock.show();
        }
        if (mainWindowRef.isMinimized()) {
          mainWindowRef.restore();
        }
        mainWindowRef.show();
        mainWindowRef.focus();
      }
    });

    // Refresh optional items later; Quit is available even if IPC never responds.
    void refreshTrayMenu();
  } catch (err) {
    console.error('[Tray] Failed to create tray:', err);
  }
};

/** Replace the attached menu synchronously using the latest cached data. */
const rebuildTrayMenu = (): void => {
  tray?.setContextMenu(buildTrayContextMenu());
};

/** Recent chats are optional; never block showing the tray menu on this IPC. */
const fetchRecentConversationsAndMaybeRebuild = async (): Promise<void> => {
  try {
    const result = await ipcBridge.database.getUserConversations.invoke({ limit: 5 });
    const recent = (result.items || []).slice(0, 5).map((conv) => ({
      id: conv.id,
      title: conv.name || i18n.t('common.tray.untitled'),
    }));
    cachedRecentConversations = recent;
    if (tray) rebuildTrayMenu();
  } catch {
    // Keep the synchronous, always-available menu without recent chats.
  }
};

/**
 * Fetch active count from backend, update cache if changed, and rebuild menu.
 */
const fetchActiveCountAndMaybeRebuild = async (): Promise<void> => {
  try {
    const { count } = await ipcBridge.conversation.activeCount.invoke();
    if (count !== cachedActiveCount) {
      cachedActiveCount = count;
      rebuildTrayMenu();
    }
  } catch {
    // Keep last cached value on error
  }
};

/**
 * Refresh tray context menu labels (called on language change).
 * Immediately rebuilds with current cache, then fetches latest count.
 */
export const refreshTrayMenu = async (): Promise<void> => {
  if (!tray) return;
  rebuildTrayMenu();
  // Optional counts/chat lists must not delay application startup or tray actions.
  void fetchRecentConversationsAndMaybeRebuild();
  void fetchActiveCountAndMaybeRebuild();
};

/**
 * Destroy system tray.
 */
export const destroyTray = (): void => {
  if (tray) {
    tray.destroy();
    tray = null;
  }
};
