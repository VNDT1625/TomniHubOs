/**
 * @license
 * Copyright 2026 Tomny
 * SPDX-License-Identifier: Apache-2.0
 */

import { app, dialog } from 'electron';
import { devSupervisorDirectory, markDevSupervisorStop } from './devSupervisorSignal';

type AppTerminationIntent = { kind: 'exit'; code: number } | { kind: 'restart' } | { kind: 'action'; run: () => void };

let intent: AppTerminationIntent | undefined;
let quitSignalled = false;
let completed = false;
let quitConfirmation: Promise<void> | undefined;

const signalQuitOnce = (): void => {
  if (quitSignalled || completed) return;
  quitSignalled = true;
  app.quit();
};

/** Route a coded exit through the shared before-quit cleanup first. */
export const requestAppExit = (code: number): void => {
  if (intent?.kind !== 'action' && intent?.kind !== 'restart') {
    intent = { kind: 'exit', code };
  }
  signalQuitOnce();
};

/** Only call from an explicit trusted native user decision (or approved App Control quit). */
export const requestConfirmedAppExit = (): void => {
    if (!app.isPackaged && devSupervisorDirectory() && !markDevSupervisorStop()) {
    dialog.showErrorBox('Tomny', 'Could not record the intentional stop. Quit using the supervisor terminal or try again.');
    return;
  }
  requestAppExit(0);
};

/** The tray/menu are intentional quit paths, distinct from ordinary window close. */
export const requestUserQuit = (): Promise<void> => {
  if (quitConfirmation) return quitConfirmation;
  const vi = app.getLocale().startsWith('vi');
  quitConfirmation = dialog.showMessageBox({
    type: 'question',
    title: vi ? 'Thoát hẳn Tomny?' : 'Quit Tomny completely?',
    message: vi ? 'Thoát hẳn sẽ dừng tác vụ đang chạy và không tự mở lại.' : 'Quitting stops active work and disables automatic relaunch for this session.',
    buttons: vi ? ['Hủy', 'Thoát hẳn'] : ['Cancel', 'Quit completely'],
    defaultId: 0, cancelId: 0, noLink: true,
  }).then(({response}) => { if(response===1)requestConfirmedAppExit(); })
    .catch(()=>{ /* Fail closed: a missing confirmation never authorizes quit. */ })
    .finally(()=>{quitConfirmation=undefined;});
  return quitConfirmation;
};

/** Route relaunch through cleanup and deduplicate repeated restart requests. */
export const requestAppRestart = (): void => {
  if (intent?.kind !== 'action') intent = { kind: 'restart' };
  signalQuitOnce();
};

/** Defer an updater or other terminal action until shared cleanup completes. */
export const requestAppActionAfterCleanup = (run: () => void): void => {
  if (intent?.kind !== 'action') intent = { kind: 'action', run };
  signalQuitOnce();
};

/** Finalize the one pending termination intent. Must only be called by quit cleanup. */
export const completeAppTermination = (): void => {
  if (completed) return;
  completed = true;
  if (intent?.kind === 'action') {
        // Terminal installer actions own their relaunch; do not spawn another copy.
    if (!app.isPackaged) markDevSupervisorStop();
    intent.run();
    return;
  }
  if (intent?.kind === 'restart') {
        if (!app.isPackaged && devSupervisorDirectory()) {
      app.exit(0); // supervised Dev launcher owns the single restart
      return;
    }
    app.relaunch();
    app.quit();
    return;
  }
  if (intent?.kind === 'exit') {
    app.exit(intent.code);
    return;
  }
  app.quit();
};

export const __resetAppTerminationForTests = (): void => {
  intent = undefined;
  quitSignalled = false;
    completed = false;
  quitConfirmation = undefined;
};
