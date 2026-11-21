/** Transparent, click-through second pointer representing the agent, not a second HID mouse. */
import { BrowserWindow, dialog, globalShortcut, screen } from 'electron';
import type { DesktopUi } from './desktopController';
import type { DesktopWindow } from './desktopNative';

export const DESKTOP_STOP_SHORTCUT = 'Control+Alt+Shift+Escape';
const WIDTH = 176;
const HEIGHT = 66;
const HTML = `<!doctype html><html><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'">
<style>
html,body{margin:0;background:transparent;overflow:hidden;font:12px system-ui,sans-serif}
.tip{position:absolute;left:8px;top:5px;width:16px;height:21px;clip-path:polygon(0 0,100% 65%,57% 71%,42% 100%,26% 78%,0 94%);
background:#55d8fa;filter:drop-shadow(0 1px 2px black)}
.ring{position:absolute;left:5px;top:2px;width:25px;height:25px;border:2px solid #55d8fa;border-radius:50%;opacity:.5}
.label{position:absolute;left:38px;top:8px;padding:5px 8px;background:#102b40;color:#d9f8ff;border:1px solid #55d8fa;
border-radius:8px;font-weight:700;white-space:nowrap}
.stop{position:absolute;left:8px;top:42px;color:white;background:#15364c;padding:3px 7px;border-radius:5px}
</style></head><body><div class="ring"></div><div class="tip"></div>
<div class="label">AGENT POINTER</div><div class="stop">Ctrl+Alt+Shift+Esc: STOP</div></body></html>`;

export const createDesktopOverlay = (stop: () => void): DesktopUi => {
  let overlay: BrowserWindow | undefined;
  let ownsShortcut = false;
  let lastPoint: { x: number; y: number } | undefined;
  let cancelMotion: (() => void) | undefined;
  const position = (x: number, y: number): void => {
    const point = screen.screenToDipPoint({ x, y });
    overlay?.setBounds(
      {
        x: Math.round(point.x - 9),
        y: Math.round(point.y - 8),
        width: WIDTH,
        height: HEIGHT,
      },
      false
    );
  };
  const dispose = (): void => {
    cancelMotion?.();
    cancelMotion = undefined;
    if (ownsShortcut) globalShortcut.unregister(DESKTOP_STOP_SHORTCUT);
    ownsShortcut = false;
    if (overlay && !overlay.isDestroyed()) overlay.destroy();
    overlay = undefined;
  };
  return {
    approve: async (window: DesktopWindow): Promise<boolean> => {
      const answer = await dialog.showMessageBox({
        type: 'warning',
        title: 'Tomny Computer Use',
        message: 'Allow this agent to control the selected Windows application?',
        detail: [
          window.title,
          'Mouse clicks, drag/drop, scrolling and typing can change data inside the app.',
          'Session duration: 5 minutes maximum; idle timeout: 90 seconds.',
          'The agent uses the shared system mouse for real clicks.',
          'Press Ctrl+Alt+Shift+Esc at any time to stop.',
        ].join('\n'),
        buttons: ['Allow computer control', 'Cancel'],
        defaultId: 1,
        cancelId: 1,
        noLink: true,
      });
      return answer.response === 0;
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
        void overlay.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(HTML));
        if (!globalShortcut.isRegistered(DESKTOP_STOP_SHORTCUT)) {
          ownsShortcut = globalShortcut.register(DESKTOP_STOP_SHORTCUT, stop);
          if (!ownsShortcut) {
            dispose();
            throw new Error('DESKTOP_EMERGENCY_STOP_UNAVAILABLE');
          }
        } else {
          dispose();
          throw new Error('DESKTOP_EMERGENCY_STOP_UNAVAILABLE');
        }
      }
      const x = lastPoint?.x ?? window.x + 30;
      const y = lastPoint?.y ?? window.y + 40;
      position(x, y);
      overlay.showInactive();
    },
    move: (x, y): Promise<void> => {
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
