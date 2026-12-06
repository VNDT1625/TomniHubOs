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
  showBackground: vi.fn(),
    move: vi.fn(),
    activity: vi.fn(),
  setPurpose: vi.fn(),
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
    if (request.operation === 'fullCapture') return { png: Buffer.from('desktop').toString('base64'), width:1920,height:1080,x:0,y:0 };
    if (request.operation === 'uiaInspect') return { ok: true, elements: [{ id: '1,2', name: 'Save', type: 'Button', depth: 1, enabled: true, canInvoke: true, canSetValue: false }] };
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
    it('reserves separate background windows without stealing focus and blocks direct input', async () => {
    const a = harness(); const b = harness(); const c = harness();
    disposables.push(a.controller.dispose, b.controller.dispose, c.controller.dispose);
    const second = { ...target, id: '102', processId: 56 };
    b.setWindows([target, second]); c.setWindows([target, second]);
    a.setForeground('999'); b.setForeground('999');
    await a.controller.start(target.id, 'Inspect', 'background');
    await expect(b.controller.start(target.id, 'Conflict', 'background')).rejects.toThrow('DESKTOP_IN_USE_BY_OTHER_AGENT');
    await b.controller.start(second.id, 'Inspect', 'background');
    await expect(c.controller.start(second.id)).rejects.toThrow('DESKTOP_IN_USE_BY_OTHER_AGENT');
    expect(a.calls.some(r => r.operation === 'focus')).toBe(false);
    expect(b.calls.some(r => r.operation === 'focus')).toBe(false);
    expect((await a.controller.inspect()).elements[0].name).toBe('Save');
    await a.controller.invoke('1,2');
    await b.controller.setValue('1,2', 'example');
    await expect(a.controller.click(1, 1, 'left', 1)).rejects.toThrow('DESKTOP_MODE_NOT_SUPPORTED');
    await expect(a.controller.focus()).rejects.toThrow('DESKTOP_MODE_NOT_SUPPORTED');
    expect(a.calls.some(r => r.operation === 'click' || r.operation === 'focus')).toBe(false);
    expect(b.calls).toContainEqual({operation:'uiaSetValue', windowId: '102', processId: 56, title: target.title, elementId: '1,2', value:'example'});
    a.controller.stop();
    await expect(a.controller.inspect()).rejects.toThrow('DESKTOP_SESSION_NOT_AUTHORIZED');
    expect(b.controller.status().active).toBe(true);
  });
    it('allows separate direct windows but reserves full desktop exclusively and preserves grant expiry when switching', async () => {
    const a = harness(); const b = harness();
    disposables.push(a.controller.dispose,b.controller.dispose);
    const other = { ...target, id: '102', processId: 56 };
    a.setWindows([target,other]); b.setWindows([target,other]);
    await a.controller.start(target.id);
    await b.controller.start(other.id);
    await expect(a.controller.captureFull()).rejects.toThrow('DESKTOP_FULL_SCOPE_REQUIRED');
    await expect(a.controller.start(target.id,'Full','direct',{scope:'full_desktop'})).rejects.toThrow('DESKTOP_IN_USE_BY_OTHER_AGENT');
    b.controller.stop();
    const full = await a.controller.start(target.id,'Full','direct',{scope:'full_desktop'});
    expect(full.scope).toBe('full_desktop');
    await expect(b.controller.start(other.id,'Background','background')).rejects.toThrow('DESKTOP_IN_USE_BY_OTHER_AGENT');
    expect((await a.controller.captureFull()).width).toBe(1920);
    const approvals = vi.mocked(a.presentation.approve).mock.calls.length;
    a.advance(1000);
    const switched = await a.controller.start(other.id,'Switch','direct',{scope:'full_desktop'});
    expect(switched.expiresAt).toBe(full.expiresAt);
    expect(a.presentation.approve).toHaveBeenCalledTimes(approvals);
  });
  it('waits outside queue and transfers only after explicit approval', async () => {
    const a = harness(); const b = harness();
    disposables.push(a.controller.dispose,b.controller.dispose);
    await a.controller.start(target.id,'Background','background');
    vi.mocked(b.presentation.approve).mockResolvedValueOnce(false);
    await expect(b.controller.start(target.id,'Transfer','background',{onConflict:'request'})).rejects.toThrow('DESKTOP_PERMISSION_DENIED');
    expect(a.controller.status().active).toBe(true);
    expect(b.presentation.approve).toHaveBeenCalledWith(target,'background','window',1);
    await b.controller.start(target.id,'Transfer','background',{onConflict:'request'});
    expect(a.controller.status().active).toBe(false);
    const waiting = a.controller.start(target.id,'Wait','background',{onConflict:'wait',waitMs:2000});
    await new Promise(resolve => setTimeout(resolve,50));
    b.controller.stop();
    await expect(waiting).resolves.toMatchObject({active:true,mode:'background'});
  });
  it('keeps current lease on denied switch; requests normal close once after approved switch', async () => {
    const h = harness(); disposables.push(h.controller.dispose);
    const other = { ...target,id:'102',processId:56 };
    h.setWindows([target,other]);
    await h.controller.start(target.id,'First','background');
    vi.mocked(h.presentation.approve).mockResolvedValueOnce(false);
    await expect(h.controller.start(other.id,'Switch','background',{previous:'close'})).rejects.toThrow('DESKTOP_PERMISSION_DENIED');
    expect(h.controller.status().window?.id).toBe(target.id);
    expect(h.calls.some(r=>r.operation==='close')).toBe(false);
    const switched = await h.controller.start(other.id,'Switch','background',{previous:'close'});
    expect(switched).toMatchObject({window:other,previousWindowClose:'requested'});
        expect(h.calls.filter(r=>r.operation==='close')).toEqual([{operation:'close',windowId:target.id,processId:target.processId,title:target.title}]);
    expect(h.presentation.approve).toHaveBeenCalledTimes(3);
  });
    it('reuses a live Always Allow full grant to close the prior window without another approval', async () => {
    const h=harness();disposables.push(h.controller.dispose);
    const other={...target,id:'102',processId:56};
    h.setWindows([target,other]);
    vi.mocked(h.presentation.approve).mockResolvedValueOnce('always');
    await h.controller.start(target.id,'First','direct',{scope:'full_desktop'});
    const switched=await h.controller.start(other.id,'Switch','direct',{scope:'full_desktop',previous:'close'});
    expect(switched.previousWindowClose).toBe('requested');
    expect(h.presentation.approve).toHaveBeenCalledTimes(1);
    expect(h.calls.filter(r=>r.operation==='close')).toEqual([{operation:'close',windowId:target.id,processId:target.processId,title:target.title}]);
    expect(h.calls.some(r=>r.operation==='key'||r.operation==='click')).toBe(false);
  });
  it('cancels a queued start when stopped before another agent finishes consent', async () => {
    const a = harness(); const b = harness();
    disposables.push(a.controller.dispose,b.controller.dispose);
    let finish!: (value:boolean)=>void;
    vi.mocked(a.presentation.approve).mockImplementationOnce(()=>new Promise(resolve=>{finish=resolve;}));
    const pending = a.controller.start(target.id,'Wait','background');
    await vi.waitFor(()=>expect(finish).toBeTypeOf('function'));
    const queued = b.controller.start(target.id,'Queued','background');
    b.controller.stop();
    finish(true);
    await pending;
    await expect(queued).rejects.toThrow('DESKTOP_SESSION_NOT_AUTHORIZED');
    expect(b.presentation.approve).not.toHaveBeenCalled();
  });
  it('requires fresh window permission when switching mode', async () => {
    const h = harness(); disposables.push(h.controller.dispose);
    vi.mocked(h.presentation.approve).mockResolvedValue('always');
    await h.controller.start(target.id, 'Background', 'background');
    vi.mocked(h.presentation.approve).mockResolvedValue(false);
    await expect(h.controller.start(target.id, 'Direct', 'direct')).rejects.toThrow('DESKTOP_PERMISSION_DENIED');
    expect(h.presentation.approve).toHaveBeenCalledTimes(2);
  });
  it('needs visible approval before any computer input', async () => {
    const h = harness();
    vi.mocked(h.presentation.approve).mockResolvedValue(false);
    await expect(h.controller.start(target.id)).rejects.toThrow('DESKTOP_PERMISSION_DENIED');
    await expect(h.controller.click(10, 20, 'left', 1)).rejects.toThrow('DESKTOP_SESSION_NOT_AUTHORIZED');
    expect(h.calls.some((call) => call.operation === 'click')).toBe(false);
    disposables.push(h.controller.dispose);
  });

    it('remembers explicit consent for the exact window until stop', async () => {
    const h = harness();
    disposables.push(h.controller.dispose);
    vi.mocked(h.presentation.approve).mockResolvedValue('always');
    await h.controller.start(target.id);
    h.advance(5 * 60_000 + 1);
    expect(h.controller.status().active).toBe(false);
    await h.controller.start(target.id);
    expect(h.presentation.approve).toHaveBeenCalledTimes(1);
    h.controller.stop();
    vi.mocked(h.presentation.approve).mockResolvedValue(false);
    await expect(h.controller.start(target.id)).rejects.toThrow('DESKTOP_PERMISSION_DENIED');
    expect(h.presentation.approve).toHaveBeenCalledTimes(2);
  });

  it('does not remember consent for a changed window identity', async () => {
    const h = harness();
    disposables.push(h.controller.dispose);
    vi.mocked(h.presentation.approve).mockResolvedValue('always');
    await h.controller.start(target.id);
    h.setWindows([{ ...target, processId: 88 }]);
    vi.mocked(h.presentation.approve).mockResolvedValue(false);
    await expect(h.controller.start(target.id)).rejects.toThrow('DESKTOP_PERMISSION_DENIED');
    expect(h.presentation.approve).toHaveBeenCalledTimes(2);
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
        await h.controller.typeText('Tomny test');
        await h.controller.key('enter');
    expect(h.presentation.activity).toHaveBeenCalledWith('Typing');
    expect(h.presentation.activity).toHaveBeenCalledWith('Keyboard');
    await h.controller.scroll(10, 20, 120);
    await h.controller.capture();
    expect(h.presentation.approve).toHaveBeenCalledTimes(1);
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

    it('batches predictable actions and captures once with a single consent', async () => {
    const h = harness();
    disposables.push(h.controller.dispose);
    await h.controller.start(target.id);
    const result = await h.controller.batch([{ kind: 'click', x: 20, y: 30, button: 'left', count: 1 }, { kind: 'type', text: 'example' }, { kind: 'key', key: 'enter' }], true);
    expect(result).toEqual({ completed: 3, png: Buffer.from('image').toString('base64') });
    expect(h.presentation.approve).toHaveBeenCalledTimes(1);
    expect(h.calls.filter(call => call.operation === 'capture')).toHaveLength(1);
  });
  it('stops batch at a failed action without replaying or applying the remainder', async () => {
    const h = harness();
    disposables.push(h.controller.dispose);
    await h.controller.start(target.id);
    const result = await h.controller.batch([{ kind: 'move', x: 1, y: 1 }, { kind: 'click', x: 800, y: 30, button: 'left', count: 1 }, { kind: 'type', text: 'not applied' }], true);
    expect(result).toEqual({ completed: 1, error: 'DESKTOP_POINT_OUTSIDE_APPROVED_WINDOW' });
    expect(h.calls.some(call => ['click', 'type', 'capture'].includes(call.operation))).toBe(false);
  });
  it('stops batch on revocation during input and cannot use a replacement lease', async () => {
    const h = harness();
    disposables.push(h.controller.dispose);
    await h.controller.start(target.id);
    let finishMove: (() => void) | undefined;
    vi.mocked(h.presentation.move).mockImplementation(() => new Promise<void>(resolve => { finishMove = resolve; }));
    const pending = h.controller.batch([{ kind: 'click', x: 1, y: 1, button: 'left', count: 1 }, { kind: 'key', key: 'enter' }], true);
    await vi.waitFor(() => expect(finishMove).toBeTypeOf('function'));
    h.controller.stop();
    finishMove?.();
    expect(await pending).toEqual({ completed: 0, error: 'DESKTOP_SESSION_NOT_AUTHORIZED' });
    expect(h.calls.some(call => ['click', 'key', 'capture'].includes(call.operation))).toBe(false);
  });
  it('does not leak typed content in MCP output and returns an image capture', async () => {
    const h = harness();
    disposables.push(h.controller.dispose);
    const server = createDesktopControlMcpServer(h.controller);
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    const client = new Client({ name: 'desktop-test', version: '1.0.0' });
    await Promise.all([client.connect(clientTransport), server.connect(serverTransport)]);
    await client.callTool({ name: 'desktop_session_start', arguments: { windowId: '101', purpose: 'Open test window' } });
        const schema = (await client.listTools()).tools.find(tool => tool.name === 'desktop_click')?.inputSchema;
    expect(schema?.required).toContain('purpose');
    expect(schema?.properties?.purpose).toMatchObject({ type: 'string', maxLength: 80 });
    for (const args of [{ x: 1, y: 1 }, { x: 1, y: 1, purpose: '   ' }, { x: 1, y: 1, purpose: 'x'.repeat(81) }]) {
      const invalid = await client.callTool({ name: 'desktop_click', arguments: args });
      expect(invalid.isError).toBe(true);
    }
    expect(h.calls.some(call => call.operation === 'click')).toBe(false);
    const typing = await client.callTool({ name: 'desktop_type', arguments: { text: 'private-text', purpose: 'Enter search query' } });
    expect(typing.isError).not.toBe(true);
    expect(h.presentation.setPurpose).toHaveBeenLastCalledWith('Enter search query');
    expect(JSON.stringify(typing)).not.toContain('private-text');
        const batched = await client.callTool({ name: 'desktop_batch', arguments: { steps: [{ kind: 'type', text: 'batch-private' }], screenshot: false, purpose: 'Complete search' } });
    expect(batched.isError).not.toBe(true);
    expect(JSON.stringify(batched)).not.toContain('batch-private');
        expect(h.presentation.setPurpose).toHaveBeenLastCalledWith('Complete search');
    const capture = await client.callTool({ name: 'desktop_screenshot', arguments: { purpose: 'Inspect result' } });
    expect(h.presentation.setPurpose).toHaveBeenLastCalledWith('Inspect result');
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
        expect(h.presentation.approve).toHaveBeenCalledTimes(1);
    await client.callTool({ name: 'desktop_session_stop', arguments: {} });
    expect(h.controller.status().active).toBe(false);
    const stopped = await client.callTool({ name: 'desktop_click', arguments: { x: 1, y: 1, purpose: 'Try stopped session' } });
    expect(stopped.isError).toBe(true);
    await client.close();
    await server.close();
  });
});
