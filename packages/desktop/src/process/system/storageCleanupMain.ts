import type { StorageCleanupExecutor } from './storageCleanupTool';

/** One Main-owned dispatcher for both MCP transports and legacy system_manager aliases. */
let busy = false;
export const requestStorageCleanup: StorageCleanupExecutor = async (scope, isActive) => {
  if (!isActive()) return { state: 'cancelled' };
  if (busy) return { state: 'busy' };
  busy = true;
  try {
    if (scope === 'managed-cache') {
      const { requestAgentManagedCleanup } = await import('./storageCenterBridge');
      return await requestAgentManagedCleanup(isActive);
    }
    const native = await import('./storageNativeActions');
    if (!isActive()) return { state: 'cancelled' };
    return scope === 'project-builds' ? await native.requestProjectBuildCleanup(isActive) : await native.requestTempCleanup(isActive);
  } finally {
    busy = false;
  }
};
