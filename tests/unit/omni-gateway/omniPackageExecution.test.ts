import { describe, expect, it, vi } from 'vitest';
import type { IMcpServer } from '@/common/config/storage';
import type { ConnectorToolGate } from '@/process/connectors/gate';
import { createPackageToolExecutor } from '@/process/omni-gateway/omniPackageExecution';
import { packageCatalogPermission, packageExecutionPermission } from '@/common/types/platform/packageToolExposure';

const setup = () => {
  const entry: IMcpServer = {
    id: 'pkgconn:docs:main', name: 'Docs', enabled: true, created_at: 1, updated_at: 1, original_json: '{}',
    extension: { name: 'package:docs', version: '1.0.0' },
    transport: { type: 'stdio', command: 'fixture' }, tools: [{ name: 'search' }],
  };
  let entries = [entry];
  const perms: Record<string, boolean> = {};
  const facts = { packageId: 'docs', connectionId: 'main', tool: 'search', classificationSource: 'manifest', toolClass: 'read' };
  const gate = {
    index: { resolve: vi.fn(async () => facts) }, beginRun: vi.fn(), endRun: vi.fn(),
    evaluate: vi.fn(async () => ({ action: 'none' })),
  } as unknown as ConnectorToolGate;
  const conn = {
    list: vi.fn(async () => [{ name: 'search', inputSchema: { type: 'object' as const } }]),
    call: vi.fn(async () => ({ content: [{ type: 'text' as const, text: 'found fixture-private-value' }] })),
    close: vi.fn(async () => undefined), secrets: ['fixture-private-value'],
  };
  const connect = vi.fn(async () => conn);
    let installed=true;
  const execute = createPackageToolExecutor({ list: async () => entries, gate: () => gate, connect,
    availability:async id=>({state:installed?'ready':'not-installed',packageId:id}) });
  const approve = vi.fn(async () => true);
  const request = { registryId: entry.id, tool: 'search', input: {}, sessionId: 's',
    active: () => true, signal: new AbortController().signal, permission: (name: string) => perms[name], approve };
  const enable = () => { perms[packageCatalogPermission(entry.id)] = true; perms[packageExecutionPermission(entry)] = true; };
  return { entry, perms, facts, gate, conn, connect, execute, approve, request, enable,
        setInstalled:(value:boolean)=>{installed=value;},replace: (next: IMcpServer[]) => { entries = next; } };
};
describe('version-bound package tool execution', () => {
    it('refuses stale third-party registry entries after uninstall without launching a connector',async()=>{
    const f=setup();f.enable();
    f.setInstalled(false);
    expect(JSON.stringify(await f.execute(f.request))).toContain('PACKAGE_NOT_INSTALLED');
    expect(f.connect).not.toHaveBeenCalled();
    f.setInstalled(true);
    expect((await f.execute(f.request)).isError).not.toBe(true);
    f.setInstalled(false);
    expect(JSON.stringify(await f.execute(f.request))).toContain('PACKAGE_NOT_INSTALLED');
    expect(f.connect).toHaveBeenCalledTimes(1);
  });
  it('rechecks package installation after approval',async()=>{
    const f=setup();f.enable();
    f.approve.mockImplementationOnce(async()=>{f.setInstalled(false);return true;});
    expect(JSON.stringify(await f.execute(f.request))).toContain('PACKAGE_NOT_INSTALLED');
    expect(f.connect).not.toHaveBeenCalled();
  });
  it('requires distinct discovery and execution consent before connecting', async () => {
    const f = setup();
    f.perms[packageCatalogPermission(f.entry.id)] = true;
    await expect(f.execute(f.request)).rejects.toThrow('PACKAGE_TOOL_DENIED');
    expect(f.connect).not.toHaveBeenCalled();
    f.enable();
    expect(await f.execute(f.request)).toEqual({ content: [{ type: 'text', text: 'found [redacted]' }] });
    expect(f.approve).toHaveBeenCalledOnce();
    expect(f.conn.close).toHaveBeenCalledOnce();
  });
    it('returns the live schema after approval without executing the tool', async () => {
    const f = setup(); f.enable();
    const result = await f.execute({ ...f.request, operation: 'describe' });
    expect(result.content).toEqual([{ type: 'text', text: JSON.stringify({ name: 'search', inputSchema: { type: 'object' } }) }]);
    expect(f.conn.call).not.toHaveBeenCalled();
    expect(f.conn.close).toHaveBeenCalledOnce();
  });
  it('rejects version changes and revoked permissions after the local dialog', async () => {
    const f = setup(); f.enable();
    f.approve.mockImplementationOnce(async () => {
      f.replace([{ ...f.entry, extension: { name: 'package:docs', version: '2.0.0' } }]);
      return true;
    });
    await expect(f.execute(f.request)).rejects.toThrow('PACKAGE_TOOL_DENIED');
    expect(f.connect).not.toHaveBeenCalled();
    f.replace([f.entry]);
    f.approve.mockImplementationOnce(async () => { f.perms[packageExecutionPermission(f.entry)] = false; return true; });
    await expect(f.execute(f.request)).rejects.toThrow('PACKAGE_TOOL_DENIED');
    expect(f.connect).not.toHaveBeenCalled();
  });
    it('rejects ambiguous server names including case-folded names used by secret resolution', async () => {
    const f = setup(); f.enable();
    f.replace([f.entry, { ...f.entry, id: 'pkgconn:other:main', name: 'docs' }]);
    await expect(f.execute(f.request)).rejects.toThrow('PACKAGE_TOOL_DENIED');
    expect(f.connect).not.toHaveBeenCalled();
  });
  it('rejects unclassified or mutating tools before launch', async () => {
    const f = setup(); f.enable();
    f.facts.toolClass = 'write';
    await expect(f.execute(f.request)).rejects.toThrow('PACKAGE_TOOL_DENIED');
    f.facts.toolClass = 'read'; f.facts.classificationSource = 'default';
    await expect(f.execute(f.request)).rejects.toThrow('PACKAGE_TOOL_DENIED');
    expect(f.connect).not.toHaveBeenCalled();
  });
  it('checks live registry before dispatch and discards output after revocation', async () => {
    const f = setup(); f.enable();
    f.conn.call.mockImplementationOnce(async () => {
      f.perms[packageExecutionPermission(f.entry)] = false;
      return { content: [{ type: 'text', text: 'private output' }] };
    });
    await expect(f.execute(f.request)).rejects.toThrow('PACKAGE_TOOL_DENIED');
    expect(f.conn.close).toHaveBeenCalledOnce();
  });
});
