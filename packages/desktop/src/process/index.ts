/**
 * @license
 * Copyright 2025 Tomny (github.com/VNDT1625/OmniAgent)
 * SPDX-License-Identifier: Apache-2.0
 */

import '@/common/platform/register-electron';
// configureChromium sets app name (dev isolation) and Chromium flags — must run before other modules
import '@process/utils/configureChromium';

import { app } from 'electron';

// Force node-gyp-build to skip build/ directory and use prebuilds/ only in production
// This prevents loading wrong architecture binaries from development environment
// Only apply in packaged app to allow development builds to use build/Release/
if (app.isPackaged) {
  process.env.PREBUILDS_ONLY = '1';
}
import initStorage from './utils/initStorage';
import './utils/initBridge';
import { whenAccountBackgroundLifecycleReady,whenAccountSessionRestored } from './bridge';
import { runNativeMcpBootstrap } from './resources/mcpRegistry/nativeMcpBootstrap';
import './services/i18n'; // Initialize i18n for main process
import { startMainThreadWatchdog, watchdogReportPath } from './services/diagnostics/mainThreadWatchdog';

export const initializeProcess = async () => {
  // Diagnostics: logs a [Watchdog] report when the main thread stalls (dev, or TOMNY_WATCHDOG=1).
  startMainThreadWatchdog({
    isPackaged: app.isPackaged,
    reportFile: watchdogReportPath(app.getPath('userData')),
  });
  const t0 = performance.now();
  const mark = (label: string) => console.log(`[Tomny:process] ${label} +${Math.round(performance.now() - t0)}ms`);

  await initStorage();
  mark('initStorage');

    await whenAccountSessionRestored();
  mark('accountSessionRestored');
  await whenAccountBackgroundLifecycleReady();
  mark('accountBackgroundLifecycle');

  const mcpBootstrap = await runNativeMcpBootstrap({ legacyBackendStarted: false });
  mark(`nativeMcpBootstrap(${mcpBootstrap.registered.length} ready, ${mcpBootstrap.failed.length} failed)`);
};
