/** Main-process, per-conversation desktop control authority. All input is window-scoped. */
import type { DesktopNative, DesktopButton, DesktopWindow, NativeRequest } from './desktopNative';

export type DesktopUi = {
  approve: (window: DesktopWindow) => Promise<boolean>;
  show: (window: DesktopWindow) => void;
  move: (x: number, y: number, label: string) => void | Promise<void>;
  hide: () => void;
  dispose: () => void;
};
export type DesktopState = {
  active: boolean;
  window?: DesktopWindow;
  expiresAt?: number;
};
type Lease = { owner: symbol; window: DesktopWindow; expires: number; last: number };
const SESSION_MS = 5 * 60_000;
const IDLE_MS = 90_000;
const MAX_ACTIONS = 300;
const FORBIDDEN_WINDOW = /^(?:Windows Security|Credential UI|User Account Control|Lock Screen|Administrator:)/iu;
let globalLease: Lease | undefined;

export type DesktopController = ReturnType<typeof createDesktopController>;
const identity = (window: DesktopWindow) => ({ windowId: window.id, processId: window.processId, title: window.title });
const inBounds = (window: DesktopWindow, x: number, y: number): { x: number; y: number } => {
  if (!Number.isInteger(x) || !Number.isInteger(y) || x < 0 || y < 0 || x >= window.width || y >= window.height) {
    throw new Error('DESKTOP_POINT_OUTSIDE_APPROVED_WINDOW');
  }
  return { x: window.x + x, y: window.y + y };
};
export const createDesktopController = (native: DesktopNative, ui: DesktopUi, clock: () => number = Date.now) => {
  const owner = Symbol('desktop-agent-session');
  let actions = 0;
  let idleTimer: ReturnType<typeof setTimeout> | undefined;
  let expiryTimer: ReturnType<typeof setTimeout> | undefined;
  let tail: Promise<unknown> = Promise.resolve();
  const refreshIdleTimeout = (): void => {
    if (idleTimer) clearTimeout(idleTimer);
    idleTimer = setTimeout(() => {
      if (globalLease?.owner === owner && clock() - globalLease.last >= IDLE_MS) revoke();
    }, IDLE_MS);
    idleTimer.unref?.();
  };
  const queue = <T>(fn: () => Promise<T>): Promise<T> => {
    const run = tail.then(fn, fn);
    tail = run.catch((): void => undefined);
    return run;
  };
  const revoke = (): void => {
    if (globalLease?.owner === owner) globalLease = undefined;
    actions = 0;
    if (idleTimer) clearTimeout(idleTimer);
    if (expiryTimer) clearTimeout(expiryTimer);
    idleTimer = undefined;
    expiryTimer = undefined;
    ui.dispose();
  };
  const live = (): Lease => {
    const lease = globalLease;
    if (!lease || lease.owner !== owner) throw new Error('DESKTOP_SESSION_NOT_AUTHORIZED');
    if (clock() >= lease.expires || clock() - lease.last >= IDLE_MS || actions >= MAX_ACTIONS) {
      revoke();
      throw new Error('DESKTOP_SESSION_EXPIRED');
    }
    return lease;
  };
  const list = async (): Promise<DesktopWindow[]> => {
    const result = await native({ operation: 'windows' });
    return (result.windows ?? []).filter(
      (window) =>
        /^[0-9]{1,20}$/u.test(window.id) &&
        Number.isInteger(window.processId) &&
        Number.isFinite(window.x) &&
        Number.isFinite(window.y) &&
        window.width >= 80 &&
        window.height >= 80 &&
        window.width <= 20_000 &&
        window.height <= 20_000 &&
        window.title.length < 260
    );
  };
  const check = async (): Promise<DesktopWindow> => {
    const lease = live();
    const window = (await list()).find(
      (w) => w.id === lease.window.id && w.processId === lease.window.processId && w.title === lease.window.title
    );
    if (!window) {
      revoke();
      throw new Error('DESKTOP_TARGET_CHANGED');
    }
    if (globalLease !== lease) throw new Error('DESKTOP_SESSION_NOT_AUTHORIZED');
    const foreground = (await native({ operation: 'foreground' })).foreground;
    if (foreground !== window.id) throw new Error('DESKTOP_FOREGROUND_CHANGED');
    if (globalLease !== lease) throw new Error('DESKTOP_SESSION_NOT_AUTHORIZED');
    lease.last = clock();
    refreshIdleTimeout();
    actions += 1;
    return window;
  };

  const status = (): DesktopState => {
    try {
      const lease = live();
      return { active: true, window: lease.window, expiresAt: lease.expires };
    } catch {
      return { active: false };
    }
  };
  return {
    listWindows: (): Promise<DesktopWindow[]> => queue(list),
    status,
    start: (id: string): Promise<DesktopState> =>
      queue(async () => {
        if (globalLease && globalLease.owner !== owner) throw new Error('DESKTOP_IN_USE_BY_OTHER_AGENT');
        revoke();
        const target = (await list()).find((w) => w.id === id);
        if (!target || FORBIDDEN_WINDOW.test(target.title)) throw new Error('DESKTOP_WINDOW_NOT_AVAILABLE');
        if (!(await ui.approve(target))) throw new Error('DESKTOP_PERMISSION_DENIED');
        // Re-check process and title after the user has seen the consent dialog.
        const still = (await list()).find(
          (w) => w.id === id && w.title === target.title && w.processId === target.processId
        );
        if (!still) throw new Error('DESKTOP_TARGET_CHANGED');
        if (!(await native({ operation: 'focus', ...identity(still) })).ok) throw new Error('DESKTOP_FOCUS_FAILED');
        const now = clock();
        globalLease = { owner, window: still, expires: now + SESSION_MS, last: now };
        try {
          ui.show(still);
          refreshIdleTimeout();
          expiryTimer = setTimeout(() => {
            if (globalLease?.owner === owner && clock() >= globalLease.expires) revoke();
          }, SESSION_MS);
          expiryTimer.unref?.();
        } catch (error) {
          revoke();
          throw error;
        }
        return { active: true, window: still, expiresAt: now + SESSION_MS };
      }),
    focus: (): Promise<void> =>
      queue(async () => {
        const lease = live();
        const target = (await list()).find(
          (w) => w.id === lease.window.id && w.processId === lease.window.processId && w.title === lease.window.title
        );
        if (!target) {
          revoke();
          throw new Error('DESKTOP_TARGET_CHANGED');
        }
        await native({ operation: 'focus', ...identity(target) });
        if ((await native({ operation: 'foreground' })).foreground !== target.id) {
          throw new Error('DESKTOP_FOCUS_FAILED');
        }
        lease.last = clock();
        refreshIdleTimeout();
      }),
    move: (x: number, y: number): Promise<void> =>
      queue(async () => {
        const target = await check();
        const point = inBounds(target, x, y);
        // Moving the virtual pointer does NOT disturb the human's OS pointer.
        await ui.move(point.x, point.y, 'Move');
      }),
    click: (x: number, y: number, button: DesktopButton, count: 1 | 2): Promise<void> =>
      queue(async () => {
        const target = await check();
        const point = inBounds(target, x, y);
        await ui.move(point.x, point.y, button === 'right' ? 'Right click' : 'Click');
        live();
        await native({ operation: 'click', ...identity(target), ...point, button, count });
      }),
    drag: (fromX: number, fromY: number, toX: number, toY: number, button: 'left' | 'right'): Promise<void> =>
      queue(async () => {
        const target = await check();
        const from = inBounds(target, fromX, fromY);
        const to = inBounds(target, toX, toY);
        await ui.move(from.x, from.y, 'Drag');
        live();
        await native({
          operation: 'drag',
          ...identity(target),
          fromX: from.x,
          fromY: from.y,
          toX: to.x,
          toY: to.y,
          button,
        });
        await ui.move(to.x, to.y, 'Drop');
      }),
    scroll: (x: number, y: number, amount: number): Promise<void> =>
      queue(async () => {
        const target = await check();
        const point = inBounds(target, x, y);
        await ui.move(point.x, point.y, 'Scroll');
        live();
        await native({ operation: 'scroll', ...identity(target), ...point, amount });
      }),
    typeText: (text: string): Promise<void> =>
      queue(async () => {
        const target = await check();
        if (text.length === 0 || text.length > 2000) throw new Error('DESKTOP_TEXT_LIMIT');
        const inspected = await native({ operation: 'isPassword' });
        if (inspected.isPassword !== false) throw new Error('DESKTOP_SENSITIVE_FIELD_BLOCKED');
        live();
        await native({ operation: 'type', ...identity(target), text });
      }),
    key: (key: Extract<NativeRequest, { operation: 'key' }>['key']): Promise<void> =>
      queue(async () => {
        const target = await check();
        if ((await native({ operation: 'isPassword' })).isPassword !== false) {
          throw new Error('DESKTOP_SENSITIVE_FIELD_BLOCKED');
        }
        live();
        await native({ operation: 'key', ...identity(target), key });
      }),
    capture: (): Promise<string> =>
      queue(async () => {
        const window = await check();
        if ((await native({ operation: 'isPassword' })).isPassword !== false) {
          throw new Error('DESKTOP_SENSITIVE_FIELD_BLOCKED');
        }
        live();
        const width = Math.min(window.width, 1920);
        const height = Math.min(window.height, 1080);
        if (width * height > 2_100_000) throw new Error('DESKTOP_CAPTURE_TOO_LARGE');
        ui.hide();
        try {
          const result = await native({
            operation: 'capture',
            ...identity(window),
            x: window.x,
            y: window.y,
            width,
            height,
          });
          if (!result.png || result.png.length > 5_000_000) throw new Error('DESKTOP_CAPTURE_UNAVAILABLE');
          return result.png;
        } finally {
          if (globalLease?.owner === owner) ui.show(window);
        }
      }),
    stop: (): void => revoke(),
    dispose: (): void => revoke(),
  };
};
