/**
 * @license
 * Copyright 2025 Tomny (github.com/VNDT1625/OmniAgent)
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * System Insight IPC bridge — exposes the Main-process {@link SystemInfoService}
 * to the renderer Quan sát page (Settings › Quan sát).
 *
 * Like `resourceBridge`, this is an Electron-native bridge (not an tomnycore HTTP
 * route): the service is a Main-process singleton that owns the sampling timer
 * and per-process priority control, so its surface is reached through the same
 * `ipcBridge` provider/emitter channels used by the other native bridges.
 *
 * Channels (defined in `common/adapter/ipcBridge.ts` under `systemInfo`):
 * - `getStaticInfo` / `refreshStatic` / `getSnapshot` — read the host profile.
 * - `setProcessPriority` — nudge a live process's OS scheduling priority.
 * - `startStream` / `stopStream` — ref-counted control of fast live streaming so
 *   the timer only runs fast while the page is open.
 * - `metricsChanged` — main → renderer push forwarding every live sample.
 *
 * The global bootstrap (`process/bridge/index.ts`) calls {@link registerSystemInfoBridge}
 * once during Main-process startup and starts the service.
 *
 * Process boundary: Main-process (Node.js / Electron) module — no DOM APIs.
 */

import { ipcBridge } from '@/common';
import { getSystemInfoService } from './systemInfoService';
import { app, BrowserWindow, dialog } from 'electron';
import { createWindowsProcessController, processControlAudit, runWindowsProcessAction } from './windowsProcessControl';

let sharedProcessControl: ReturnType<typeof createWindowsProcessController> | undefined;
export const requestWindowsProcessControl = (request: unknown) => {
  if (!sharedProcessControl) return Promise.resolve({ ok: false as const, code: 'unsupported' as const, affected: 0 });
  return sharedProcessControl(request);
};

/** Unsubscribe handle for the service's metrics subscription. */
let unsubscribeMetrics: (() => void) | undefined;

/**
 * Register the System Insight IPC handlers and wire the live metrics push.
 *
 * Idempotent: a repeated call replaces the previous metrics subscription. Does
 * not start the service itself — the bootstrap awaits `service.start()` so the
 * static profile is probed before the first renderer read.
 */
export function registerSystemInfoBridge(): void {
  const service = getSystemInfoService();

  ipcBridge.systemInfo.getStaticInfo.provider(() => Promise.resolve(service.getStaticInfo()));

  ipcBridge.systemInfo.refreshStatic.provider(() => service.refreshStatic());

  ipcBridge.systemInfo.getSnapshot.provider(() => Promise.resolve(service.getSnapshot()));

  ipcBridge.systemInfo.setProcessPriority.provider(({ pid, level }) =>
    Promise.resolve(service.setProcessPriority(pid, level))
  );

    sharedProcessControl ??= createWindowsProcessController({
    platform: process.platform,
    run: runWindowsProcessAction,
    audit: processControlAudit(app.getPath('userData')),
    confirm: async (request, targets) => {
      const parent = BrowserWindow.getFocusedWindow();
      if (!parent || parent.isDestroyed()) return false;
      const vi = app.getLocale().startsWith('vi');
      const actions = vi
        ? { end: 'Kết thúc tiến trình', endTree: 'Kết thúc cây tiến trình', high: 'Ưu tiên cao', aboveNormal: 'Trên bình thường', normal: 'Bình thường', belowNormal: 'Dưới bình thường', low: 'Ưu tiên thấp' }
        : { end: 'End process', endTree: 'End process tree', high: 'High priority', aboveNormal: 'Above normal', normal: 'Normal', belowNormal: 'Below normal', low: 'Low priority' };
      const { response } = await dialog.showMessageBox(parent, {
        type: 'warning',
        title: vi ? 'Xác nhận quản lý tiến trình' : 'Confirm process action',
        message: actions[request.action],
        detail: (vi ? 'Thao tác có thể làm mất dữ liệu chưa lưu. Các tiến trình được xác nhận:' : 'This may cause unsaved data loss. Confirmed targets:') +
          '\n' + targets.slice(0, 12).map(t => t.name.replace(/[\x00-\x1f\x7f]/g, '') + ' (PID ' + t.pid + ')').join('\n') +
          (targets.length > 12 ? '\n+' + (targets.length - 12) : ''),
        buttons: [vi ? 'Xác nhận' : 'Confirm', vi ? 'Hủy' : 'Cancel'],
        defaultId: 1, cancelId: 1, noLink: true,
      });
      return response === 0;
    },
  });
  ipcBridge.systemInfo.controlProcess.provider(requestWindowsProcessControl);

  // Ref-counted streaming: the renderer calls these on mount/unmount so the
  // sampler only runs at the fast cadence while the page is visible.
  ipcBridge.systemInfo.startStream.provider(() => {
    service.startStream();
    return Promise.resolve();
  });

  ipcBridge.systemInfo.stopStream.provider(() => {
    service.stopStream();
    return Promise.resolve();
  });

  // Forward every live sample to the renderer (only emitted while streaming).
  unsubscribeMetrics?.();
  unsubscribeMetrics = service.onMetrics((metrics) => {
    ipcBridge.systemInfo.metricsChanged.emit(metrics);
  });
}

/**
 * Detach the live metrics push subscription and stop the service. Useful for
 * deterministic teardown (tests, hot-reload).
 */
export function disposeSystemInfoBridge(): void {
  unsubscribeMetrics?.();
  unsubscribeMetrics = undefined;
}
