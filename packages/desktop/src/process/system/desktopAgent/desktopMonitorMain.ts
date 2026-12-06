/** Main-owned chat monitor. No web, remote or MCP access to preview frames. */
import { desktopCapturer, ipcMain, type IpcMainInvokeEvent } from 'electron';
import type { DesktopMonitorFrame, DesktopMonitorSession } from '@/common/types/platform/desktopMonitor';

import type { DesktopState } from './desktopController';
import { windowsDesktopNative } from './desktopNative';

export type DesktopMonitorBinding = { conversationId: string; active: () => boolean };
type Entry = {
  binding: DesktopMonitorBinding;
  sessionId: string;
  agentName: string;
  status: () => DesktopState;
  stop: () => void;
  token: () => object | undefined;
  action: string;
  purpose: string;
  frameBusy: boolean;
    lastFrameAt: number;
  pointer?: { x: number; y: number };
};
const sessions = new Map<string, Entry>();
const validId = (v: unknown): v is string => typeof v === 'string' && /^[A-Za-z0-9._:@-]{1,200}$/u.test(v);
const authorized = (entry: Entry, conversationId: string): boolean => {
  try { return entry.binding.conversationId === conversationId && entry.binding.active(); }
  catch { return false; }
};
export function registerDesktopMonitorSession(binding: DesktopMonitorBinding, sessionId: string, agentName: string, controller: Pick<Entry, 'status' | 'stop' | 'token'>) {
  if (!validId(binding.conversationId) || !validId(sessionId)) return;
  const entry: Entry = { binding, sessionId, agentName: agentName.slice(0, 40), ...controller, action: 'Ready', purpose: '', frameBusy: false, lastFrameAt: 0 };
  sessions.set(sessionId, entry);
  return {
    update(action?: string, purpose?: string) {
      if (sessions.get(sessionId) !== entry) return;
      if (action !== undefined) { entry.action = action.slice(0, 32); if (action === 'Ready') entry.pointer = undefined; }
      if (purpose !== undefined) entry.purpose = purpose.slice(0, 80);
    },
        updatePoint(x: number, y: number) {
      if (sessions.get(sessionId) !== entry) return;
      const window = entry.status().window;
      if (!window || !Number.isFinite(x) || !Number.isFinite(y) || x < window.x || y < window.y || x >= window.x+window.width || y >= window.y+window.height) { entry.pointer = undefined; return; }
      entry.pointer = { x: (x-window.x)/window.width, y: (y-window.y)/window.height };
    },
    remove() { if (sessions.get(sessionId) === entry) sessions.delete(sessionId); },
  };
}
function snapshot(conversationId: string): DesktopMonitorSession[] {
  const result: DesktopMonitorSession[] = [];
  for (const entry of sessions.values()) {
    if (!authorized(entry, conversationId)) continue;
    const state = entry.status();
    if (!state.active || !state.window || !state.mode || !state.scope || !state.expiresAt) continue;
    result.push({ sessionId: entry.sessionId, windowId: state.window.id, title: state.window.title,
      agentName: entry.agentName, mode: state.mode, scope: state.scope, expiresAt: state.expiresAt, action: entry.action, purpose: entry.purpose, ...(entry.pointer ? { pointer: entry.pointer } : {}) });
  }
  return result.slice(0, 32);
}
const getEntry = (input: unknown): Entry | undefined => {
  if (!input || typeof input !== 'object') return;
  const { sessionId, conversationId } = input as Record<string, unknown>;
  if (!validId(sessionId) || !validId(conversationId)) return;
  const entry = sessions.get(sessionId);
  if (entry && authorized(entry, conversationId)) return entry;
};
async function frame(entry: Entry): Promise<DesktopMonitorFrame> {
  const token = entry.token();
  const state = entry.status();
  const target = state.window;
  if (!token || !state.active || !target || entry.frameBusy || Date.now() - entry.lastFrameAt < 900) return null;
  entry.frameBusy = true;
  entry.lastFrameAt = Date.now();
  const active = () => sessions.get(entry.sessionId) === entry && authorized(entry, entry.binding.conversationId) && entry.token() === token && entry.status().active;
  const matches = async () => (await windowsDesktopNative({ operation: 'windows' })).windows?.some(w => w.id === target.id && w.processId === target.processId && w.title === target.title);
  try {
    if (!active() || !(await matches()) || !active()) return null;
    // Electron's native window capturer provides thumbnails of individual windows.
    // Never fall back to a screen crop, which could expose unrelated windows.
    const sources = await desktopCapturer.getSources({ types: ['window'], thumbnailSize: { width: 960, height: 540 }, fetchWindowIcons: false });
    const source = sources.find(s => s.id.split(':')[0] === 'window' && s.id.split(':')[1] === target.id);
    if (!source || source.thumbnail.isEmpty() || !active() || !(await matches()) || !active()) return null;
    const png = source.thumbnail.toPNG().toString('base64');
    if (!png || png.length > 2_500_000) return null;
    return { sessionId: entry.sessionId, windowId: target.id, png, capturedAt: Date.now() };
  } catch { return null; } finally { entry.frameBusy = false; }
}
let registered = false;
export function registerDesktopMonitorBridge(isTrustedDesktopRendererSender: (event: IpcMainInvokeEvent) => boolean): void {
  if (registered) return;
  registered = true;
  ipcMain.handle('desktop-monitor.snapshot', (event, conversationId: unknown) =>
    isTrustedDesktopRendererSender(event) && validId(conversationId) ? snapshot(conversationId) : []);
  ipcMain.handle('desktop-monitor.frame', async (event, input: unknown) => {
    if (!isTrustedDesktopRendererSender(event)) return null;
    const entry = getEntry(input);
    if (!entry) return null;
    const result = await frame(entry);
    return isTrustedDesktopRendererSender(event) && getEntry(input) === entry ? result : null;
  });
  ipcMain.handle('desktop-monitor.stop', (event, input: unknown) => {
    if (!isTrustedDesktopRendererSender(event)) return false;
    const entry = getEntry(input);
    if (!entry) return false;
    entry.stop();
    return true;
  });
}
