import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import type { ProcessControlRequest, ProcessControlResult, SystemSnapshot, HostTelemetry } from './systemInfoTypes';
import type { StorageCenterSummary, StorageAnalysisReport, StorageNativePage } from '@/common/types/platform/storageCenter';

export type SystemManagerAgentDeps = {
  approveRead: () => Promise<boolean>;
  getSnapshot: () => SystemSnapshot | null;
  getTelemetry: () => Promise<HostTelemetry | null>;
  getStorage: () => Promise<StorageCenterSummary>;
  getCleanupEstimate: () => Promise<{ reclaimableBytes: number; candidateCount: number }>;
    controlProcess: (request: ProcessControlRequest) => Promise<ProcessControlResult>;
  analyzeStorage?: () => Promise<StorageAnalysisReport | null>;
  cleanManagedStorage?: () => Promise<unknown>;
    openStoragePage?: (page: StorageNativePage) => Promise<boolean>;
  diskAnalysis?: (mount:string)=>Promise<unknown>;
  measureApp?: (id:string)=>Promise<unknown>;
  uninstallApp?: (id:string)=>Promise<unknown>;
  emptyRecycleBin?: (mount:string)=>Promise<unknown>;
    cleanTemp?: ()=>Promise<unknown>;
  cleanProjectBuilds?: () => Promise<unknown>;
};

const schema = {
  operation: z.enum(['status', 'processes', 'storage', 'cleanup_preview', 'control_process', 'storage_analyze', 'cleanup_managed', 'storage_open_settings', 'storage_analyze_disk', 'storage_measure_app', 'storage_uninstall_app', 'storage_empty_recycle_bin', 'storage_clean_temp', 'cleanup_project_builds']),
  mount: z.string().regex(/^[A-Z]:$/).optional(),
  appId: z.string().regex(/^[a-f0-9]{64}$/).optional(),
  page: z.enum(['storage','apps','temporary','recycle']).optional(),
  pid: z.number().int().min(5).max(2147483647).optional(),
  action: z.enum(['end', 'endTree', 'high', 'aboveNormal', 'normal', 'belowNormal', 'low']).optional(),
  query: z.string().max(240).optional(),
  offset: z.number().int().min(0).max(2048).optional(),
  limit: z.number().int().min(1).max(100).optional(),
};
const inputSchema = z.object(schema);
type Input = z.infer<typeof inputSchema>;
const text = (value: unknown, isError = false) => ({ content: [{ type: 'text' as const, text: JSON.stringify(value) }], ...(isError ? { isError: true } : {}) });

export function createSystemManagerHandler(deps: SystemManagerAgentDeps) {
  let pending = false;
  return async (raw: Input) => {
    const input = inputSchema.safeParse(raw);
    if (!input.success) return text({ error: 'INVALID_REQUEST' }, true);
    const { operation, pid, action, query, offset = 0, limit = 50 } = input.data;
    if (pending) return text({ error: 'SYSTEM_MANAGER_BUSY' }, true);
    pending = true;
    try {
      if (operation === 'control_process') {
        if (!pid || !action) return text({ error: 'PID_AND_ACTION_REQUIRED' }, true);
        const result = await deps.controlProcess({ pid, action });
        return text(result, !result.ok);
      }
      if (!(await deps.approveRead())) return text({ error: 'SYSTEM_READ_NOT_APPROVED' }, true);
            if (operation === 'cleanup_preview') return text(await deps.getCleanupEstimate());
      if (operation === 'storage_analyze') {
        if (!deps.analyzeStorage) return text({ error: 'UNSUPPORTED' }, true);
        return text(await deps.analyzeStorage() ?? { state: 'cancelled' });
      }
      if (operation === 'cleanup_managed') {
        if (!deps.cleanManagedStorage) return text({ error: 'UNSUPPORTED' }, true);
        return text(await deps.cleanManagedStorage());
      }
      if (operation === 'storage_open_settings') {
        if (!deps.openStoragePage || !input.data.page) return text({ error: 'PAGE_REQUIRED_OR_UNSUPPORTED' }, true);
        return text({ opened: await deps.openStoragePage(input.data.page) });
      }
            if (operation === 'storage_analyze_disk' || operation === 'storage_empty_recycle_bin') {
        const fn = operation === 'storage_analyze_disk' ? deps.diskAnalysis : deps.emptyRecycleBin;
        if (!fn || !input.data.mount) return text({error:'DRIVE_REQUIRED_OR_UNSUPPORTED'},true);
        return text(await fn(input.data.mount) ?? {state:'cancelled'});
      }
      if (operation === 'storage_measure_app' || operation === 'storage_uninstall_app') {
        const fn = operation === 'storage_measure_app' ? deps.measureApp : deps.uninstallApp;
        if (!fn || !input.data.appId) return text({error:'APP_ID_REQUIRED_OR_UNSUPPORTED'},true);
        return text(await fn(input.data.appId) ?? {state:'cancelled'});
      }
            if (operation === 'cleanup_project_builds') return deps.cleanProjectBuilds ? text(await deps.cleanProjectBuilds()) : text({error:'UNSUPPORTED'},true);
      if (operation === 'storage_clean_temp') return deps.cleanTemp ? text(await deps.cleanTemp()) : text({error:'UNSUPPORTED'},true);
      const matches = (name: string) => !query || name.toLowerCase().includes(query.toLowerCase());
      if (operation === 'storage') {
        const { host, ...managed } = await deps.getStorage();
        const apps = host?.apps?.filter(app => matches(app.name)) ?? null;
        return text({ managed, host: host ? { ...host, apps: apps?.slice(offset, offset + limit) ?? null,
          matchedApps: apps?.length ?? null, offset, limit } : null });
      }
      const telemetry = await deps.getTelemetry();
      const processes = telemetry?.processes?.filter(p => matches(p.name) || String(p.pid) === query)
        .sort((a, b) => (b.cpuPercent ?? -1) - (a.cpuPercent ?? -1)) ?? null;
      const host = telemetry ? { ...telemetry, processes: processes?.slice(offset, offset + limit) ?? null,
        matchedProcesses: processes?.length ?? null, offset, limit } : null;
      if (operation === 'processes') return text({ host });
      const snapshot = deps.getSnapshot();
      return text({ snapshot, host, ageMs: snapshot ? Math.max(0, Date.now() - snapshot.live.sampledAt) : null });
    } catch {
      return text({ error: 'SYSTEM_MANAGER_UNAVAILABLE' }, true);
    } finally { pending = false; }
  };
}

export function registerSystemManagerAgentTool(server: McpServer, deps: SystemManagerAgentDeps): void {
  server.tool('system_manager',
    'Read live machine metrics, Windows process inventory, disk capacity and installed application estimated sizes; preview or request confirmed Tomny-managed cleanup; analyze a user-selected folder (categories, large files, SHA-256 duplicate candidates); open Windows storage/app settings; or request a process action. Analyze a fixed drive, measure a registered app install directory, request confirmed MSI/MSIX uninstall, empty a selected drive Recycle Bin or move old user .tmp files to Recycle Bin. Use appId from storage inventory, mount like C:. For cleanup_project_builds, the user selects a Git repository locally and approves an exact preview of ignored old Tomny release outputs only. No arbitrary commands or path input; destructive actions require native approval. Reads require user authorization; process mutations always use native confirmation and protected-process checks. Data may be unavailable. Inventory is paginated. Never treat estimated app sizes as measured disk usage.',
    schema, createSystemManagerHandler(deps));
}
