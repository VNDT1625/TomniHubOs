import type { IpcMainInvokeEvent } from 'electron';
import { describe, expect, it, vi } from 'vitest';
import {
  BLENDER_DATA_FOLDER_CHANNELS,
  MAX_DATA_FOLDER_REQUEST_CHARS,
} from '@/common/integrations/connectors/blenderDataFolder';
import { registerBlenderDataFolderBridge } from '@process/connectors/blender/settings/dataFolderBridge';

/**
 * Contract of the Blender data folder IPC: sender check, strict bounded payloads, stable error codes, content-free
 * receipts, and no answer after dispose. Fake ipcMain and fake service; no Electron, no disk.
 */

describe('data folder IPC bridge', () => {
  const event = {} as IpcMainInvokeEvent;
  const wire = (
    overrides: {
      verify?: boolean;
      status?: () => Promise<unknown>;
      set?: (path: string | null) => Promise<unknown>;
      audit?: (record: unknown) => void;
    } = {}
  ) => {
    const handlers = new Map<string, (event: IpcMainInvokeEvent, payload?: unknown) => Promise<unknown>>();
    const removed: string[] = [];
    const set = vi.fn(
      overrides.set ?? (async () => ({ ok: true, data: { status: { path: 'x', source: 'default' } } }))
    );
    const dispose = registerBlenderDataFolderBridge({
      ipcMain: {
        handle: (channel: string, handler: (event: IpcMainInvokeEvent, payload?: unknown) => Promise<unknown>) => {
          handlers.set(channel, handler);
        },
        removeHandler: (channel: string) => {
          removed.push(channel);
        },
      } as never,
      verifySender: () => overrides.verify ?? true,
      service: {
        status: (overrides.status ?? (async () => ({ ok: true, data: { path: 'x', source: 'default' } }))) as never,
        set: set as never,
      },
      ...(overrides.audit === undefined ? {} : { audit: overrides.audit }),
    });
    return {
      get: (payload?: unknown) => handlers.get(BLENDER_DATA_FOLDER_CHANNELS.get)?.(event, payload),
      set: (payload?: unknown) => handlers.get(BLENDER_DATA_FOLDER_CHANNELS.set)?.(event, payload),
      setSpy: set,
      dispose,
      removed,
    };
  };

  it('answers an untrusted sender with DENIED and does nothing', async () => {
    const bridge = wire({ verify: false });
    expect(await bridge.get()).toEqual({ ok: false, error: 'DENIED' });
    expect(await bridge.set({ path: 'D:\\3D' })).toEqual({ ok: false, error: 'DENIED' });
    expect(bridge.setSpy).not.toHaveBeenCalled();
  });

  it('accepts one path or null and nothing else', async () => {
    const bridge = wire();
    expect(await bridge.set({ path: 'D:\\3D' })).toMatchObject({ ok: true });
    expect(await bridge.set({ path: null })).toMatchObject({ ok: true });
    for (const bad of [
      undefined,
      null,
      {},
      { path: '' },
      { path: 7 },
      { path: 'D:\\3D', extra: 1 },
      { path: 'x'.repeat(MAX_DATA_FOLDER_REQUEST_CHARS + 1) },
      'D:\\3D',
      ['D:\\3D'],
    ]) {
      expect(await bridge.set(bad)).toEqual({ ok: false, error: 'INVALID_REQUEST' });
    }
    expect(bridge.setSpy).toHaveBeenCalledTimes(2);
    expect(await bridge.get({ path: 'x' })).toEqual({ ok: false, error: 'INVALID_REQUEST' });
  });

  it('writes a content-free receipt for each change attempt and survives a failing receipt', async () => {
    const audit = vi.fn();
    const bridge = wire({
      audit,
      set: async (path) => (path === null ? { ok: true, data: {} } : { ok: false, error: 'PROTECTED_LOCATION' }),
    });
    await bridge.set({ path: 'C:\\Windows\\secret-folder' });
    await bridge.set({ path: null });
    expect(audit.mock.calls).toEqual([
      [{ operation: 'set', outcome: 'PROTECTED_LOCATION' }],
      [{ operation: 'reset', outcome: 'ok' }],
    ]);
    expect(JSON.stringify(audit.mock.calls)).not.toContain('secret-folder');
    const noisy = wire({
      audit: () => {
        throw new Error('journal down');
      },
    });
    expect(await noisy.set({ path: 'D:\\3D' })).toMatchObject({ ok: true });
  });

  it('turns a throwing service into FAILED and stops answering after dispose', async () => {
    const bridge = wire({
      status: async () => {
        throw new Error('disk gone');
      },
      set: async () => {
        throw new Error('disk gone');
      },
    });
    expect(await bridge.get()).toEqual({ ok: false, error: 'FAILED' });
    expect(await bridge.set({ path: null })).toEqual({ ok: false, error: 'FAILED' });
    bridge.dispose();
    expect(bridge.removed.toSorted()).toEqual(Object.values(BLENDER_DATA_FOLDER_CHANNELS).toSorted());
    expect(await bridge.get()).toEqual({ ok: false, error: 'DENIED' });
  });
});
