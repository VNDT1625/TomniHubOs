/** Local game window. Only activated by the reviewed installed Pet package. */
import path from 'node:path';
import { app, BrowserWindow, ipcMain, screen, type IpcMainEvent, type IpcMainInvokeEvent } from 'electron';
import i18n from '@process/services/i18n';
import { setPetNotifyHook } from '../../common/adapter/main';
import { focusTrayConversation } from '../utils/tray';
import type { PetSize } from './petTypes';
import { getSystemInfoService } from '../system/systemInfoService';
import { evaluatePressure, initialPressure } from './fishingPressure';
import { getFishingCloudClient } from './fishingCloudClient';

const PRELOAD_DIR = path.join(__dirname, '..', '..', 'preload');
const RENDERER_DIR = path.join(__dirname, '..', '..', 'renderer', 'pet');
// IPC channel literals keep the preload/main contract statically auditable.
let onlineEpoch=0;
export function invalidatePetOnlineAccount():void {
  onlineEpoch++;
  getFishingCloudClient()?.cancel();
  sendState();
}
async function onlineCommand(event:IpcMainInvokeEvent,operation:unknown,input:unknown){
  const win=game;
  if(!win||win.isDestroyed()||event.sender!==win.webContents||event.senderFrame!==event.sender.mainFrame)return {ok:false,code:'DENIED'};
  if(operation!=='stop'&&(!win.isVisible()||win.isMinimized()||pressure.mode==='paused'))return {ok:false,code:'PAUSED'};
  const client=getFishingCloudClient();
  if(!client)return {ok:false,code:'NOT_CONFIGURED'};
  const epoch=onlineEpoch;
  const result=await client.invoke(operation,input);
  return game===win&&!win.isDestroyed()&&epoch===onlineEpoch?result:{ok:false,code:'ACCOUNT_CHANGED'};
}
let game: BrowserWindow | null = null;
let size: PetSize = 280;
let pinned = false;
let dnd = false;
let permissionAlerts = true;
type Notice = { id: string; kind: 'permission' | 'finished' | 'error' | 'stopped' };
let notices: Notice[] = [];
let pressure = initialPressure();
let unsubscribePressure: (() => void) | undefined;
function stopPressure(): void {
  unsubscribePressure?.();
  unsubscribePressure = undefined;
  pressure = initialPressure();
}

export function isPetSupported(): boolean {
  return !(process.platform === 'linux' && app.commandLine.getSwitchValue('ozone-platform') === 'headless');
}
function bounds(preset: PetSize, win?: BrowserWindow): Electron.Rectangle {
  const area = (win ? screen.getDisplayMatching(win.getBounds()) : screen.getPrimaryDisplay()).workArea;
  const width = Math.min(area.width, preset + 120);
  const height = Math.min(area.height, preset + 180);
  const old = win?.getBounds();
  return {
    width, height,
    x: Math.max(area.x, Math.min(old?.x ?? area.x + area.width - width - 20, area.x + area.width - width)),
    y: Math.max(area.y, Math.min(old?.y ?? area.y + area.height - height - 20, area.y + area.height - height)),
  };
}
function sendState(): void {
  if (game && !game.isDestroyed() && !game.webContents.isDestroyed()) {
    game.webContents.send('pet:game-state', { pinned, notices: dnd ? [] : notices, language: i18n.language || 'en-US', pressure: pressure.mode, onlineEpoch });
  }
}
function command(event: IpcMainEvent, action: unknown): void {
  const win = game;
  if (!win || win.isDestroyed() || event.sender !== win.webContents || event.senderFrame !== event.sender.mainFrame) return;
  if (action === 'pin') {
    pinned = !pinned;
    win.setAlwaysOnTop(pinned);
    sendState();
  } else if (action === 'minimize') {
    win.minimize();
  } else if (action === 'hide') {
    win.hide();
  } else if (action === 'ready') {
    sendState();
  } else if (action === 'open-notice') {
    const notice = notices[0];
    if (notice && focusTrayConversation(notice.id)) {
      notices = notices.slice(1);
      sendState();
    }
  } else if (action === 'dismiss-notice') {
    if (notices[0]?.kind === 'permission') return;
    notices = notices.slice(1);
    sendState();
  }
}
function receiveAgentEvent(name: string, data: unknown): void {
  if (!data || typeof data !== 'object' || Array.isArray(data)) return;
  const event = data as Record<string, unknown>;
  const id = event.conversation_id ?? event.session_id;
  if (typeof id !== 'string' || !/^[a-zA-Z0-9_-]{1,160}$/.test(id)) return;
  let kind: Notice['kind'] | undefined;
  if (name === 'conversation.native.response-stream' && event.type === 'permission' && permissionAlerts) kind = 'permission';
  if (name === 'confirmation.add' && permissionAlerts) kind = 'permission';
  if (name === 'conversation.native.turn-completed') {
    if (event.status === 'finished' && event.state !== 'error' && event.state !== 'stopped') kind = 'finished';
    else if (event.status === 'error' || event.state === 'error') kind = 'error';
    else if (event.status === 'stopped' || event.state === 'stopped' || event.status === 'cancelled') kind = 'stopped';
  }
  if (!kind) return;
  const notice: Notice = { id, kind };
  notices = [notice, ...notices.filter(item => item.id !== id)].slice(0, 20);
  notices.sort((a, b) => Number(b.kind === 'permission') - Number(a.kind === 'permission'));
  if (!dnd && game && !game.isDestroyed() && game.isVisible() && !game.isFocused()) game.flashFrame(true);
  sendState();
}
export function createPetWindow(): void {
  if (!isPetSupported()) return;
  if (game && !game.isDestroyed()) { showPetWindow(); return; }
  const win = new BrowserWindow({
    ...bounds(size), title: 'Tomny · Fishing Retreat', show: false, frame: false,
    resizable: false, alwaysOnTop: pinned, skipTaskbar: false, backgroundColor: '#172b32',
    webPreferences: { preload: path.join(PRELOAD_DIR, 'petPreload.js'), contextIsolation: true, sandbox: true,
      nodeIntegration: false, webSecurity: true, partition: 'persist:tomny-pet-game-v1', backgroundThrottling: true },
  });
  game = win;
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-navigate', (event) => event.preventDefault());
  win.webContents.on('will-attach-webview', (event) => event.preventDefault());
    ipcMain.on('pet:game-command', command);
  ipcMain.handle('pet:fishing-online',onlineCommand);
  win.on('hide',()=>getFishingCloudClient()?.cancel());
  win.on('minimize',()=>getFishingCloudClient()?.cancel());
    setPetNotifyHook(receiveAgentEvent);
  unsubscribePressure = getSystemInfoService().onPressureSample(sample => {
    const previous = pressure.mode;
    pressure = evaluatePressure(pressure, sample);
        if (pressure.mode==='paused'&&previous!==pressure.mode)getFishingCloudClient()?.cancel();
    if (previous !== pressure.mode) sendState();
  });
  win.on('focus', () => win.flashFrame(false));
  win.once('ready-to-show', () => { if (game === win && !win.isDestroyed()) win.showInactive(); });
  win.on('closed', () => {
    if (game !== win) return;
    game = null;
    ipcMain.removeListener('pet:game-command', command);
    ipcMain.removeHandler('pet:fishing-online');
    getFishingCloudClient()?.cancel();
        setPetNotifyHook(null);
    stopPressure();
    notices = [];
  });
  const dev = process.env.ELECTRON_RENDERER_URL;
  const loading = !app.isPackaged && dev ? win.loadURL(dev + '/pet/pet.html') : win.loadFile(path.join(RENDERER_DIR, 'pet.html'));
  void loading.catch(error => {
    console.error('[Pet] Game load failed:', error);
    if (!win.isDestroyed()) win.destroy();
  });
}
export function destroyPetWindow(): void {
  const win = game;
  game = null;
  ipcMain.removeListener('pet:game-command', command);
    ipcMain.removeHandler('pet:fishing-online');
    getFishingCloudClient()?.cancel();
    setPetNotifyHook(null);
  stopPressure();
  notices = [];
  if (win && !win.isDestroyed()) win.destroy();
}
export function showPetWindow(): void {
  if (!game || game.isDestroyed()) return;
  if (game.isMinimized()) game.restore();
  game.show();
  game.focus();
  sendState();
}
export function hidePetWindow(): void {
  if (game && !game.isDestroyed()) game.hide();
}
export function togglePetWindow(): void {
  if (!game || game.isDestroyed()) return;
  if (game.isVisible() && !game.isMinimized()) hidePetWindow();
  else showPetWindow();
}
export function resizePetWindow(next: PetSize): void {
  if (![200, 280, 360].includes(next)) return;
  size = next;
  if (game && !game.isDestroyed()) game.setBounds(bounds(size, game));
}
export function setPetDndMode(next: boolean): void { dnd = next; sendState(); }
export function setPetConfirmEnabled(next: boolean): void {
  permissionAlerts = next;
  if (!next) notices = notices.filter(n => n.kind !== 'permission');
  sendState();
}
