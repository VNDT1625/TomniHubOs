/** Main-process, per-conversation desktop control authority. All input is window-scoped. */
import type { DesktopNative, DesktopButton, DesktopWindow, NativeRequest } from './desktopNative';

export type DesktopUi = {
    approve: (window: DesktopWindow, mode?: DesktopMode, scope?: DesktopScope, transferCount?: number, persistentClient?: boolean) => Promise<boolean | 'always'>;
  // External calls must revalidate authorization in the host, not reuse local cache.
  externalAuthorization?: boolean;
    show: (window: DesktopWindow) => void;
    showBackground?: (window: DesktopWindow) => void;
  backgroundPoint?: (x: number, y: number) => void;
  move: (x: number, y: number, label: string) => void | Promise<void>;
    activity?: (label: string) => void;
    setPurpose?: (purpose: string) => void;
  hide: () => void;
  dispose: () => void;
};
export type DesktopMode = 'direct' | 'background';
export type DesktopScope = 'window' | 'full_desktop';
export type DesktopStartOptions = { scope?: DesktopScope; onConflict?: 'fail' | 'wait' | 'request'; waitMs?: number; previous?: 'keep' | 'close'; signal?: AbortSignal };
export type DesktopState = {
  scope?: DesktopScope;
  previousWindowClose?: 'requested' | 'failed';
  mode?: DesktopMode;
  active: boolean;
  window?: DesktopWindow;
  expiresAt?: number;
};
type Lease = { owner: symbol; window: DesktopWindow; mode: DesktopMode; scope: DesktopScope; expires: number; last: number; rememberedFull?: boolean; stop: () => void };
const SESSION_MS = 5 * 60_000;
const IDLE_MS = 90_000;
const MAX_ACTIONS = 300;
const FORBIDDEN_WINDOW = /^(?:Windows Security|Credential UI|User Account Control|Lock Screen|Administrator:)/iu;
let fullLease: Lease | undefined;
const windowLeases = new Map<string, Lease>();
// Shared queue protects lease transitions and native operations across agents.
let desktopTail: Promise<unknown> = Promise.resolve();

export type DesktopAction =
  | { kind: 'click'; x: number; y: number; button: DesktopButton; count: 1 | 2 }
  | { kind: 'move'; x: number; y: number }
  | { kind: 'scroll'; x: number; y: number; amount: number }
  | { kind: 'type'; text: string }
  | { kind: 'key'; key: Extract<NativeRequest, { operation: 'key' }>['key'] }
  | { kind: 'drag'; fromX: number; fromY: number; toX: number; toY: number; button: 'left' | 'right' };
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
  // Remember only the exact native window within this controller's lifetime.
  let rememberedWindow: DesktopWindow | undefined;
  let rememberedMode: DesktopMode | undefined;
    let rememberedScope: DesktopScope | undefined;
  let rememberedFull = false;
  let sessionLease: Lease | undefined;
  let consentGeneration = 0;
  let idleTimer: ReturnType<typeof setTimeout> | undefined;
  let expiryTimer: ReturnType<typeof setTimeout> | undefined;
  const refreshIdleTimeout = (): void => {
    if (idleTimer) clearTimeout(idleTimer);
    idleTimer = setTimeout(() => {
      if (sessionLease?.owner === owner && clock() - sessionLease.last >= IDLE_MS) revoke();
    }, IDLE_MS);
    idleTimer.unref?.();
  };
  const queue = <T>(fn: () => Promise<T>): Promise<T> => {
    const run = desktopTail.then(fn, fn);
    desktopTail = run.catch((): void => undefined);
    return run;
  };
    // Bind queued input to the lease present at submission, not a later grant.
  const queueInput = <T>(fn: () => Promise<T>, mode: DesktopMode = 'direct'): Promise<T> => {
    const submitted = sessionLease;
    return queue(async () => {
      if (!submitted || sessionLease !== submitted || submitted.owner !== owner) throw new Error('DESKTOP_SESSION_NOT_AUTHORIZED');
      if (live().mode !== mode) throw new Error('DESKTOP_MODE_NOT_SUPPORTED');
      return fn();
    });
  };
  const revoke = (): void => {
    if (sessionLease && fullLease === sessionLease) fullLease = undefined;
    if (sessionLease && windowLeases.get(sessionLease.window.id) === sessionLease) windowLeases.delete(sessionLease.window.id);
    sessionLease = undefined;
    actions = 0;
    if (idleTimer) clearTimeout(idleTimer);
    if (expiryTimer) clearTimeout(expiryTimer);
    idleTimer = undefined;
    expiryTimer = undefined;
    ui.dispose();
  };
  const live = (): Lease => {
    const lease = sessionLease;
    if (!lease || lease.owner !== owner) throw new Error('DESKTOP_SESSION_NOT_AUTHORIZED');
    if ((!lease.rememberedFull && clock() >= lease.expires) || clock() - lease.last >= IDLE_MS || actions >= MAX_ACTIONS) {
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
  const check = async (mode: DesktopMode = 'direct'): Promise<DesktopWindow> => {
    const lease = live();
    const window = (await list()).find(
      (w) => w.id === lease.window.id && w.processId === lease.window.processId && w.title === lease.window.title
    );
    if (!window) {
            rememberedWindow = undefined;
      revoke();
      throw new Error('DESKTOP_TARGET_CHANGED');
    }
        if (sessionLease !== lease || live().mode !== mode) throw new Error('DESKTOP_SESSION_NOT_AUTHORIZED');
    if (mode === 'direct') {
      const foreground = (await native({ operation: 'foreground' })).foreground;
      if (foreground !== window.id) throw new Error('DESKTOP_FOREGROUND_CHANGED');
    }
    if (sessionLease !== lease || live() !== lease) throw new Error('DESKTOP_SESSION_NOT_AUTHORIZED');
        lease.last = clock();
    if (lease.rememberedFull) lease.expires = lease.last + IDLE_MS;
    refreshIdleTimeout();
    actions += 1;
    return window;
  };

    const presentPurpose = (purpose?: string): void => {
    if (purpose !== undefined) ui.setPurpose?.(purpose);
  };
  const status = (): DesktopState => {
    try {
      const lease = live();
      return { active: true, window: lease.window, expiresAt: lease.expires, mode: lease.mode, scope: lease.scope };
    } catch {
      return { active: false };
    }
  };
    const api = {
        listWindows: (): Promise<DesktopWindow[]> => queue(list),
    // Main-only identity for the local chat preview, not an agent tool.
    monitorToken: (): object | undefined => sessionLease,
    requestGeneration: (): number => consentGeneration,
        status,
    inspect: (purpose?: string) => queueInput(async () => {
      const target = await check('background');
      presentPurpose(purpose);
      ui.activity?.('Inspect');
      live();
      const result = await native({ operation: 'uiaInspect', ...identity(target) });
            live();
      if (result.ok !== true || !Array.isArray(result.elements)) throw new Error('DESKTOP_BACKGROUND_UNAVAILABLE');
      return { elements: result.elements, bounded: result.bounded === true };
    }, 'background'),
    invoke: (elementId: string, purpose?: string) => queueInput(async () => {
      const target = await check('background');
      presentPurpose(purpose);
      ui.activity?.('Invoke');
      live();
      const result = await native({ operation: 'uiaInvoke', ...identity(target), elementId });
      live();
      if (!result.ok) throw new Error('DESKTOP_BACKGROUND_UNAVAILABLE');
      if (result.point) ui.backgroundPoint?.(result.point.x,result.point.y);
      return { invoked: true };
    }, 'background'),
    setValue: (elementId: string, value: string, purpose?: string) => queueInput(async () => {
      const target = await check('background');
      if (value.length > 2000) throw new Error('DESKTOP_TEXT_LIMIT');
      presentPurpose(purpose);
      ui.activity?.('Set value');
      live();
      const result = await native({ operation: 'uiaSetValue', ...identity(target), elementId, value });
      live();
      if (!result.ok) throw new Error('DESKTOP_BACKGROUND_UNAVAILABLE');
      if (result.point) ui.backgroundPoint?.(result.point.x,result.point.y);
      return { typedCharacters: value.length };
    }, 'background'),
    start: async (id: string, purpose?: string, mode: DesktopMode = 'direct', options: DesktopStartOptions = {}): Promise<DesktopState> => {
      const generation = consentGeneration;
      const scope = options.scope ?? 'window';
      if (scope === 'full_desktop' && mode !== 'direct') throw new Error('DESKTOP_MODE_NOT_SUPPORTED');
      const conflict = (): Lease[] => [...new Set([
        ...(fullLease && fullLease.owner !== owner ? [fullLease] : []),
        ...(scope === 'full_desktop' ? [...windowLeases.values()].filter(l => l.owner !== owner) :
          [...windowLeases.values()].filter(l => l.window.id === id && l.owner !== owner)),
      ])];
      const deadline = Date.now() + Math.max(0, Math.min(20_000, options.waitMs ?? 10_000));
      while (true) {
        try {
          return await queue(async () => {
            if (options.signal?.aborted || generation !== consentGeneration) throw new Error('DESKTOP_SESSION_NOT_AUTHORIZED');
                        status(); // Release expired leases before taking the transition snapshot.
            const previous = sessionLease;
            const conflicting = conflict();
            if (conflicting.length && options.onConflict !== 'request') throw new Error('DESKTOP_IN_USE_BY_OTHER_AGENT');
            const target = (await list()).find(w => w.id === id);
            if (!target || FORBIDDEN_WINDOW.test(target.title)) throw new Error('DESKTOP_WINDOW_NOT_AVAILABLE');
            const sameWindow = rememberedMode === mode && rememberedScope === scope && rememberedWindow?.id === target.id &&
              rememberedWindow.processId === target.processId && rememberedWindow.title === target.title;
            // A full-desktop grant already covers selection of another normal application
            // during the same live grant, but never grants a new scope or a transfer.
            const fullSwitch = previous?.scope === 'full_desktop' && previous.mode === mode && scope === 'full_desktop' &&
              previous.expires > clock() && clock() - previous.last < IDLE_MS && actions < MAX_ACTIONS;
            const rememberedScopeMatch = scope === 'full_desktop' && rememberedFull;
            const decision = !ui.externalAuthorization && !conflicting.length && (sameWindow || fullSwitch || rememberedScopeMatch) ? (rememberedScopeMatch ? 'always' : true) : await ui.approve(target, mode, scope, conflicting.length);
            if (!decision || options.signal?.aborted || generation !== consentGeneration || sessionLease !== previous) throw new Error('DESKTOP_PERMISSION_DENIED');
            const closePrevious = !!previous && previous.window.id !== id && options.previous === 'close';
                        // Closing the previous live lease is covered by the approved switch.
            const still = (await list()).find(w => w.id === id && w.title === target.title && w.processId === target.processId);
            if (!still) throw new Error('DESKTOP_TARGET_CHANGED');
            if (options.signal?.aborted || generation !== consentGeneration || sessionLease !== previous || conflict().some(l => !conflicting.includes(l))) throw new Error('DESKTOP_SESSION_NOT_AUTHORIZED');
            for (const lease of conflict()) lease.stop();
            if (mode === 'direct' && !(await native({ operation: 'focus', ...identity(still) })).ok) throw new Error('DESKTOP_FOCUS_FAILED');
            if (options.signal?.aborted || generation !== consentGeneration || sessionLease !== previous || conflict().length) throw new Error('DESKTOP_SESSION_NOT_AUTHORIZED');
                        if (closePrevious && previous && live() !== previous) throw new Error('DESKTOP_SESSION_NOT_AUTHORIZED');
            // Keep the old lease until the new target has been validated and approved.
                        const previousActions = actions;
            revoke();
            if (fullSwitch) actions = previousActions;
            const now = clock();
            // Switching inside an exclusive grant never extends its original lifetime.
            const persistentFull = decision === 'always' || (fullSwitch && previous?.rememberedFull === true);
            const expires = persistentFull ? now + IDLE_MS : fullSwitch && previous ? previous.expires : now + SESSION_MS;
            sessionLease = { owner, window: still, mode, scope, expires, last: now, rememberedFull: persistentFull,
              stop: () => { consentGeneration += 1; rememberedWindow = undefined; rememberedFull = false; revoke(); } };
            windowLeases.set(id, sessionLease);
            if (scope === 'full_desktop') fullLease = sessionLease;
            try {
              if (mode === 'direct') ui.show(still);
              else {
                if (!ui.showBackground) throw new Error('DESKTOP_BACKGROUND_UNAVAILABLE');
                ui.showBackground(still);
              }
              presentPurpose(purpose);
              ui.activity?.('Ready');
              refreshIdleTimeout();
                            if (!persistentFull) {
                expiryTimer = setTimeout(() => {
                  if (sessionLease && clock() >= sessionLease.expires) revoke();
                }, Math.max(0, expires - now));
                expiryTimer.unref?.();
              }
            } catch (error) { revoke(); throw error; }
            if (persistentFull) rememberedFull = true;
            if (decision === 'always' || sameWindow) { rememberedWindow = still; rememberedMode = mode; rememberedScope = scope; }
            else if (!fullSwitch) rememberedWindow = undefined;
            let previousWindowClose: DesktopState['previousWindowClose'];
            if (closePrevious && previous) {
              try {
                if (options.signal?.aborted || generation !== consentGeneration || !sessionLease) throw new Error('DESKTOP_SESSION_NOT_AUTHORIZED');
                previousWindowClose = (await native({ operation: 'close', ...identity(previous.window) })).ok ? 'requested' : 'failed';
              } catch { previousWindowClose = 'failed'; }
            }
            return { active: !!sessionLease, window: still, expiresAt: expires, mode, scope, ...(previousWindowClose ? {previousWindowClose} : {}) };
          });
        } catch (cause) {
          if (!(cause instanceof Error) || cause.message !== 'DESKTOP_IN_USE_BY_OTHER_AGENT' || options.onConflict !== 'wait' || Date.now() >= deadline) throw cause;
          // Wait outside the shared operation queue, so the current owner can finish.
          await new Promise<void>(resolve => setTimeout(resolve, Math.min(250, Math.max(1, deadline - Date.now()))));
          if (options.signal?.aborted || generation !== consentGeneration) throw new Error('DESKTOP_SESSION_NOT_AUTHORIZED');
        }
      }
    },
    focus: (purpose?: string): Promise<void> =>
      queueInput(async () => {
        const lease = live();
        const target = (await list()).find(
          (w) => w.id === lease.window.id && w.processId === lease.window.processId && w.title === lease.window.title
        );
        if (!target) {
                    rememberedWindow = undefined;
          revoke();
          throw new Error('DESKTOP_TARGET_CHANGED');
        }
        await native({ operation: 'focus', ...identity(target) });
        if ((await native({ operation: 'foreground' })).foreground !== target.id) {
          throw new Error('DESKTOP_FOCUS_FAILED');
        }
                live();
        presentPurpose(purpose);
        ui.activity?.('Focus');
                lease.last = clock();
        if (lease.rememberedFull) lease.expires = lease.last + IDLE_MS;
        refreshIdleTimeout();
      }),
    move: (x: number, y: number, purpose?: string): Promise<void> =>
      queueInput(async () => {
        const target = await check();
        const point = inBounds(target, x, y);
        // Moving the virtual pointer does NOT disturb the human's OS pointer.
                presentPurpose(purpose);
        await ui.move(point.x, point.y, 'Move');
      }),
    click: (x: number, y: number, button: DesktopButton, count: 1 | 2, purpose?: string): Promise<void> =>
      queueInput(async () => {
        const target = await check();
        const point = inBounds(target, x, y);
                presentPurpose(purpose);
        await ui.move(point.x, point.y, button === 'right' ? 'Right click' : 'Click');
        live();
        await native({ operation: 'click', ...identity(target), ...point, button, count });
      }),
    drag: (fromX: number, fromY: number, toX: number, toY: number, button: 'left' | 'right', purpose?: string): Promise<void> =>
      queueInput(async () => {
        const target = await check();
        const from = inBounds(target, fromX, fromY);
        const to = inBounds(target, toX, toY);
                presentPurpose(purpose);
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
    scroll: (x: number, y: number, amount: number, purpose?: string): Promise<void> =>
      queueInput(async () => {
        const target = await check();
        const point = inBounds(target, x, y);
                presentPurpose(purpose);
        await ui.move(point.x, point.y, 'Scroll');
        live();
        await native({ operation: 'scroll', ...identity(target), ...point, amount });
      }),
    typeText: (text: string, purpose?: string): Promise<void> =>
      queueInput(async () => {
        const target = await check();
        if (text.length === 0 || text.length > 2000) throw new Error('DESKTOP_TEXT_LIMIT');
        const inspected = await native({ operation: 'isPassword' });
        if (inspected.isPassword !== false) throw new Error('DESKTOP_SENSITIVE_FIELD_BLOCKED');
        live();
                presentPurpose(purpose);
        ui.activity?.('Typing');
        await native({ operation: 'type', ...identity(target), text });
      }),
    key: (key: Extract<NativeRequest, { operation: 'key' }>['key'], purpose?: string): Promise<void> =>
      queueInput(async () => {
        const target = await check();
        if ((await native({ operation: 'isPassword' })).isPassword !== false) {
          throw new Error('DESKTOP_SENSITIVE_FIELD_BLOCKED');
        }
        live();
                presentPurpose(purpose);
        ui.activity?.('Keyboard');
        await native({ operation: 'key', ...identity(target), key });
      }),
        captureFull: (purpose?: string) => queueInput(async () => {
      if (live().scope !== 'full_desktop') throw new Error('DESKTOP_FULL_SCOPE_REQUIRED');
      const target = await check();
      if ((await native({ operation: 'isPassword' })).isPassword !== false) throw new Error('DESKTOP_SENSITIVE_FIELD_BLOCKED');
      live();
      presentPurpose(purpose);
      ui.activity?.('Full screenshot');
      ui.hide();
      try {
        const result = await native({ operation: 'fullCapture', ...identity(target) });
        live();
        if (!result.png || result.png.length > 5_000_000) throw new Error('DESKTOP_CAPTURE_UNAVAILABLE');
        return { png: result.png, width: result.width, height: result.height, x: result.x, y: result.y };
      } finally { if (sessionLease?.owner === owner) ui.show(target); }
    }),
    capture: (purpose?: string): Promise<string> =>
      queueInput(async () => {
        const window = await check();
        if ((await native({ operation: 'isPassword' })).isPassword !== false) {
          throw new Error('DESKTOP_SENSITIVE_FIELD_BLOCKED');
        }
        live();
        const width = Math.min(window.width, 1920);
        const height = Math.min(window.height, 1080);
        if (width * height > 2_100_000) throw new Error('DESKTOP_CAPTURE_TOO_LARGE');
                presentPurpose(purpose);
        ui.activity?.('Screenshot');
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
                    live();
          if (!result.png || result.png.length > 5_000_000) throw new Error('DESKTOP_CAPTURE_UNAVAILABLE');
          return result.png;
        } finally {
          if (sessionLease?.owner === owner) ui.show(window);
        }
      }),
        stop: (): void => { consentGeneration += 1; rememberedWindow = undefined; rememberedFull = false; revoke(); },
        dispose: (): void => { consentGeneration += 1; rememberedWindow = undefined; rememberedFull = false; revoke(); },
  };
  const batch = async (steps: DesktopAction[], screenshot: boolean, signal?: AbortSignal, purpose?: string): Promise<{ completed: number; png?: string; error?: string }> => {
    if (steps.length < 1 || steps.length > 4) throw new Error('DESKTOP_BATCH_LIMIT');
    const lease = live();
    let completed = 0;
    const assertActive = () => {
      if (signal?.aborted || sessionLease !== lease) throw new Error('DESKTOP_SESSION_NOT_AUTHORIZED');
      live();
    };
    try {
      for (const step of steps) {
        assertActive();
        // Each step passes the same window, foreground and sensitive-field checks as a standalone call.
        switch (step.kind) {
          case 'click': await api.click(step.x, step.y, step.button, step.count, purpose); break;
          case 'move': await api.move(step.x, step.y, purpose); break;
          case 'scroll': await api.scroll(step.x, step.y, step.amount, purpose); break;
          case 'type': await api.typeText(step.text, purpose); break;
          case 'key': await api.key(step.key, purpose); break;
          case 'drag': await api.drag(step.fromX, step.fromY, step.toX, step.toY, step.button, purpose); break;
        }
        completed += 1;
      }
      assertActive();
      return screenshot ? { completed, png: await api.capture(purpose) } : { completed };
    } catch (cause) {
      const code = cause instanceof Error && /^DESKTOP_[A-Z0-9_]+$/u.test(cause.message) ? cause.message : 'DESKTOP_OPERATION_FAILED';
      return { completed, error: code };
    }
  };
  return { ...api, batch };
};
