import { afterEach, describe, expect, it, vi } from 'vitest';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { createDesktopController, type DesktopUi } from '@process/system/desktopAgent/desktopController';
import { createDesktopControlMcpServer } from '@process/system/desktopAgent/desktopControlServer';
import { windowsDesktopNative } from '@process/system/desktopAgent/desktopNative';
import type { DesktopNative, DesktopWindow, NativeRequest } from '@process/system/desktopAgent/desktopNative';

const target: DesktopWindow = {
  id: '101',
  title: 'Notepad',
  processId: 55,
  x: 300,
  y: 200,
  width: 800,
  height: 600,
};
const ui = (): DesktopUi => ({
  approve: vi.fn().mockResolvedValue(true),
  show: vi.fn(),
  move: vi.fn(),
  hide: vi.fn(),
  dispose: vi.fn(),
});
const harness = (currentTime = 0) => {
  let timestamp = currentTime;
  let foreground = target.id;
  let passwordField = false;
  let windows: DesktopWindow[] = [target];
  const calls: NativeRequest[] = [];
  const native: DesktopNative = async (request) => {
    calls.push(request);
    if (request.operation === 'windows') return { windows };
    if (request.operation === 'foreground') return { foreground };
    if (request.operation === 'isPassword') return { isPassword: passwordField };
    if (request.operation === 'capture') return { png: Buffer.from('image').toString('base64') };
    return { ok: true };
  };
  const presentation = ui();
  const controller = createDesktopController(native, presentation, () => timestamp);
  return {
    calls,
    controller,
    presentation,
    setForeground: (id: string) => {
      foreground = id;
    },
    setPasswordField: (value: boolean) => {
      passwordField = value;
    },
    setWindows: (next: DesktopWindow[]) => {
      windows = next;
    },
    advance: (ms: number) => {
      timestamp += ms;
    },
  };
};
const disposables: Array<() => void> = [];
afterEach(() => {
  for (const dispose of disposables.splice(0)) dispose();
});

describe('Windows Computer Use scoped virtual pointer', () => {
  it.skipIf(process.platform !== 'win32')(
    'enumerates real Win32 windows using the native transport',
    async () => {
      const result = await windowsDesktopNative({ operation: 'windows' });
      expect(Array.isArray(result.windows)).toBe(true);
      expect(result.inputSize).toBe(process.arch === 'x64' ? 40 : 28);
    },
    20_000
  );
  it('needs visible approval before any computer input', async () => {
    const h = harness();
    vi.mocked(h.presentation.approve).mockResolvedValue(false);
    await expect(h.controller.start(target.id)).rejects.toThrow('DESKTOP_PERMISSION_DENIED');
    await expect(h.controller.click(10, 20, 'left', 1)).rejects.toThrow('DESKTOP_SESSION_NOT_AUTHORIZED');
    expect(h.calls.some((call) => call.operation === 'click')).toBe(false);
    disposables.push(h.controller.dispose);
  });

  it('moves its virtual pointer independently and clicks in approved window coordinates', async () => {
    const h = harness();
    disposables.push(h.controller.dispose);
    await h.controller.start(target.id);
    await h.controller.move(10, 20);
    expect(h.presentation.move).toHaveBeenLastCalledWith(310, 220, 'Move');
    expect(h.calls.some((call) => call.operation === 'move')).toBe(false);
    await h.controller.click(35, 40, 'right', 2);
    expect(h.calls).toContainEqual({
      operation: 'click',
      windowId: '101',
      processId: 55,
      title: 'Notepad',
      x: 335,
      y: 240,
      button: 'right',
      count: 2,
    });
    await h.controller.drag(12, 14, 60, 90, 'left');
    expect(h.calls).toContainEqual({
      operation: 'drag',
      windowId: '101',
      processId: 55,
      title: 'Notepad',
      fromX: 312,
      fromY: 214,
      toX: 360,
      toY: 290,
      button: 'left',
    });
  });

  it('never clicks after the user revokes a session during animated pointer movement', async () => {
    const h = harness();
    disposables.push(h.controller.dispose);
    let finishMove: (() => void) | undefined;
    vi.mocked(h.presentation.move).mockImplementation(
      () =>
        new Promise<void>((resolve) => {
          finishMove = resolve;
        })
    );
    await h.controller.start(target.id);
    const pending = h.controller.click(10, 20, 'left', 1);
    await vi.waitFor(() => expect(finishMove).toBeTypeOf('function'));
    h.controller.stop();
    finishMove?.();
    await expect(pending).rejects.toThrow('DESKTOP_SESSION_NOT_AUTHORIZED');
    expect(h.calls.some((call) => call.operation === 'click')).toBe(false);
  });

  it('cannot inject outside the approved window or a different foreground window', async () => {
    const h = harness();
    disposables.push(h.controller.dispose);
    await h.controller.start(target.id);
    await expect(h.controller.click(800, 30, 'left', 1)).rejects.toThrow('DESKTOP_POINT_OUTSIDE_APPROVED_WINDOW');
    await expect(h.controller.drag(10, 10, -1, 5, 'left')).rejects.toThrow('DESKTOP_POINT_OUTSIDE_APPROVED_WINDOW');
    h.setForeground('999');
    await expect(h.controller.typeText('hello')).rejects.toThrow('DESKTOP_FOREGROUND_CHANGED');
    expect(h.calls.some((call) => call.operation === 'type')).toBe(false);
  });

  it('fails closed on password fields before typing any text', async () => {
    const h = harness();
    disposables.push(h.controller.dispose);
    await h.controller.start(target.id);
    h.setPasswordField(true);
    await expect(h.controller.typeText('not-allowed')).rejects.toThrow('DESKTOP_SENSITIVE_FIELD_BLOCKED');
    await expect(h.controller.key('ctrl+v')).rejects.toThrow('DESKTOP_SENSITIVE_FIELD_BLOCKED');
    await expect(h.controller.capture()).rejects.toThrow('DESKTOP_SENSITIVE_FIELD_BLOCKED');
    expect(h.calls.some((request) => ['type', 'key', 'capture'].includes(request.operation))).toBe(false);
  });

  it('revokes consent if an HWND changes ownership, idles out, or reaches its lifetime', async () => {
    const h = harness();
    disposables.push(h.controller.dispose);
    await h.controller.start(target.id);
    h.setWindows([{ ...target, processId: 88 }]);
    await expect(h.controller.click(1, 1, 'left', 1)).rejects.toThrow('DESKTOP_TARGET_CHANGED');
    expect(h.controller.status().active).toBe(false);
    h.setWindows([target]);
    await h.controller.start(target.id);
    h.advance(90_001);
    await expect(h.controller.key('enter')).rejects.toThrow('DESKTOP_SESSION_EXPIRED');
    await h.controller.start(target.id);
    h.advance(5 * 60_000);
    expect(h.controller.status().active).toBe(false);
  });

  it('does not leak typed content in MCP output and returns an image capture', async () => {
    const h = harness();
    disposables.push(h.controller.dispose);
    const server = createDesktopControlMcpServer(h.controller);
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    const client = new Client({ name: 'desktop-test', version: '1.0.0' });
    await Promise.all([client.connect(clientTransport), server.connect(serverTransport)]);
    await client.callTool({ name: 'desktop_session_start', arguments: { windowId: '101' } });
    const typing = await client.callTool({ name: 'desktop_type', arguments: { text: 'private-text' } });
    expect(JSON.stringify(typing)).not.toContain('private-text');
    const capture = await client.callTool({ name: 'desktop_screenshot', arguments: {} });
    expect(capture.content?.[0]?.type).toBe('image');
    expect(h.calls).toContainEqual({
      operation: 'capture',
      windowId: '101',
      processId: 55,
      title: 'Notepad',
      x: 300,
      y: 200,
      width: 800,
      height: 600,
    });
    await client.callTool({ name: 'desktop_session_stop', arguments: {} });
    expect(h.controller.status().active).toBe(false);
    await client.close();
    await server.close();
  });
});
