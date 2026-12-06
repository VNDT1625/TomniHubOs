import { afterEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  app: { isPackaged: true, getPath: vi.fn(() => 'C:/Tomny/user-data') },
  start: vi.fn(),
  close: vi.fn(async () => undefined),
  windows: [] as any[],
}));

vi.mock('electron', () => ({
  app: mocks.app,
  BrowserWindow: class {
    options: unknown;
    destroyed = false;
    minimized = false;
    handlers = new Map<string, () => void>();
    show = vi.fn();
    focus = vi.fn();
    restore = vi.fn();
    isDestroyed = () => this.destroyed;
    isMinimized = () => this.minimized;
    loadURL = vi.fn(async (_url: string) => undefined);
    webContents = { setWindowOpenHandler: vi.fn(), on: vi.fn() };
    constructor(options: unknown) { this.options = options; mocks.windows.push(this); }
    once(name: string, handler: () => void) { this.handlers.set(name, handler); }
    destroy() { this.destroyed = true; this.handlers.get('closed')?.(); }
  },
}));
vi.mock('../../../scripts/omni-monitor-web', () => ({ startOmniMonitorWeb: mocks.start }));

import { openOmniDesktopMonitor, resolveDesktopMonitorRoot } from '@process/omni-gateway/omniDesktopMonitor';

afterEach(() => {
  for (const window of mocks.windows) if (!window.destroyed) window.destroy();
  mocks.windows.length = 0;
  vi.clearAllMocks();
});

describe('Desktop Omni Monitor', () => {
  it('uses writable user data in packaged builds, coalesces opens and cleans up only its own server', async () => {
    const url = 'http://127.0.0.1:45678/monitor/sample';
    mocks.start.mockResolvedValue({ url, close: mocks.close });
    const getGatewaySnapshot = () => null;
    expect(resolveDesktopMonitorRoot()).toBe('C:/Tomny/user-data');
    await Promise.all([openOmniDesktopMonitor(getGatewaySnapshot), openOmniDesktopMonitor(getGatewaySnapshot)]);
    expect(mocks.start).toHaveBeenCalledTimes(1);
    expect(mocks.start).toHaveBeenCalledWith(expect.objectContaining({
      rootPath: 'C:/Tomny/user-data', openBrowser: false, getGatewaySnapshot,
    }));
    expect(mocks.windows).toHaveLength(1);
    const window = mocks.windows[0];
    expect(window.options).toMatchObject({ webPreferences: {
      nodeIntegration: false, contextIsolation: true, sandbox: true, webSecurity: true,
    } });
    expect(window.loadURL).toHaveBeenCalledWith(url);
    expect(window.webContents.setWindowOpenHandler.mock.calls[0][0]()).toEqual({ action: 'deny' });
    const navigate = window.webContents.on.mock.calls.find((args: unknown[]) => args[0] === 'will-navigate')[1];
    const preventDefault = vi.fn();
    navigate({ preventDefault }, 'https://example.com');
    expect(preventDefault).toHaveBeenCalledOnce();
    await openOmniDesktopMonitor(getGatewaySnapshot);
    expect(window.focus).toHaveBeenCalledOnce();
    expect(mocks.start).toHaveBeenCalledTimes(1);
    window.destroy();
    expect(mocks.close).toHaveBeenCalledOnce();
    await openOmniDesktopMonitor(getGatewaySnapshot);
    expect(mocks.start).toHaveBeenCalledTimes(2);
  });
});
