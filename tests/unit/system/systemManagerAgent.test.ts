import { describe, expect, it, vi } from 'vitest';
import { createSystemManagerHandler } from '@process/system/systemManagerAgent';
import type { SystemManagerAgentDeps } from '@process/system/systemManagerAgent';
const setup = () => {
  const deps: SystemManagerAgentDeps = {
    approveRead: vi.fn().mockResolvedValue(true),
    getSnapshot: vi.fn().mockReturnValue(null),
    getTelemetry: vi.fn().mockResolvedValue({ source: 'windows-cim', sampledAt: 1, processes: [
      { pid: 100, name: 'Alpha', cpuPercent: 10, memoryMB: 200 },
      { pid: 101, name: 'Beta', cpuPercent: 20, memoryMB: 300 },
    ], disk: null, network: null, gpuEnginePeakPercent: null, processLimitReached: false }),
    getStorage: vi.fn().mockResolvedValue({ totalBytes: 10, categories: [],
      host: { sampledAt: 1, disks: [], apps: [{ name: 'Alpha' }, { name: 'Beta' }], appsPartial: false, source: 'windows-registry-cim' } }),
    getCleanupEstimate: vi.fn().mockResolvedValue({ reclaimableBytes: 10, candidateCount: 1 }),
    controlProcess: vi.fn().mockResolvedValue({ ok: false, code: 'protected', affected: 0 }),
  };
  return { deps, handler: createSystemManagerHandler(deps) };
};
const body = (r: { content: { text: string }[] }) => JSON.parse(r.content[0].text);
describe('System manager agent', () => {
  it('does not read private machine data without approval', async () => {
    const { deps, handler } = setup();
    vi.mocked(deps.approveRead).mockResolvedValue(false);
    expect((await handler({ operation: 'status' })).isError).toBe(true);
    expect(deps.getTelemetry).not.toHaveBeenCalled();
    expect(deps.getSnapshot).not.toHaveBeenCalled();
    expect((await handler({ operation: 'storage' })).isError).toBe(true);
    expect(deps.getStorage).not.toHaveBeenCalled();
  });
  it('returns paginated live processes sorted by CPU and searchable by PID', async () => {
    const { handler } = setup();
    expect(body(await handler({ operation: 'processes', limit: 1 })).host.processes[0].pid).toBe(101);
    expect(body(await handler({ operation: 'processes', query: '100' })).host.processes[0].pid).toBe(100);
    expect(body(await handler({ operation: 'storage', query: 'Beta' })).host.apps).toEqual([{ name: 'Beta' }]);
  });
  it('uses the protected process authority and reports rejection', async () => {
    const { deps, handler } = setup();
    expect((await handler({ operation: 'control_process', pid: 123 })).isError).toBe(true);
    expect(deps.controlProcess).not.toHaveBeenCalled();
    expect((await handler({ operation: 'control_process', pid: 123, action: 'endTree' })).isError).toBe(true);
    expect(deps.controlProcess).toHaveBeenCalledWith({ pid: 123, action: 'endTree' });
  });
    it('gates extended storage operations and delegates only known operations', async () => {
    const { deps, handler } = setup();
    deps.analyzeStorage = vi.fn().mockResolvedValue(null);
    deps.cleanManagedStorage = vi.fn().mockResolvedValue({ state:'cancelled' });
    deps.openStoragePage = vi.fn().mockResolvedValue(true);
    vi.mocked(deps.approveRead).mockResolvedValue(false);
    expect((await handler({operation:'storage_analyze'})).isError).toBe(true);
    expect(deps.analyzeStorage).not.toHaveBeenCalled();
    expect((await handler({operation:'cleanup_managed'})).isError).toBe(true);
    expect(deps.cleanManagedStorage).not.toHaveBeenCalled();
    vi.mocked(deps.approveRead).mockResolvedValue(true);
    expect(body(await handler({operation:'storage_analyze'}))).toEqual({state:'cancelled'});
    expect(body(await handler({operation:'cleanup_managed'}))).toEqual({state:'cancelled'});
    expect(body(await handler({operation:'storage_open_settings',page:'apps'}))).toEqual({opened:true});
    expect(deps.openStoragePage).toHaveBeenCalledWith('apps');
  });
    it('validates and gates native storage operations',async()=>{
    const {deps,handler}=setup();
    deps.uninstallApp=vi.fn().mockResolvedValue({state:'cancelled'});
    deps.emptyRecycleBin=vi.fn().mockResolvedValue({state:'cancelled'});
    const appId='a'.repeat(64);
    vi.mocked(deps.approveRead).mockResolvedValue(false);
    expect((await handler({operation:'storage_uninstall_app',appId})).isError).toBe(true);
    expect(deps.uninstallApp).not.toHaveBeenCalled();
    vi.mocked(deps.approveRead).mockResolvedValue(true);
    expect((await handler({operation:'storage_uninstall_app',appId:'invalid'})).isError).toBe(true);
    expect(body(await handler({operation:'storage_uninstall_app',appId}))).toEqual({state:'cancelled'});
    expect(deps.uninstallApp).toHaveBeenCalledWith(appId);
    expect(body(await handler({operation:'storage_empty_recycle_bin',mount:'C:'}))).toEqual({state:'cancelled'});
  });
  it('previews cleanup without exposing file paths or performing removal', async () => {
    const { deps, handler } = setup();
    expect(body(await handler({ operation: 'cleanup_preview' }))).toEqual({ reclaimableBytes: 10, candidateCount: 1 });
    expect(deps.controlProcess).not.toHaveBeenCalled();
  });
});
