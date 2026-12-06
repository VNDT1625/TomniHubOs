/** Desktop-owned, read-only Omni Monitor. No CLI or external runtime required. */
import { app, BrowserWindow } from 'electron';
import * as path from 'node:path';
import { startOmniMonitorWeb } from '../../../../../scripts/omni-monitor-web';

export const resolveDesktopMonitorRoot = (): string =>
  app.isPackaged ? app.getPath('userData') : path.resolve(process.env.OMNI_REPO_PATH || process.cwd());

let monitorWindow: BrowserWindow | undefined;
let opening: Promise<void> | undefined;

export const openOmniDesktopMonitor = (getGatewaySnapshot: () => unknown): Promise<void> => {
  if (opening) return opening;
  if (monitorWindow && !monitorWindow.isDestroyed()) {
    if (monitorWindow.isMinimized()) monitorWindow.restore();
    monitorWindow.show();
    monitorWindow.focus();
    return Promise.resolve();
  }

  opening = (async () => {
    const server = await startOmniMonitorWeb({
      rootPath: resolveDesktopMonitorRoot(),
      getGatewaySnapshot,
      openBrowser: false,
      log: () => undefined,
    });
    let window: BrowserWindow | undefined;
    try {
      window = new BrowserWindow({
        title: 'Omni Monitor',
        width: 1280,
        height: 820,
        minWidth: 640,
        minHeight: 480,
        show: false,
        autoHideMenuBar: true,
        webPreferences: {
          nodeIntegration: false,
          contextIsolation: true,
          sandbox: true,
          webSecurity: true,
        },
      });
      monitorWindow = window;
      window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
      window.webContents.on('will-navigate', (event, url) => {
        if (url !== server.url) event.preventDefault();
      });
      window.once('closed', () => {
        if (monitorWindow === window) monitorWindow = undefined;
        void server.close().catch((): undefined => undefined);
      });
      await window.loadURL(server.url);
      if (!window.isDestroyed()) window.show();
    } catch (error) {
      if (window && !window.isDestroyed()) window.destroy();
      else await server.close().catch((): undefined => undefined);
      throw error;
    }
  })().finally(() => { opening = undefined; });
  return opening;
};
