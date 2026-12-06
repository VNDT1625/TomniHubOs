import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const trayMock = vi.hoisted(() => ({
  created: 0,
  destroyed: 0,
  failToCreate: false,
    quitCount: 0,
  quitRequests: 0,
  menus: [] as Array<{ items: Array<{ label?: string; click?: () => void }> }>,
}));
const recentChatMock = vi.hoisted(() =>
  vi.fn(async (): Promise<{ items: Array<{ id: string; name: string }> }> => ({ items: [] }))
);

vi.mock('@/common/electronSafe', () => ({
  electronApp: {
    isPackaged: false,
    quit: vi.fn(() => {
      trayMock.quitCount += 1;
    }),
  },
  electronMenu: { buildFromTemplate: vi.fn((items) => ({ items })) },
  electronNativeImage: { createFromPath: vi.fn(() => ({ resize: () => ({}) })) },
  electronTray: class {
    constructor(_icon: unknown) {
      if (trayMock.failToCreate) throw new Error('Tray unavailable');
      trayMock.created++;
    }
    setToolTip(_tooltip: string): void {}
    setContextMenu(menu: { items: Array<{ label?: string; click?: () => void }> }): void {
      trayMock.menus.push(menu);
    }
    on(_event: string, _handler: (...args: unknown[]) => void): void {}
    destroy(): void {
      trayMock.destroyed++;
    }
  },
}));
vi.mock('@/common', () => ({
  ipcBridge: {
    database: { getUserConversations: { invoke: recentChatMock } },
    conversation: { activeCount: { invoke: vi.fn(async () => ({ count: 0 })) } },
  },
}));
vi.mock('@process/services/i18n', () => ({ default: { t: (key: string) => key } }));
vi.mock('@process/startup/appTermination', () => ({ requestAppRestart: vi.fn(), requestUserQuit: vi.fn(async()=>{trayMock.quitRequests++;}) }));

import {
  getCloseToTrayEnabled,
  getIsQuitting,
  refreshTrayMenu,
  setCloseToTrayEnabled,
  setIsQuitting,
} from '@process/utils/tray';

describe('Close to Tray runtime lifecycle', () => {
  beforeEach(() => {
    setCloseToTrayEnabled(false);
    trayMock.created = 0;
    trayMock.destroyed = 0;
    trayMock.failToCreate = false;
        trayMock.quitCount = 0;
    trayMock.quitRequests = 0;
    trayMock.menus = [];
    recentChatMock.mockReset();
    recentChatMock.mockResolvedValue({ items: [] });
    setIsQuitting(false);
  });
  afterEach(() => {
    trayMock.failToCreate = false;
    setIsQuitting(false);
    setCloseToTrayEnabled(false);
  });

  it('creates the system tray immediately when enabled in Settings, without restarting', () => {
    expect(getCloseToTrayEnabled()).toBe(false);
    setCloseToTrayEnabled(true);
    expect(getCloseToTrayEnabled()).toBe(true);
    expect(trayMock.created).toBe(1);
    setCloseToTrayEnabled(true);
    expect(trayMock.created).toBe(1);
    setCloseToTrayEnabled(false);
    expect(getCloseToTrayEnabled()).toBe(false);
    expect(trayMock.destroyed).toBe(1);
  });

  it('attaches a working right-click Quit menu synchronously even if recent-chat IPC hangs', async () => {
    recentChatMock.mockImplementationOnce(() => new Promise(() => undefined));
    setCloseToTrayEnabled(true);

    // No await: the very first Windows right-click must already show a menu.
    expect(trayMock.menus.length).toBeGreaterThanOrEqual(1);
    const firstMenu = trayMock.menus[0];
    const quitItems = firstMenu.items.filter((item) => item.label === 'common.tray.quit');
    expect(quitItems).toHaveLength(1);
    expect(firstMenu.items.indexOf(quitItems[0])).toBeLessThan(4);
    expect(trayMock.quitCount).toBe(0);

    quitItems[0].click?.();
        expect(getIsQuitting()).toBe(false);
    expect(trayMock.quitRequests).toBe(1);
    expect(trayMock.quitCount).toBe(0);
    await expect(refreshTrayMenu()).resolves.toBeUndefined();
  });

  it('never enables Close to Tray when icon creation fails', () => {
    trayMock.failToCreate = true;
    expect(() => setCloseToTrayEnabled(true)).toThrow('Could not create the system tray icon');
    expect(getCloseToTrayEnabled()).toBe(false);
    trayMock.failToCreate = false;
    setCloseToTrayEnabled(true);
    expect(getCloseToTrayEnabled()).toBe(true);
  });
});
