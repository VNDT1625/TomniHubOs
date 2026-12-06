import { describe, expect, it, vi } from 'vitest';
import { closeOwnedStdio, stopOwnedWindowsTree, OwnedStdioTransport } from '@process/resources/nativePlatform/ownedStdioTransport';
describe('owned MCP shutdown', () => {
  it('stops the owned Windows tree before SDK cleanup', async () => {
    const calls: string[] = [];
    await closeOwnedStdio(12345, async () => { calls.push('sdk'); }, 'win32', async pid => { calls.push('tree:'+pid); });
    expect(calls).toEqual(['tree:12345','sdk']);
  });
  it('does SDK cleanup even when the tree stop fails', async () => {
    const close = vi.fn(async () => {});
    await expect(closeOwnedStdio(12345, close, 'win32', async () => { throw new Error('stop failed'); })).rejects.toThrow('stop failed');
    expect(close).toHaveBeenCalledOnce();
  });
  it('does not terminate processes without a valid owned pid or on another OS', async () => {
    const stop = vi.fn(async () => {});
    const close = vi.fn(async () => {});
    for (const pid of [null, 0, -1, NaN, process.pid]) await closeOwnedStdio(pid, close, 'win32', stop);
    await closeOwnedStdio(12345, close, 'linux', stop);
    expect(stop).not.toHaveBeenCalled();
    expect(close).toHaveBeenCalledTimes(6);
    await expect(stopOwnedWindowsTree(process.pid)).rejects.toThrow('Invalid');
  });
  it('shares one close operation on repeated calls', async () => {
    const transport = new OwnedStdioTransport({command:process.execPath,args:[]});
    const first = transport.close();
    expect(transport.close()).toBe(first);
    await first;
  });
});
