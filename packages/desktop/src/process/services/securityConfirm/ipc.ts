/**
 * @license
 * Copyright 2025 Tomny (github.com/VNDT1625/OmniAgent)
 * SPDX-License-Identifier: Apache-2.0
 */

import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { app, BrowserWindow, ipcMain, type IpcMainInvokeEvent } from 'electron';
import { isTrustedSecurityConfirmSender, SECURITY_CONFIRM_CHANNEL } from '@/common/security/securityConfirmContract';
import { createSecurityConfirmHandler } from './handler';
import type { SecurityConfirmHolds } from './holds';

/** The page the top-level app window loads. Same rule as the package and library channels. */
const isTrustedAppOrigin = (event: IpcMainInvokeEvent): boolean => {
  try {
    const senderUrl = new URL(event.senderFrame.url);
    if (senderUrl.protocol === 'file:') {
      const expectedFile = path.resolve(__dirname, '../renderer/index.html');
      const actualFile = path.resolve(fileURLToPath(senderUrl));
      return process.platform === 'win32'
        ? actualFile.toLowerCase() === expectedFile.toLowerCase()
        : actualFile === expectedFile;
    }
    return (
      !app.isPackaged &&
      Boolean(
        process.env.ELECTRON_RENDERER_URL && senderUrl.origin === new URL(process.env.ELECTRON_RENDERER_URL).origin
      )
    );
  } catch {
    return false;
  }
};

const isTrustedSecurityConfirmEvent = (event: IpcMainInvokeEvent): boolean => {
  const sender = event.sender;
  const owner = sender.isDestroyed() ? null : BrowserWindow.fromWebContents(sender);
  return isTrustedSecurityConfirmSender({
    windowOpen: owner !== null && !owner.isDestroyed(),
    fromWindowContents: owner !== null && owner.webContents === sender,
    fromMainFrame: event.senderFrame === sender.mainFrame,
    senderAlive: !sender.isDestroyed(),
    topLevelAppOrigin: isTrustedAppOrigin(event),
  });
};

/** Registers the securityConfirm channel. `isAuthenticated` is the account check the other conversation channels use. */
export const registerSecurityConfirmIpc = (deps: {
  holds: SecurityConfirmHolds;
  isAuthenticated: () => boolean;
}): void => {
  const handler = createSecurityConfirmHandler<IpcMainInvokeEvent>({
    holds: deps.holds,
    isTrustedSender: (event) => deps.isAuthenticated() && isTrustedSecurityConfirmEvent(event),
  });
  ipcMain.removeHandler(SECURITY_CONFIRM_CHANNEL);
  ipcMain.handle(SECURITY_CONFIRM_CHANNEL, (event, payload: unknown) => handler(event, payload));
};
