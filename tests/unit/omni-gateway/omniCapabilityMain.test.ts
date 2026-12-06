import { describe, expect, it, vi } from 'vitest';
import { spawn } from 'node:child_process';
vi.mock('node:child_process', async (importOriginal) => {
  const original = await importOriginal<typeof import('node:child_process')>();
  const { EventEmitter } = await import('node:events');
  return { ...original, spawn: vi.fn(() => {
    const child = Object.assign(new EventEmitter(), { pid: 123456, unref: vi.fn() });
    queueMicrotask(() => child.emit('spawn'));
    return child;
  }) };
});
vi.mock('electron', () => ({
  app: { once: vi.fn(), getPath: vi.fn(() => process.cwd()), getLocale: () => 'en-US' },
  dialog: { showMessageBox: vi.fn(async () => ({ response: 0 })), showOpenDialog: vi.fn() },
    BrowserWindow: Object.assign(vi.fn(), { getFocusedWindow: vi.fn(() => null), getAllWindows: vi.fn(() => []) }),
  globalShortcut: { isRegistered: vi.fn(() => false), register: vi.fn(() => true), unregister: vi.fn() },
  screen: { screenToDipPoint: (point: unknown) => point },
}));
vi.mock('@/process/system/windowsTelemetryProbe', async (importOriginal) => ({
  ...await importOriginal<typeof import('@/process/system/windowsTelemetryProbe')>(),
  getSharedWindowsTelemetry: vi.fn(async () => null),
}));
vi.mock('@/process/agentRuntime/agentMesh/mcp/wiring', () => ({
  getAgentOrchestratorServices: async () => ({ orchestrator: { listSessionViews: () => [], hasSession: () => false }, listTargets: async () => [] }),
  flushAgentOrchestratorServices: async () => undefined,
}));
import { BrowserWindow, dialog } from 'electron';
import { getSharedWindowsTelemetry } from '@/process/system/windowsTelemetryProbe';
import { createOmniCapabilityMainBridge } from '@/process/omni-gateway/omniCapabilityMain';
import { STORAGE_CLEANUP_TOOL } from '@/common/types/platform/storageCleanupTool';

describe('Main external capability transport', () => {
  it('uses explicit app permissions without Gateway dialogs, denies ungranted operations', async () => {
    const trust = { actorId: 'local-user', isActorActive: () => true, allowsToolTransport: async () => true };
    const bridge = createOmniCapabilityMainBridge(async () => trust);
    const session = { sessionId: 'agent-read-consent-test', rootPath: process.cwd(), issuedAt: Date.now(), lastSeenAt: Date.now(), allowDangerous: false };
    const signal = new AbortController().signal;
    let configured: boolean | undefined = true;
    const access = { configured: () => configured, toolConfigured: () => undefined };
    const call = (tool: string, input: Record<string, unknown> = {}, owner = session) => bridge.call(owner, 'agents', tool, input, () => true, signal, access);
    try {
      const before = vi.mocked(dialog.showMessageBox).mock.calls.length;
      expect((await call('agent_sessions')).isError).not.toBe(true);
      expect((await call('agent_targets')).isError).not.toBe(true);
      expect(dialog.showMessageBox).toHaveBeenCalledTimes(before);
      configured = false;
      expect((await call('agent_sessions')).content[0]).toMatchObject({text:'CAPABILITY_PERMISSION_DENIED'});
            configured = undefined;
      expect((await call('agent_sessions')).isError).toBe(true);
      expect((await call('agent_targets')).isError).toBe(true);
      expect((await call('agent_sessions',{}, {...session,sessionId:'agent-read-consent-other'})).isError).toBe(true);
      configured = true;
      expect((await call('agent_close',{sessionId:'unknown'})).content[0]).toMatchObject({text:'CAPABILITY_PERMISSION_DENIED'});
      expect(dialog.showMessageBox).toHaveBeenCalledTimes(before);
    } finally { await bridge.close(); }
  }, 20000);
  it.skipIf(process.platform !== 'win32')('connects to real desktop MCP, preserves native scope and approval', async () => {
            const trust = { actorId: 'local-user', isActorActive: vi.fn((actorId: string) => actorId === trust.actorId), allowsToolTransport: vi.fn(async () => true) };
    const bridge = createOmniCapabilityMainBridge(async () => trust);
    const session = { sessionId: 'external-transport-test', rootPath: process.cwd(), issuedAt: Date.now(), lastSeenAt: Date.now(), allowDangerous: false };
    let active = true;
    const signal = new AbortController().signal;
    try {
      const schemas = await bridge.list(session, 'desktop', () => active);
      expect(schemas.map(item => item.name)).toContain('desktop_screenshot');
      expect(schemas.map(item => item.name)).toContain('system_manager');
      expect(schemas.map(item => item.name)).not.toContain(STORAGE_CLEANUP_TOOL.name);
            const legacy = await bridge.call(session, 'desktop', 'system_manager', { operation: 'cleanup_managed' }, () => active, signal);
      expect(legacy).toMatchObject({ isError: true, content: [{ text: 'USE_CANONICAL_STORAGE_CLEANUP_TOOL' }] });
                  expect(schemas.map(item => item.name)).toContain('desktop_batch');
      expect(schemas.map(item => item.name)).toContain('desktop_request_permission');
      const configured = { configured: () => true };
      const dialogsBefore = vi.mocked(dialog.showMessageBox).mock.calls.length;
      const grant = await bridge.call(session, 'desktop', 'desktop_request_permission', {}, () => active, signal, configured);
      expect(grant.content[0]).toMatchObject({ text: '{"granted":true,"group":"desktop"}' });
      const opened = await bridge.call(session, 'desktop', 'desktop_launch_app', { app: 'calculator' }, () => active, signal, configured);
      expect(opened.isError).not.toBe(true);
      expect(opened.content[0]).toMatchObject({ text: '{"opened":"calculator","processId":123456}' });
      expect(spawn).toHaveBeenCalledTimes(1);
      expect(dialog.showMessageBox).toHaveBeenCalledTimes(dialogsBefore);
      const blockedLaunch = await bridge.call(session, 'desktop', 'desktop_launch_app', { app: 'calculator' }, () => active, signal, { configured: () => false });
      expect(blockedLaunch.content[0]).toMatchObject({ text: 'CAPABILITY_PERMISSION_DENIED' });
      expect(spawn).toHaveBeenCalledTimes(1);
      const read = await bridge.call(session, 'desktop', 'system_manager', { operation: 'processes' }, () => active, signal, configured);
      expect(read.isError).not.toBe(true);
      expect(read.content[0]).toMatchObject({ text: '{"host":null}' });
      expect(getSharedWindowsTelemetry).toHaveBeenCalledTimes(1);
      expect(dialog.showMessageBox).toHaveBeenCalledTimes(dialogsBefore);
      const blockedRead = await bridge.call(session, 'desktop', 'system_manager', { operation: 'processes' }, () => active, signal, { configured: () => false });
      expect(blockedRead.content[0]).toMatchObject({ text: 'CAPABILITY_PERMISSION_DENIED' });
      expect(getSharedWindowsTelemetry).toHaveBeenCalledTimes(1);
      const status = await bridge.call(session, 'desktop', 'desktop_session_status', {}, () => active, signal);
      expect(status.isError).not.toBe(true);
      expect(status.content[0]).toMatchObject({ type: 'text', text: '{"active":false}' });
      const refused = await bridge.call(session, 'desktop', 'desktop_click', { x: 5, y: 5, purpose: 'Test unauthorized click' }, () => active, signal, configured);
      expect(refused.isError).toBe(true);
      expect(refused.content[0]).toMatchObject({ type: 'text', text: 'DESKTOP_SESSION_NOT_AUTHORIZED' });
            // No gateway dialogs for window-scoped actions, even when the native lease rejects them.
      const capture = await bridge.call(session, 'desktop', 'desktop_screenshot', { purpose: 'Test unauthorized capture' }, () => active, signal, configured);
      expect(capture.content[0]).toMatchObject({ type: 'text', text: 'DESKTOP_SESSION_NOT_AUTHORIZED' });
            const batch = await bridge.call(session, 'desktop', 'desktop_batch', { steps: [{ kind: 'key', key: 'enter' }], screenshot: false, purpose: 'Test unauthorized batch' }, () => active, signal, configured);
      expect(batch.content[0]).toMatchObject({ type: 'text', text: 'DESKTOP_SESSION_NOT_AUTHORIZED' });
      await bridge.call(session, 'desktop', 'desktop_session_stop', {}, () => active, signal);
      expect(dialog.showMessageBox).toHaveBeenCalledTimes(dialogsBefore);
            const denied = await bridge.call(session, 'desktop', 'desktop_windows', {}, () => active, signal);
      expect(denied.isError).toBe(true);
            expect(denied.content[0]).toMatchObject({ type: 'text', text: 'CAPABILITY_PERMISSION_DENIED' });
            expect((await bridge.call(session, 'desktop', 'desktop_request_permission', {}, () => active, signal, configured)).isError).not.toBe(true);
      expect(dialog.showMessageBox).toHaveBeenCalledTimes(dialogsBefore);
      const rememberedCount = vi.mocked(dialog.showMessageBox).mock.calls.length;
      expect((await bridge.call(session, 'desktop', 'desktop_windows', {}, () => active, signal, configured)).isError).not.toBe(true);
      expect(dialog.showMessageBox).toHaveBeenCalledTimes(rememberedCount);
      const otherSession = { ...session, sessionId: 'other-external-transport-test' };
      expect((await bridge.call(otherSession, 'desktop', 'desktop_windows', {}, () => active, signal)).isError).toBe(true);
      await bridge.call(session, 'desktop', 'desktop_session_stop', {}, () => active, signal);
      expect((await bridge.call(session, 'desktop', 'desktop_request_permission', {}, () => active, signal, configured)).isError).not.toBe(true);
      expect((await bridge.call(session, 'desktop', 'desktop_request_permission', {}, () => active, signal, { configured: () => false })).isError).toBe(true);
            trust.actorId = 'other-account';
      await expect(bridge.list(session, 'desktop', () => active)).rejects.toThrow('CAPABILITY_ACTOR_CHANGED');
      trust.actorId = 'local-user';
      active = false;
      await expect(bridge.list(session, 'desktop', () => active)).rejects.toThrow('CAPABILITY_ACCESS_DENIED');
    } finally { await bridge.close(); }
  }, 20000);
});
