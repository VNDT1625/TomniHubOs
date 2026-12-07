/** Transparent, click-through second pointer representing the agent, not a second HID mouse. */
import { BrowserWindow, globalShortcut, screen } from 'electron';
import { requestInAppPermission } from './appPermissionPrompt';
import type { DesktopUi } from './desktopController';
import type { DesktopWindow } from './desktopNative';

export const DESKTOP_STOP_SHORTCUT = 'Control+Alt+Shift+Escape';
const stopHandlers = new Set<() => void>();
const registerStop = (stop: () => void): void => {
  if (stopHandlers.has(stop)) return;
  if (!stopHandlers.size && (globalShortcut.isRegistered(DESKTOP_STOP_SHORTCUT) || !globalShortcut.register(DESKTOP_STOP_SHORTCUT, () => {
    for (const handler of [...stopHandlers]) { try { handler(); } catch { /* Stop all other sessions as well. */ } }
  }))) throw new Error('DESKTOP_EMERGENCY_STOP_UNAVAILABLE');
  stopHandlers.add(stop);
};
const unregisterStop = (stop: () => void): void => {
  if (stopHandlers.delete(stop) && !stopHandlers.size) globalShortcut.unregister(DESKTOP_STOP_SHORTCUT);
};
// Transparent viewport is bounded; the visible card sizes to its text.
const WIDTH = 364;
const HEIGHT = 108;
export const DESKTOP_PURPOSE_MIN_MS = 30_000;
export type DesktopOverlayIdentity = { agentName?: string; purpose?: string };
const cleanLabel = (value: string | undefined, fallback: string, limit: number): string =>
  (value ?? '').replace(/[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/gu, ' ').trim().slice(0, limit) || fallback;
const escapeHtml = (value: string): string => value.replace(/[&<>"']/gu, char =>
  ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]!);
const agentColor = (name: string): string => {
  const colors: Record<string, string> = { muse: '#a78bfa', chatgpt: '#34d399', claude: '#fb923c', codex: '#60a5fa', gemini: '#818cf8' };
  return Object.hasOwn(colors, name.toLowerCase()) ? colors[name.toLowerCase()] : '#38bdf8';
};
export const buildDesktopOverlayHtml = (identity: DesktopOverlayIdentity = {}): string => {
  const name = cleanLabel(identity.agentName, 'Tomny Agent', 40);
  const purpose = cleanLabel(identity.purpose, 'Desktop control', 120);
  const color = agentColor(name);
  return `<!doctype html><html><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'">
<style>
html,body{margin:0;background:transparent;overflow:hidden;font:12px "Segoe UI",system-ui,sans-serif}
body{--accent:${color}}
.tip{position:absolute;left:8px;top:8px;width:20px;height:26px;filter:drop-shadow(0 2px 3px #0009)}
.tip svg{width:100%;height:100%;display:block;overflow:visible}
.card{position:absolute;left:35px;top:12px;width:max-content;min-width:160px;max-width:310px;box-sizing:border-box;padding:8px 10px 7px;background:#101827f5;color:#f8fafc;border:1px solid #ffffff24;border-left:2px solid var(--accent);border-radius:9px;box-shadow:0 3px 9px #0005}
.head{display:flex;align-items:center;justify-content:space-between;gap:6px}
.name{font-weight:650;font-size:13px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;min-width:0}
.action{color:var(--accent);font-size:11px;white-space:nowrap;flex-shrink:0}
.purpose{margin-top:4px;color:#cbd5e1;font-size:12px;line-height:16px;white-space:normal;overflow-wrap:anywhere;overflow:hidden;display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:2;max-height:32px}
.stop{margin-top:4px;color:#94a3b8;font-size:9px;white-space:nowrap}
body.idle .tip{display:none}
body.idle.purpose-expired .card{display:none}
body.flip-x .tip{left:auto;right:8px}
body.flip-x .card{left:auto;right:35px}
body.flip-y .tip{top:auto;bottom:12px}
body.flip-y .card{top:auto;bottom:6px}
</style></head><body>
<div class="tip"><svg viewBox="0 0 20 26" xmlns="http://www.w3.org/2000/svg"><path d="M1 1 L1 23 L7 17 L12 25 L16 22 L11 14 L19 13 Z" fill="${color}" stroke="#f8fafc" stroke-width="1.1" stroke-linejoin="round"/></svg></div>
<div class="card"><div class="head"><span class="name">${escapeHtml(name)}</span><span class="action" id="action">Ready</span></div><div class="purpose" id="purpose">${escapeHtml(purpose)}</div><div class="stop">Ctrl+Alt+Shift+Esc · Stop</div></div>
</body></html>`;
};

export const createDesktopOverlay = (stop: () => void, identity: DesktopOverlayIdentity = {}): DesktopUi => {
  let overlay: BrowserWindow | undefined;
  let ownsShortcut = false;
  let lastPoint: { x: number; y: number } | undefined;
  let cancelMotion: (() => void) | undefined;
  let idleTimer: ReturnType<typeof setTimeout> | undefined;
  let purposeTimer: ReturnType<typeof setTimeout> | undefined;
  let purposeHeld = false;
    let action = 'Ready';
  let currentPurpose = cleanLabel(identity.purpose, 'Desktop control', 120);
  let idle = false;
  let flipX = false;
  let flipY = false;
  let loaded = false;
  const syncPresentation = (): void => {
    if (!loaded || !overlay || overlay.isDestroyed()) return;
    const classes = [idle ? 'idle' : '', purposeHeld ? '' : 'purpose-expired', flipX ? 'flip-x' : '', flipY ? 'flip-y' : ''].filter(Boolean).join(' ');
    void overlay.webContents.executeJavaScript(
      'document.body.className = ' + JSON.stringify(classes) + '; document.getElementById("action").textContent = ' + JSON.stringify(action) + '; document.getElementById("purpose").textContent = ' + JSON.stringify(currentPurpose) + ';'
    ).catch((): undefined => undefined);
  };
  const holdPurpose = (): void => {
    if (purposeTimer) clearTimeout(purposeTimer);
    purposeHeld = true;
    purposeTimer = setTimeout(() => {
      purposeTimer = undefined;
      purposeHeld = false;
      syncPresentation();
    }, DESKTOP_PURPOSE_MIN_MS);
    purposeTimer.unref?.();
  };
  const setPurpose = (purpose: string): void => {
    const next = cleanLabel(purpose, '', 120);
    if (!next) return;
    currentPurpose = next;
    holdPurpose();
    syncPresentation();
  };
  const activity = (label: string): void => {
    action = cleanLabel(label, 'Working', 18);
    idle = false;
    if (idleTimer) clearTimeout(idleTimer);
    syncPresentation();
    idleTimer = setTimeout(() => { idle = true; action = 'Idle'; syncPresentation(); }, 2200);
    idleTimer.unref?.();
  };
  const position = (x: number, y: number): void => {
    const point = screen.screenToDipPoint({ x, y });
    const bounds = screen.getDisplayNearestPoint(point).bounds;
    const nextFlipX = point.x + WIDTH - 8 > bounds.x + bounds.width;
    const nextFlipY = point.y + HEIGHT - 8 > bounds.y + bounds.height;
    if (nextFlipX !== flipX || nextFlipY !== flipY) {
      flipX = nextFlipX;
      flipY = nextFlipY;
      syncPresentation();
    }
    overlay?.setBounds({
      x: Math.round(point.x - (flipX ? WIDTH - 28 : 8)),
      y: Math.round(point.y - (flipY ? HEIGHT - 38 : 8)),
      width: WIDTH, height: HEIGHT,
    }, false);
  };
  const dispose = (): void => {
    cancelMotion?.();
        cancelMotion = undefined;
    if (idleTimer) clearTimeout(idleTimer);
    idleTimer = undefined;
    if (purposeTimer) clearTimeout(purposeTimer);
    purposeTimer = undefined;
    purposeHeld = false;
    loaded = false;
        action = 'Ready';
    currentPurpose = cleanLabel(identity.purpose, 'Desktop control', 120);
    idle = false;
    lastPoint = undefined;
    if (ownsShortcut) unregisterStop(stop);
    ownsShortcut = false;
    if (overlay && !overlay.isDestroyed()) overlay.destroy();
    overlay = undefined;
  };
  return {
    approve: async (window: DesktopWindow, mode = 'direct', scope = 'window', transferCount = 0, persistentClient = false): Promise<boolean | 'always'> => {
            const answer = await requestInAppPermission({
        title: 'Tomny Desktop',
        message: scope === 'full_desktop' ? 'Allow exclusive control of the full Desktop?' : 'Allow this agent to control the selected Windows application?',
        detail: [
                    window.title,
          ...(scope === 'full_desktop' ? ['Full Desktop: this agent can select other non-protected application windows and capture the entire visible desktop. The shared mouse and keyboard are used.'] : []),
          ...(transferCount ? ['This will stop ' + transferCount + ' other Desktop agent session(s). Continue only if you want to transfer control.'] : []),
          mode === 'background' ? 'This session allows reading supported UI elements, invoking buttons and setting values in the approved window. App content may be sent to the AI model.' : 'This session allows mouse clicks, drag/drop, scrolling, typing, keyboard shortcuts and screenshots within this window without further prompts. Screenshots may be sent to the AI model.',
                    'Allow once: up to 5 minutes. Always allow: saved authorization; idle control is released after 90 seconds.',
          persistentClient ? (scope === 'full_desktop' ? 'Always allow saves exclusive Desktop control for this authenticated client, including reconnects and restarts.' : 'Always allow saves this control mode for this authenticated client across ordinary application windows. It does not grant full Desktop or another control mode.') : 'Always allow is limited to the current connection. No persistent grant without an authenticated client.',
          'To revoke saved control, disable Desktop permission or revoke the OAuth client in Settings.',
          mode === 'background' ? 'Tomny does not send physical mouse or keyboard input; the application itself may activate windows.' : 'The agent uses the shared system mouse for real clicks.',
          'If you explicitly request a switch with previous=close, Tomny sends a normal window close to the prior authorized window; the target app may prompt to save changes.',
          'Press Ctrl+Alt+Shift+Esc at any time to stop.',
        ].join('\n'),
                                buttons: ['Allow once', persistentClient ? 'Always allow (this client)' : 'Always allow (this connection)', 'Deny'],
                cancelId: 2,
      });
            return answer.response === 1 ? 'always' : answer.response === 0;
        },
    showBackground: (): void => {
      registerStop(stop);
      ownsShortcut = true;
    },
    show: (window): void => {
      if (!overlay || overlay.isDestroyed()) {
        overlay = new BrowserWindow({
          width: WIDTH,
          height: HEIGHT,
          frame: false,
          transparent: true,
          backgroundColor: '#00000000',
          skipTaskbar: true,
          hasShadow: false,
          alwaysOnTop: true,
          focusable: false,
          resizable: false,
          show: false,
          webPreferences: { nodeIntegration: false, contextIsolation: true, sandbox: true },
        });
        overlay.setIgnoreMouseEvents(true, { forward: true });
        overlay.setAlwaysOnTop(true, 'pop-up-menu');
                const current = overlay;
        void current.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(buildDesktopOverlayHtml(identity))).then(() => {
          if (overlay !== current || current.isDestroyed()) return;
          loaded = true;
          // Count the minimum visible period from first paint, not from window creation.
          if (identity.purpose?.trim() || purposeHeld) holdPurpose();
          syncPresentation();
        }).catch((): undefined => undefined);
        activity('Ready');
                try { registerStop(stop); ownsShortcut = true; }
        catch (cause) { dispose(); throw cause; }
      }
      const x = lastPoint?.x ?? window.x + 30;
      const y = lastPoint?.y ?? window.y + 40;
      position(x, y);
      overlay.showInactive();
    },
        activity,
    setPurpose,
    move: (x, y, label): Promise<void> => {
      activity(label);
      cancelMotion?.();
      cancelMotion = undefined;
      const from = lastPoint ?? { x, y };
      if (!overlay || overlay.isDestroyed() || (from.x === x && from.y === y)) {
        lastPoint = { x, y };
        position(x, y);
        return Promise.resolve();
      }
      return new Promise<void>((resolve) => {
        const start = Date.now();
        const timer = setInterval(() => {
          if (!overlay || overlay.isDestroyed()) {
            clearInterval(timer);
            cancelMotion = undefined;
            resolve();
            return;
          }
          const t = Math.min(1, (Date.now() - start) / 180);
          const eased = t * t * (3 - 2 * t);
          lastPoint = {
            x: Math.round(from.x + (x - from.x) * eased),
            y: Math.round(from.y + (y - from.y) * eased),
          };
          position(lastPoint.x, lastPoint.y);
          if (t >= 1) {
            clearInterval(timer);
            cancelMotion = undefined;
            resolve();
          }
        }, 16);
        cancelMotion = () => {
          clearInterval(timer);
          resolve();
        };
      });
    },
    hide: (): void => {
      if (overlay && !overlay.isDestroyed()) overlay.hide();
    },
    dispose,
  };
};
