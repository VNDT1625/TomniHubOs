import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({
  scripts: [] as string[],
  destroy: vi.fn(),
}));
vi.mock('electron', () => ({
  app: {},
  dialog: {},
  BrowserWindow: class {
    webContents = {
      executeJavaScript: async (script: string) => { h.scripts.push(script); },
    };
    isDestroyed = () => false;
    setIgnoreMouseEvents = vi.fn();
    setAlwaysOnTop = vi.fn();
    setBounds = vi.fn();
    showInactive = vi.fn();
    hide = vi.fn();
    destroy = h.destroy;
    loadURL = async () => undefined;
  },
  screen: {
    screenToDipPoint: (point: unknown) => point,
    getDisplayNearestPoint: () => ({ bounds: { x: 0, y: 0, width: 1920, height: 1080 } }),
  },
  globalShortcut: { isRegistered: () => false, register: () => true, unregister: vi.fn() },
}));
import { buildDesktopOverlayHtml, createDesktopOverlay } from '@process/system/desktopAgent/desktopOverlay';
import type { DesktopWindow } from '@process/system/desktopAgent/desktopNative';

const target = { x: 0, y: 0 } as DesktopWindow;
const latest = () => h.scripts.at(-1) ?? '';

describe('desktop purpose visibility', () => {
  let ui: ReturnType<typeof createDesktopOverlay>;
  beforeEach(async () => {
    vi.useFakeTimers();
    h.scripts.length = 0;
    ui = createDesktopOverlay(vi.fn());
    ui.show(target);
    await Promise.resolve();
  });
  afterEach(() => { ui.dispose(); vi.useRealTimers(); });

  it('hides the pointer and Agent card while idle, retains the last action, and shows them on activity', () => {
    ui.activity?.('Click');
    vi.advanceTimersByTime(2200);
    expect(latest()).toContain('className = "idle purpose-expired"');
    expect(latest()).toContain('document.getElementById("action").textContent = "Click"');
    const html = buildDesktopOverlayHtml();
    expect(html).toContain('body.idle .tip,body.idle .card{display:none}');

    ui.activity?.('Type');
    expect(latest()).toContain('className = "purpose-expired"');
    expect(latest()).toContain('document.getElementById("action").textContent = "Type"');
  });

  it('keeps the last action line while idle even after the purpose expires', () => {
    ui.setPurpose?.('Open settings');
    ui.activity?.('Click');
    vi.advanceTimersByTime(2200);
    expect(latest()).toContain('className = "idle"');
    expect(latest()).toContain('Open settings');
    expect(latest()).toContain('document.getElementById("action").textContent = "Click"');
    vi.advanceTimersByTime(27_799);
    expect(latest()).not.toContain('purpose-expired');
    vi.advanceTimersByTime(1);
    expect(latest()).toContain('idle purpose-expired');
    expect(latest()).toContain('document.getElementById("action").textContent = "Click"');
    const html = buildDesktopOverlayHtml();
    expect(html).toContain('body.idle .tip,body.idle .card{display:none}');
    expect(html).toContain('body.purpose-expired .purpose{display:none}');
  });

  it('replaces the purpose immediately and starts a new 30 second period', () => {
    ui.setPurpose?.('Open settings');
    vi.advanceTimersByTime(20_000);
    ui.setPurpose?.('Read result');
    expect(latest()).toContain('Read result');
    expect(latest()).not.toContain('Open settings');
    vi.advanceTimersByTime(10_000);
    expect(latest()).not.toContain('purpose-expired');
    vi.advanceTimersByTime(20_000);
    expect(latest()).toContain('purpose-expired');
  });

  it('does not erase a valid purpose when an empty purpose is received', () => {
    ui.setPurpose?.('Read result');
    ui.setPurpose?.('  ');
    expect(latest()).toContain('Read result');
    expect(latest()).not.toContain('purpose-expired');
  });

  it('cancels timers on explicit stop or disposal', () => {
    ui.setPurpose?.('Read result');
    ui.dispose();
    const count = h.scripts.length;
    vi.advanceTimersByTime(60_000);
    expect(h.scripts).toHaveLength(count);
  });
});
