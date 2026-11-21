import type { IpcMainInvokeEvent } from 'electron';
import { describe, expect, it, vi } from 'vitest';
import { CONNECTOR_CHANNELS } from '@/common/packages/adapter/connectorSetup';
import { registerConnectorBridge } from '@process/connectors/connectorBridge';
import { createConnectorConsentStore } from '@process/connectors/consent';
import { createConnectorToolGate } from '@process/connectors/gate';
import { createToolAnnotationCache } from '@process/connectors/toolClass';
import { createConnectorToolIndex } from '@process/connectors/toolIndex';

/**
 * Contract of the connector IPC: sender check, strict bounded payloads, stable error codes, and the end-to-end effect
 * of the per-chat switch on the gate. Fake ipcMain and fake setup; no Electron, no Blender, no network.
 */

type Handler = (event: IpcMainInvokeEvent, payload?: unknown) => Promise<unknown>;

const PACKAGE_ID = 'com.tomni.connector.blender';
const CONNECTOR_KEY = `${PACKAGE_ID}:blender-mcp`;

const rig = (options: { trusted?: boolean } = {}) => {
  const handlers = new Map<string, Handler>();
  const removed: string[] = [];
  const store = createConnectorConsentStore();
  const gate = createConnectorToolGate(
    createConnectorToolIndex({
      catalogServers: async () => [{ id: `pkgconn:${PACKAGE_ID}:blender-mcp`, name: 'MCP for Blender' }],
      enabledMcp: async () => [
        {
          packageId: PACKAGE_ID,
          key: 'mcp:blender-mcp',
          trust: 'signed-store' as const,
          connection: {
            kind: 'mcp',
            id: 'blender-mcp',
            title: 'MCP for Blender',
            command: 'uvx',
            args: ['mcp-for-blender@2.2.4'],
            toolClasses: { execute_blender_code: 'code-execution', get_scene_info: 'read' },
            connector: { category: 'connector' },
          } as never,
        },
        {
          packageId: 'com.other.plain',
          key: 'mcp:plain',
          trust: 'signed-store' as const,
          connection: { kind: 'mcp', id: 'plain', title: 'Plain', command: 'npx', args: ['-y', 'x'] } as never,
        },
        {
          packageId: 'com.other.readonly',
          key: 'mcp:ro',
          trust: 'signed-store' as const,
          connection: {
            kind: 'mcp',
            id: 'ro',
            title: 'Read only',
            command: 'npx',
            args: ['-y', 'x@1.0.0'],
            toolClasses: { list: 'read' },
            connector: { category: 'connector' },
          } as never,
        },
      ],
      annotations: createToolAnnotationCache(),
    }),
    store
  );
  const setup = {
    status: vi.fn(async (_packageId: string, connectionId: string, _options: { probe: boolean }) =>
      connectionId === 'blender-mcp'
        ? ({ packageId: PACKAGE_ID, connectionId, title: 'MCP for Blender', steps: [] } as never)
        : connectionId === 'plain'
          ? ('not-connector' as const)
          : ('not-found' as const)
    ),
    addonPath: vi.fn(async (_packageId: string, connectionId: string) =>
      connectionId === 'blender-mcp' ? 'C:\\pkg\\source\\addon\\blender_mcp.py' : undefined
    ),
  };
  const reveal = vi.fn();
  const connect = {
    check: vi.fn(async (_packageId: string, connectionId: string) =>
      connectionId === 'blender-mcp'
        ? ({ planId: 'plan-12345678', packageId: PACKAGE_ID, connectionId, blockers: [] } as never)
        : connectionId === 'plain'
          ? ('not-connector' as const)
          : ('not-found' as const)
    ),
    start: vi.fn(
      async (
        _packageId: string,
        connectionId: string,
        planId: string
      ): Promise<
        { ok: true; runId: string } | { ok: false; error: 'not-found' | 'not-connector' | 'plan-expired' | 'busy' }
      > =>
        planId === 'plan-12345678' && connectionId === 'blender-mcp'
          ? { ok: true, runId: 'run-12345678' }
          : planId === 'busy-plan-1'
            ? { ok: false, error: 'busy' }
            : planId === 'gone-plan-1'
              ? { ok: false, error: 'not-found' }
              : planId === 'plain-plan-1'
                ? { ok: false, error: 'not-connector' }
                : { ok: false, error: 'plan-expired' }
    ),
    progress: vi.fn((runId: string) =>
      runId === 'run-12345678' ? ({ runId, status: 'running', steps: [] } as never) : undefined
    ),
    cancel: vi.fn((runId: string) => runId === 'run-12345678'),
  };
  const dispose = registerConnectorBridge({
    ipcMain: {
      handle: (channel: string, handler: Handler) => void handlers.set(channel, handler),
      removeHandler: (channel: string) => void removed.push(channel),
    } as never,
    verifySender: () => options.trusted !== false,
    setup: setup as never,
    connect,
    gate,
    reveal,
  });
  const call = (channel: string, payload?: unknown): Promise<unknown> => {
    const handler = handlers.get(channel);
    if (!handler) throw new Error(`no handler for ${channel}`);
    return handler({} as IpcMainInvokeEvent, payload);
  };
  return { call, setup, reveal, dispose, removed, gate, store, handlers, connect };
};

const ids = { packageId: PACKAGE_ID, connectionId: 'blender-mcp' };

describe('connector IPC contract', () => {
  it('registers exactly the declared channels and removes them on dispose', () => {
    const { handlers, dispose, removed } = rig();
    expect([...handlers.keys()].toSorted()).toEqual(Object.values(CONNECTOR_CHANNELS).toSorted());
    dispose();
    expect(removed.toSorted()).toEqual(Object.values(CONNECTOR_CHANNELS).toSorted());
  });

  it('refuses every channel from an untrusted sender and after dispose, touching nothing', async () => {
    const untrusted = rig({ trusted: false });
    for (const channel of Object.values(CONNECTOR_CHANNELS)) {
      expect(await untrusted.call(channel, { ...ids, conversationId: 'c1', allowed: true })).toEqual({
        ok: false,
        error: 'DENIED',
      });
    }
    expect(untrusted.setup.status).not.toHaveBeenCalled();
    expect(untrusted.reveal).not.toHaveBeenCalled();
    for (const name of ['check', 'start', 'progress', 'cancel'] as const) {
      expect(untrusted.connect[name], name).not.toHaveBeenCalled();
    }
    expect(untrusted.store.sessionCodeExecution('c1', CONNECTOR_KEY)).toBe(false);

    const closed = rig();
    closed.dispose();
    expect(await closed.call(CONNECTOR_CHANNELS.list)).toEqual({ ok: false, error: 'DENIED' });
  });

  it('rejects malformed, unknown-field, oversized and path-like payloads with INVALID_REQUEST', async () => {
    const { call, setup, reveal } = rig();
    const bad: Array<[string, unknown]> = [
      [CONNECTOR_CHANNELS.status, undefined],
      [CONNECTOR_CHANNELS.status, null],
      [CONNECTOR_CHANNELS.status, 'blender'],
      [CONNECTOR_CHANNELS.status, { ...ids, extra: 1 }],
      [CONNECTOR_CHANNELS.status, { ...ids, probe: 'yes' }],
      [CONNECTOR_CHANNELS.status, { packageId: '../x', connectionId: 'blender-mcp' }],
      [CONNECTOR_CHANNELS.status, { packageId: PACKAGE_ID, connectionId: 'C:\\evil.exe' }],
      [CONNECTOR_CHANNELS.status, { packageId: 'A'.repeat(10), connectionId: 'x' }],
      [CONNECTOR_CHANNELS.status, { packageId: 'a'.repeat(129), connectionId: 'x' }],
      [CONNECTOR_CHANNELS.revealAddon, { ...ids, path: 'C:\\Windows\\system32\\cmd.exe' }],
      [CONNECTOR_CHANNELS.setSessionScripts, { ...ids, conversationId: 'c1' }],
      [CONNECTOR_CHANNELS.setSessionScripts, { ...ids, conversationId: 'c1', allowed: 'true' }],
      [CONNECTOR_CHANNELS.setSessionScripts, { ...ids, conversationId: '', allowed: true }],
      [CONNECTOR_CHANNELS.setSessionScripts, { ...ids, conversationId: 'x'.repeat(129), allowed: true }],
      [CONNECTOR_CHANNELS.setSessionScripts, { ...ids, conversationId: 'a b', allowed: true }],
      [CONNECTOR_CHANNELS.getSessionScripts, { ...ids }],
      [CONNECTOR_CHANNELS.connectCheck, undefined],
      [CONNECTOR_CHANNELS.connectCheck, { ...ids, probe: true }],
      [CONNECTOR_CHANNELS.connectCheck, { packageId: '../x', connectionId: 'blender-mcp' }],
      [CONNECTOR_CHANNELS.connectStart, { ...ids }],
      [CONNECTOR_CHANNELS.connectStart, { ...ids, planId: 'short' }],
      [CONNECTOR_CHANNELS.connectStart, { ...ids, planId: 'x'.repeat(65) }],
      [CONNECTOR_CHANNELS.connectStart, { ...ids, planId: 'plan 12345678' }],
      [CONNECTOR_CHANNELS.connectStart, { ...ids, planId: 'plan-12345678', command: 'calc.exe' }],
      [CONNECTOR_CHANNELS.connectStart, { ...ids, planId: 'plan-12345678', confirmed: true, port: 80 }],
      [CONNECTOR_CHANNELS.connectProgress, { runId: '../run' }],
      [CONNECTOR_CHANNELS.connectProgress, { runId: 'run-12345678', extra: 1 }],
      [CONNECTOR_CHANNELS.connectCancel, undefined],
      [CONNECTOR_CHANNELS.connectCancel, { runId: 7 }],
    ];
    for (const [channel, payload] of bad) {
      expect(await call(channel, payload), `${channel} ${JSON.stringify(payload)}`).toEqual({
        ok: false,
        error: 'INVALID_REQUEST',
      });
    }
    expect(await call(CONNECTOR_CHANNELS.list, { unexpected: true })).toEqual({ ok: false, error: 'INVALID_REQUEST' });
    expect(setup.status).not.toHaveBeenCalled();
    expect(reveal).not.toHaveBeenCalled();
  });

  it('connect flow: check, start with a plan id, follow and cancel, with stable error codes', async () => {
    const { call, connect } = rig();
    expect(await call(CONNECTOR_CHANNELS.connectCheck, ids)).toMatchObject({
      ok: true,
      data: { planId: 'plan-12345678' },
    });
    expect(await call(CONNECTOR_CHANNELS.connectCheck, { ...ids, connectionId: 'plain' })).toEqual({
      ok: false,
      error: 'NOT_CONNECTOR',
    });
    expect(await call(CONNECTOR_CHANNELS.connectCheck, { ...ids, connectionId: 'zzz' })).toEqual({
      ok: false,
      error: 'NOT_FOUND',
    });

    expect(await call(CONNECTOR_CHANNELS.connectStart, { ...ids, planId: 'plan-12345678' })).toEqual({
      ok: true,
      data: { runId: 'run-12345678' },
    });
    expect(connect.start).toHaveBeenCalledWith(PACKAGE_ID, 'blender-mcp', 'plan-12345678');
    const refusals: Array<[string, string]> = [
      ['unknown-plan-1', 'PLAN_EXPIRED'],
      ['busy-plan-1', 'BUSY'],
      ['gone-plan-1', 'NOT_FOUND'],
      ['plain-plan-1', 'NOT_CONNECTOR'],
    ];
    for (const [planId, error] of refusals) {
      expect(await call(CONNECTOR_CHANNELS.connectStart, { ...ids, planId })).toEqual({ ok: false, error });
    }

    expect(await call(CONNECTOR_CHANNELS.connectProgress, { runId: 'run-12345678' })).toMatchObject({
      ok: true,
      data: { status: 'running' },
    });
    expect(await call(CONNECTOR_CHANNELS.connectProgress, { runId: 'run-unknown1' })).toEqual({
      ok: false,
      error: 'RUN_NOT_FOUND',
    });
    expect(await call(CONNECTOR_CHANNELS.connectCancel, { runId: 'run-12345678' })).toEqual({ ok: true, data: null });
    expect(await call(CONNECTOR_CHANNELS.connectCancel, { runId: 'run-unknown1' })).toEqual({
      ok: false,
      error: 'RUN_NOT_FOUND',
    });
  });

  it('a connect flow that throws answers FAILED and leaks nothing', async () => {
    const { call, connect } = rig();
    connect.check.mockRejectedValueOnce(new Error('C:\\secret\\path exploded'));
    expect(await call(CONNECTOR_CHANNELS.connectCheck, ids)).toEqual({ ok: false, error: 'FAILED' });
  });

  it('lists only connectors, with whether they have a code tool', async () => {
    const { call } = rig();
    expect(await call(CONNECTOR_CHANNELS.list)).toEqual({
      ok: true,
      data: [
        { packageId: PACKAGE_ID, connectionId: 'blender-mcp', title: 'MCP for Blender', hasCodeExecution: true },
        { packageId: 'com.other.readonly', connectionId: 'ro', title: 'Read only', hasCodeExecution: false },
      ],
    });
  });

  it('answers status with stable codes and passes the probe flag as a boolean only', async () => {
    const { call, setup } = rig();
    expect(await call(CONNECTOR_CHANNELS.status, { ...ids, probe: true })).toMatchObject({
      ok: true,
      data: { connectionId: 'blender-mcp' },
    });
    expect(setup.status).toHaveBeenCalledWith(PACKAGE_ID, 'blender-mcp', { probe: true });
    expect(await call(CONNECTOR_CHANNELS.status, { packageId: PACKAGE_ID, connectionId: 'plain' })).toEqual({
      ok: false,
      error: 'NOT_CONNECTOR',
    });
    expect(await call(CONNECTOR_CHANNELS.status, { packageId: PACKAGE_ID, connectionId: 'ghost' })).toEqual({
      ok: false,
      error: 'NOT_FOUND',
    });
  });

  it('turns an unexpected failure into FAILED without leaking its message', async () => {
    const { call, setup } = rig();
    setup.status.mockRejectedValueOnce(new Error('secret path C:\\Users\\me\\token.txt'));
    expect(await call(CONNECTOR_CHANNELS.status, ids)).toEqual({ ok: false, error: 'FAILED' });
  });

  it('reveals the Main-derived add-on path only, never one the renderer names', async () => {
    const { call, reveal } = rig();
    expect(await call(CONNECTOR_CHANNELS.revealAddon, ids)).toEqual({ ok: true, data: null });
    expect(reveal).toHaveBeenCalledWith('C:\\pkg\\source\\addon\\blender_mcp.py');
    expect(await call(CONNECTOR_CHANNELS.revealAddon, { packageId: PACKAGE_ID, connectionId: 'plain' })).toEqual({
      ok: false,
      error: 'NOT_FOUND',
    });
    expect(reveal).toHaveBeenCalledTimes(1);
  });

  it('lets the switch be set only for an enabled connector that declares a code tool', async () => {
    const { call, store } = rig();
    const set = (extra: Record<string, unknown>) =>
      call(CONNECTOR_CHANNELS.setSessionScripts, { conversationId: 'c1', allowed: true, ...ids, ...extra });
    expect(await set({})).toEqual({ ok: true, data: { allowed: true } });
    expect(store.sessionCodeExecution('c1', CONNECTOR_KEY)).toBe(true);
    expect(await set({ packageId: 'com.other.readonly', connectionId: 'ro' })).toEqual({
      ok: false,
      error: 'NOT_AVAILABLE',
    });
    expect(await set({ packageId: 'com.other.ghost', connectionId: 'x' })).toEqual({ ok: false, error: 'NOT_ENABLED' });
    expect(store.sessionCodeExecution('c1', 'com.other.readonly:ro')).toBe(false);
  });

  it('keeps the switch per conversation and reads it back', async () => {
    const { call } = rig();
    await call(CONNECTOR_CHANNELS.setSessionScripts, { conversationId: 'c1', allowed: true, ...ids });
    expect(await call(CONNECTOR_CHANNELS.getSessionScripts, { conversationId: 'c1', ...ids })).toEqual({
      ok: true,
      data: { allowed: true },
    });
    expect(await call(CONNECTOR_CHANNELS.getSessionScripts, { conversationId: 'c2', ...ids })).toEqual({
      ok: true,
      data: { allowed: false },
    });
    await call(CONNECTOR_CHANNELS.setSessionScripts, { conversationId: 'c1', allowed: false, ...ids });
    expect(await call(CONNECTOR_CHANNELS.getSessionScripts, { conversationId: 'c1', ...ids })).toEqual({
      ok: true,
      data: { allowed: false },
    });
  });

  it('end to end: the switch set over IPC changes what the gate does, for that chat only, and not in automation', async () => {
    const { call, gate, store } = rig();
    const tool = 'mcp__MCP_for_Blender__execute_blender_code';
    gate.beginRun('r1', { conversationId: 'c1' });
    gate.beginRun('r2', { conversationId: 'c2' });
    expect(await gate.evaluate({ requestId: 'r1', tool, input: { code: 'x' } })).toMatchObject({ action: 'deny' });

    await call(CONNECTOR_CHANNELS.setSessionScripts, { conversationId: 'c1', allowed: true, ...ids });
    expect(await gate.evaluate({ requestId: 'r1', tool, input: { code: 'x' } })).toMatchObject({ action: 'ask' });
    expect(await gate.evaluate({ requestId: 'r2', tool, input: { code: 'x' } })).toMatchObject({ action: 'deny' });

    const end = store.beginAutomationConversation('c1');
    expect(await gate.evaluate({ requestId: 'r1', tool, input: { code: 'x' } })).toMatchObject({ action: 'deny' });
    end();

    await call(CONNECTOR_CHANNELS.setSessionScripts, { conversationId: 'c1', allowed: false, ...ids });
    expect(await gate.evaluate({ requestId: 'r1', tool, input: { code: 'x' } })).toMatchObject({ action: 'deny' });
  });
});
