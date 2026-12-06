/**
 * @license
 * Copyright 2025 Tomny (github.com/VNDT1625/OmniAgent)
 * SPDX-License-Identifier: Apache-2.0
 */

import { contextBridge, ipcRenderer } from 'electron';

contextBridge.exposeInMainWorld('petGame', {
  command: (action: 'pin' | 'minimize' | 'hide' | 'ready' | 'open-notice' | 'dismiss-notice') => ipcRenderer.send('pet:game-command', action),
    online: (operation: unknown, input: unknown): Promise<unknown> => ipcRenderer.invoke('pet:fishing-online', operation, input),
  onState: (cb: (data: unknown) => void) => {
    ipcRenderer.on('pet:game-state', (_event, data: unknown) => cb(data));
  },
});

contextBridge.exposeInMainWorld('petAPI', {
  onStateChange: (cb: (state: string) => void) => {
    ipcRenderer.on('pet:state-changed', (_e, state: string) => cb(state));
  },
  onEyeMove: (cb: (data: { eyeDx: number; eyeDy: number; bodyDx: number; bodyRotate: number }) => void) => {
    ipcRenderer.on('pet:eye-move', (_e, data) => cb(data));
  },
  onResize: (cb: (size: number) => void) => {
    ipcRenderer.on('pet:resize', (_e, size: number) => cb(size));
  },
});
