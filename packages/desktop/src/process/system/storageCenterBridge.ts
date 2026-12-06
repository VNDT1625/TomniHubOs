import { ipcBridge } from '@/common';
import { getPlatformServices } from '@/common/platform';
import {
  createDefaultStorageCenterPolicy,
  validateStorageCenterPolicy,
  type StorageCenterPolicy,
} from '@/common/types/platform/storageCenter';
import { ProcessConfig } from '@process/utils/initStorage';
import { getDataPath, getTempPath } from '@process/utils/utils';
import { createStorageCenterService, type StorageCenterRoot, type StorageCenterService } from './storageCenterService';

import { getHostStorageInventory } from './hostStorageInventory';
import { app, dialog, shell } from 'electron';
import { analyzeStorageFolder } from './storageAnalysis';
import { requestDiskAnalysis, requestAppMeasurement, requestAppUninstall, requestEmptyRecycleBin, requestTempCleanup } from './storageNativeActions';
import type { StorageHistoryPoint, StorageNativePage } from '@/common/types/platform/storageCenter';

const HISTORY_KEY = 'storageCenter.diskHistory';
let historyQueue: Promise<unknown> = Promise.resolve();
const historyFor = (point: StorageHistoryPoint | null): Promise<StorageHistoryPoint[]> => {
  const run = historyQueue.catch((): undefined => undefined).then(async () => {
    const stored = await ProcessConfig.get(HISTORY_KEY as never) as unknown;
    const history = (Array.isArray(stored) ? stored : []).filter(p => p && Number.isFinite(p.sampledAt) &&
      Array.isArray(p.disks) && p.disks.every((d: any) => typeof d.mount === 'string' &&
        Number.isSafeInteger(d.totalBytes) && Number.isSafeInteger(d.freeBytes) && d.totalBytes >= d.freeBytes && d.freeBytes >= 0)) as StorageHistoryPoint[];
    const recent = history.slice(-90);
    if (point && (!recent.length || point.sampledAt - recent[recent.length-1].sampledAt >= 3600000)) {
      recent.push(point);
      await ProcessConfig.set(HISTORY_KEY as never, recent.slice(-90) as never);
    }
    return recent.slice(-90);
  });
  historyQueue = run;
  return run;
};
let scanning = false;
export async function requestStorageAnalysis(forAgent = false) {
  if (scanning) throw new Error('STORAGE_ANALYSIS_BUSY');
  scanning = true;
  try {
    const vi = app.getLocale().startsWith('vi');
    const picked = await dialog.showOpenDialog({
      title: forAgent ? (vi ? 'Chọn thư mục cho Agent phân tích (tên tệp có thể gửi tới AI)' : 'Choose a folder for AI analysis (file names may be sent to AI)') : (vi ? 'Chọn thư mục phân tích dung lượng' : 'Choose folder to analyze'),
      properties: ['openDirectory'], buttonLabel: vi ? 'Phân tích' : 'Analyze',
    });
    if (picked.canceled || picked.filePaths.length !== 1) return null;
    return await analyzeStorageFolder(picked.filePaths[0]);
  } finally { scanning = false; }
}
const nativePages: Record<StorageNativePage, string> = {
  storage: 'ms-settings:storagesense', apps: 'ms-settings:appsfeatures',
  temporary: 'ms-settings:storagerecommendations', recycle: 'ms-settings:storagepolicies',
};
export async function openStorageNativePage(page: StorageNativePage) {
  if (process.platform !== 'win32' || typeof page !== 'string' || !Object.hasOwn(nativePages, page)) return false;
  await shell.openExternal(nativePages[page]);
  return true;
}
let cleanupBusy = false;
export async function requestAgentManagedCleanup(isActive: () => boolean = () => true) {
  if (cleanupBusy) throw new Error('STORAGE_CLEANUP_BUSY');
  cleanupBusy = true;
  try {
    const policy = await readPolicy();
        const service = createStorageCenterService({ roots: configuredRoots(policy), isActive });
    const plan = await service.previewCleanup();
    if (!plan.candidates.length) return { state: 'nothing-to-clean' };
    const vi = app.getLocale().startsWith('vi');
    const decision = await dialog.showMessageBox({
      type: 'warning', title: vi ? 'Cho phép Agent dọn cache Tomny?' : 'Allow agent to clean Tomny cache?',
      message: vi ? 'Xóa các tệp cache và nhật ký hết hạn đã kiểm tra?' : 'Remove only the previewed expired cache and log files?',
      detail: String(plan.candidates.length) + ' files · ' + String(plan.reclaimableBytes) + ' bytes',
      buttons: [vi ? 'Dọn dẹp' : 'Clean', vi ? 'Hủy' : 'Cancel'], defaultId: 1, cancelId: 1, noLink: true,
    });
    if (decision.response !== 0 || !isActive()) return { state: 'cancelled' };
    if (JSON.stringify(await readPolicy()) !== JSON.stringify(policy)) return { state: 'changed' };
    return { state: 'completed', ...await service.runCleanup({ planId: plan.planId }) };
  } finally { cleanupBusy = false; }
}

const STORAGE_POLICY_KEY = 'storageCenter.policy';

const configuredRoots = (policy: StorageCenterPolicy): readonly StorageCenterRoot[] => {
  const platform = getPlatformServices().paths;
  return [
    {
      id: 'app-temp',
      category: 'technicalCache',
      label: 'Application temporary files',
      path: getTempPath(),
      management: 'ttl-managed',
      retentionDays: policy.categories.technicalCache.retentionDays,
    },
    {
      id: 'app-logs',
      category: 'logs',
      label: 'Application logs',
      path: platform.getLogsDir(),
      management: 'ttl-managed',
      retentionDays: policy.categories.logs.retentionDays,
    },
    {
      id: 'user-data',
      category: 'userData',
      label: 'Protected user data',
      path: getDataPath(),
      management: 'protected',
    },
  ];
};

const readPolicy = async (): Promise<StorageCenterPolicy> => {
  const stored = (await ProcessConfig.get(STORAGE_POLICY_KEY as never)) as StorageCenterPolicy | undefined;
  if (!stored) return createDefaultStorageCenterPolicy();
  try {
    return validateStorageCenterPolicy(stored);
  } catch {
    return createDefaultStorageCenterPolicy();
  }
};

const serviceFor = (policy: StorageCenterPolicy): StorageCenterService =>
  createStorageCenterService({ roots: configuredRoots(policy) });

/** One shared inventory for the UI and authorized agent sessions. */
export const getStorageCenterSummary = async () => {
  const [summary, host] = await Promise.all([serviceFor(await readPolicy()).getSummary(), getHostStorageInventory()]);
    const history = await historyFor(host.disks?.length ? { sampledAt: host.sampledAt, disks: host.disks } : null).catch((): StorageHistoryPoint[] => []);
  return { ...summary, host, history };
};
export const getStorageCleanupEstimate = async () => {
  const plan = await serviceFor(await readPolicy()).previewCleanup();
  return { reclaimableBytes: plan.reclaimableBytes, candidateCount: plan.candidates.length };
};

/** Main-owned Storage Center provider registration. No arbitrary root or deletion IPC exists. */
export function registerStorageCenterBridge(): void {
  let plannedService: StorageCenterService | undefined;

    ipcBridge.storageCenter.getSummary.provider(getStorageCenterSummary);
    ipcBridge.storageCenter.analyzeFolder.provider(() => requestStorageAnalysis());
  ipcBridge.storageCenter.analyzeDisk.provider(({mount}) => requestDiskAnalysis(mount));
  ipcBridge.storageCenter.measureApp.provider(({id}) => requestAppMeasurement(id));
  ipcBridge.storageCenter.uninstallApp.provider(({id}) => requestAppUninstall(id));
  ipcBridge.storageCenter.emptyRecycleBin.provider(({mount}) => requestEmptyRecycleBin(mount));
  ipcBridge.storageCenter.cleanTemp.provider(() => requestTempCleanup());
  ipcBridge.storageCenter.openNativePage.provider(({ page }) => openStorageNativePage(page));
  ipcBridge.storageCenter.previewCleanup.provider(async () => {
    plannedService = serviceFor(await readPolicy());
    return plannedService.previewCleanup();
  });
  ipcBridge.storageCenter.runCleanup.provider(({ planId }) => {
    if (!plannedService) throw new Error('STORAGE_CLEANUP_PLAN_INVALID');
    return plannedService.runCleanup({ planId });
  });
  ipcBridge.storageCenter.getPolicy.provider(() => readPolicy());
  ipcBridge.storageCenter.updatePolicy.provider(async ({ policy }) => {
    const validated = validateStorageCenterPolicy(policy);
    await ProcessConfig.set(STORAGE_POLICY_KEY as never, validated as never);
    plannedService = undefined;
    return validated;
  });
}
