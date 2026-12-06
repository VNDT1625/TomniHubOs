/**
 * @license
 * Copyright 2025 Tomny (github.com/VNDT1625/OmniAgent)
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * Unit tests for {@link createBrowserViewManager}, focused on the benign
 * `ERR_ABORTED` navigation handling in `loadURL` (the root cause of the
 * "browser_open errored / watch frame blank" bug): a redirect (youtube.com →
 * www.youtube.com, facebook.com → consent URL) makes Electron reject the
 * original `loadURL` promise with `ERR_ABORTED` even though the page loads. The
 * manager must swallow that abort and still surface real navigation failures.
 */

import { describe, expect, it, vi } from 'vitest';

// The manager value-imports `WebContentsView` from electron; provide a no-op
// stand-in so the module loads under Node. Tests inject their own `createView`,
// so this constructor is never actually called.
vi.mock('electron', () => ({
  WebContentsView: class {
    webContents = {};
  },
}));

import { createBrowserViewManager } from '@process/browser/browserViewManager';

/** Build a fake WebContents whose `loadURL` is controlled per test. */
const makeFakeView = (loadURL: (url: string) => Promise<void>) => {
  const webContents = {
        loadURL: vi.fn(loadURL),
    id:1,
    session:{},
    once:vi.fn(),
    removeListener:vi.fn(),
    isDestroyed: () => false,
    getURL: () => 'https://www.example.com/',
    getTitle: () => 'Example',
    setVisible: vi.fn(),
        setAudioMuted: vi.fn(),
    getBackgroundThrottling: vi.fn(() => false),
    setBackgroundThrottling: vi.fn(),
    setZoomFactor: vi.fn(),
    setWindowOpenHandler: vi.fn(),
    on: vi.fn(),
    close: vi.fn(),
    reload: vi.fn(),
    navigationHistory: { canGoBack: () => false, canGoForward: () => false, goBack: vi.fn(), goForward: vi.fn() },
  };
  return {
    webContents,
    setBounds: vi.fn(),
    setVisible: vi.fn(),
  };
};

/** A minimal live main window stub. */
const fakeWindow = () => ({
    isDestroyed: () => false,
  isFocused:()=>true,
  contentView: { addChildView: vi.fn(), removeChildView: vi.fn() },
});

describe('extension panel lifecycle',()=>{
  const id='a'.repeat(32),url='chrome-extension://'+id+'/panel.html';
  const setup=()=>{
    const page=makeFakeView(async()=>{}),panel=makeFakeView(async()=>{});
    panel.webContents.session=page.webContents.session;
    const win=fakeWindow();
    const manager=createBrowserViewManager({getWindow:()=>win as never,createView:vi.fn().mockReturnValueOnce(page).mockReturnValue(panel)});
    const tab=manager.createTab({bounds:{x:10,y:20,width:1000,height:600}});
    return {page,panel,win,manager,tab};
  };
  it('resizes the visible tab, keeps panel out of the tab registry, and closes/restores on hide',async()=>{
    const {manager,tab,page,panel,win}=setup();
    expect(await manager.openExtensionPanel?.(id,1,url,true)).toBe(true);
    expect(page.setBounds).toHaveBeenLastCalledWith({x:10,y:20,width:660,height:600});
    expect(panel.setBounds).toHaveBeenLastCalledWith({x:670,y:20,width:340,height:600});
    expect(panel.setVisible).toHaveBeenLastCalledWith(true);
    expect(manager.listTabs()).toHaveLength(1);
    manager.setBounds(tab,{x:0,y:0,width:900,height:500});
    expect(page.setBounds).toHaveBeenLastCalledWith({x:0,y:0,width:594,height:500});
    manager.hideAll();
    expect(win.contentView.removeChildView).toHaveBeenCalledWith(panel);
    expect(panel.webContents.close).toHaveBeenCalledOnce();
    expect(page.setBounds).toHaveBeenLastCalledWith({x:0,y:0,width:900,height:500});
  });
  it('rejects foreign origin and closes when toggled by the owner',async()=>{
    const {manager,panel}=setup();
    expect(await manager.openExtensionPanel?.(id,1,'https://example.com/',true)).toBe(false);
    expect(await manager.openExtensionPanel?.(id,1,'chrome-extension://'+'b'.repeat(32)+'/panel.html',true)).toBe(false);
    expect(await manager.openExtensionPanel?.(id,1,url,true)).toBe(true);
    manager.closeExtensionPanel?.('b'.repeat(32));
    expect(panel.webContents.close).not.toHaveBeenCalled();
    expect(await manager.openExtensionPanel?.(id,1,url,true)).toBe(true);
    expect(panel.webContents.close).toHaveBeenCalledOnce();
  });
});
describe('browserViewManager loadURL abort handling', () => {
  it('swallows ERR_ABORTED (code) raised by a redirect so the open succeeds', async () => {
    const view = makeFakeView(() =>
      Promise.reject(Object.assign(new Error('navigation aborted'), { code: 'ERR_ABORTED' }))
    );
    const manager = createBrowserViewManager({
      getWindow: () => fakeWindow() as never,
      createView: () => view as never,
    });
    const id = manager.createTab({ visible: true });
    await expect(manager.loadURL(id, 'https://youtube.com')).resolves.toBeUndefined();
  });

  it('swallows ERR_ABORTED reported only via errno -3', async () => {
    const view = makeFakeView(() => Promise.reject(Object.assign(new Error('aborted'), { errno: -3 })));
    const manager = createBrowserViewManager({
      getWindow: () => fakeWindow() as never,
      createView: () => view as never,
    });
    const id = manager.createTab({ visible: true });
    await expect(manager.loadURL(id, 'https://facebook.com')).resolves.toBeUndefined();
  });

  it('rethrows a real navigation failure (e.g. name not resolved)', async () => {
    const view = makeFakeView(() =>
      Promise.reject(Object.assign(new Error('ERR_NAME_NOT_RESOLVED'), { code: 'ERR_NAME_NOT_RESOLVED' }))
    );
    const manager = createBrowserViewManager({
      getWindow: () => fakeWindow() as never,
      createView: () => view as never,
    });
    const id = manager.createTab({ visible: true });
    await expect(manager.loadURL(id, 'https://nope.invalid')).rejects.toThrow('ERR_NAME_NOT_RESOLVED');
  });

  it('resolves normally when the page loads without a redirect', async () => {
    const view = makeFakeView(() => Promise.resolve());
    const manager = createBrowserViewManager({
      getWindow: () => fakeWindow() as never,
      createView: () => view as never,
    });
    const id = manager.createTab({ visible: true });
    await expect(manager.loadURL(id, 'https://www.example.com')).resolves.toBeUndefined();
  });
});

describe('browserViewManager audio policy (background playback)', () => {
  it('keeps a USER tab unmuted when it is hidden (background YouTube playback)', () => {
    const view = makeFakeView(() => Promise.resolve());
    const manager = createBrowserViewManager({
      getWindow: () => fakeWindow() as never,
      createView: () => view as never,
    });
    // A user tab is created visible → not muted up-front.
    manager.createTab({ visible: true });
    expect(view.webContents.setAudioMuted).not.toHaveBeenCalledWith(true);

    // Leaving the Browser page hides every tab. The user tab must STAY unmuted
    // so its video keeps playing in the background.
    manager.hideAll();
    expect(view.webContents.setAudioMuted).not.toHaveBeenCalledWith(true);
  });

  it('mutes a BACKGROUND tab up-front and keeps it muted when shown', () => {
    const view = makeFakeView(() => Promise.resolve());
    const manager = createBrowserViewManager({
      getWindow: () => fakeWindow() as never,
      createView: () => view as never,
    });
    // Off-screen research/scrape tabs are created hidden → background → muted.
    const id = manager.createTab({ visible: false });
    expect(view.webContents.setAudioMuted).toHaveBeenCalledWith(true);

    view.webContents.setAudioMuted.mockClear();
    // Even if it is somehow made visible, a background tab must never unmute.
    manager.setVisible(id, true);
    expect(view.webContents.setAudioMuted).not.toHaveBeenCalledWith(false);
  });

  it('treats an explicitly non-background hidden tab (watch-grid surface) as a user tab', () => {
    const view = makeFakeView(() => Promise.resolve());
    const manager = createBrowserViewManager({
      getWindow: () => fakeWindow() as never,
      createView: () => view as never,
    });
    // Watch-grid surfaces start hidden but are user-watched → not muted.
    const id = manager.createTab({ visible: false, background: false });
    expect(view.webContents.setAudioMuted).not.toHaveBeenCalledWith(true);

    manager.setVisible(id, true);
    expect(view.webContents.setAudioMuted).not.toHaveBeenCalledWith(true);
  });
});

describe('background Browser throttling while Hub sleeps', () => {
  it('throttles idle user tabs and restores their original policy on wake', () => {
    const userView = makeFakeView(() => Promise.resolve());
    const researchView = makeFakeView(() => Promise.resolve());
    const manager = createBrowserViewManager({
      getWindow: () => fakeWindow() as never,
      createView: vi.fn().mockReturnValueOnce(userView).mockReturnValueOnce(researchView),
    });
    manager.createTab({ id: 'user', visible: true });
    manager.createTab({ id: 'research', visible: false });
    manager.setHubSleeping?.(true);
    expect(userView.webContents.setBackgroundThrottling).toHaveBeenCalledWith(true);
    expect(researchView.webContents.setBackgroundThrottling).not.toHaveBeenCalled();
    manager.setHubSleeping?.(false);
    expect(userView.webContents.setBackgroundThrottling).toHaveBeenLastCalledWith(false);
  });

  it('does not throttle explicitly protected agent tabs', () => {
    const userView = makeFakeView(() => Promise.resolve());
    const manager = createBrowserViewManager({ getWindow: () => fakeWindow() as never, createView: () => userView as never });
    manager.createTab({ id: 'agent', visible: true });
    manager.setHubSleeping?.(true, ['agent']);
    expect(userView.webContents.setBackgroundThrottling).not.toHaveBeenCalled();
  });
});

describe('browserViewManager popup handling (keep links in-app)', () => {
  it('denies a popup window and loads its URL in the same tab instead', () => {
    const view = makeFakeView(() => Promise.resolve());
    const manager = createBrowserViewManager({
      getWindow: () => fakeWindow() as never,
      createView: () => view as never,
    });
    manager.createTab({ visible: true });

    // A window-open handler must have been registered.
    expect(view.webContents.setWindowOpenHandler).toHaveBeenCalledTimes(1);
    const handler = view.webContents.setWindowOpenHandler.mock.calls[0][0] as (a: { url: string }) => {
      action: string;
    };

    view.webContents.loadURL.mockClear();
    const result = handler({ url: 'https://vnexpress.net/some-article' });

    // The popup is denied (no separate native window)…
    expect(result).toEqual({ action: 'deny' });
    // …and the URL is loaded in the existing tab instead.
    expect(view.webContents.loadURL).toHaveBeenCalledWith('https://vnexpress.net/some-article');
  });

  it('denies a non-http popup (e.g. about:blank) without navigating', () => {
    const view = makeFakeView(() => Promise.resolve());
    const manager = createBrowserViewManager({
      getWindow: () => fakeWindow() as never,
      createView: () => view as never,
    });
    manager.createTab({ visible: true });
    const handler = view.webContents.setWindowOpenHandler.mock.calls[0][0] as (a: { url: string }) => {
      action: string;
    };

    view.webContents.loadURL.mockClear();
    const result = handler({ url: 'about:blank' });
    expect(result).toEqual({ action: 'deny' });
    expect(view.webContents.loadURL).not.toHaveBeenCalled();
  });
});

describe('browserViewManager session partition (browser profile)', () => {
  const partitionOf = (createView: { mock: { calls: unknown[][] } }): string | undefined =>
    (createView.mock.calls[0][0] as { webPreferences: { partition?: string } }).webPreferences.partition;

  it('runs a default tab in the persistent browser profile partition', () => {
    const createView = vi.fn((_options: unknown) => makeFakeView(() => Promise.resolve()) as never);
    const manager = createBrowserViewManager({ getWindow: () => fakeWindow() as never, createView });
    manager.createTab({ visible: true });
    expect(partitionOf(createView)).toBe('persist:tomny-browser');
  });

  it('keeps an explicit Main-internal partition', () => {
    const createView = vi.fn((_options: unknown) => makeFakeView(() => Promise.resolve()) as never);
    const manager = createBrowserViewManager({ getWindow: () => fakeWindow() as never, createView });
    manager.createTab({ partition: 'persist:tomny-app-x' });
    expect(partitionOf(createView)).toBe('persist:tomny-app-x');
  });
});
