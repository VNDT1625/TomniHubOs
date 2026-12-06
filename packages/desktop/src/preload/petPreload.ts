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

// The pet game uses petGame.onState; the legacy animated pet API was removed.
