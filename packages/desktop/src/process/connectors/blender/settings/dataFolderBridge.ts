/**
 * @license
 * Copyright 2025 Tomny (github.com/VNDT1625/OmniAgent)
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * Main side of the Blender data folder IPC (contract: `common/integrations/connectors/blenderDataFolder.ts`). Each
 * handler checks the sender, parses a strict bounded payload and answers with a stable error code. The only value the
 * renderer can send is one path string (or null); validation happens in the service.
 */

import type { IpcMain, IpcMainInvokeEvent } from 'electron';
import { z } from 'zod';
import {
  BLENDER_DATA_FOLDER_CHANNELS,
  MAX_DATA_FOLDER_REQUEST_CHARS,
  type BlenderDataFolderErrorCode,
  type BlenderDataFolderResult,
} from '@/common/integrations/connectors/blenderDataFolder';
import type { BlenderDataFolderService } from './dataFolderService';

const SET_REQUEST = z.object({ path: z.string().min(1).max(MAX_DATA_FOLDER_REQUEST_CHARS).nullable() }).strict();

export type BlenderDataFolderBridgePorts = Readonly<{
  ipcMain: Pick<IpcMain, 'handle' | 'removeHandler'>;
  verifySender: (event: IpcMainInvokeEvent) => boolean;
  service: Pick<BlenderDataFolderService, 'status' | 'set'>;
  /** Content-free receipt of each change attempt (no path, no folder name). Failures here never affect the answer. */
  audit?: (record: BlenderDataFolderAuditRecord) => void;
}>;

export type BlenderDataFolderAuditRecord = Readonly<{
  operation: 'set' | 'reset';
  outcome: 'ok' | BlenderDataFolderErrorCode;
}>;

const fail = (error: BlenderDataFolderErrorCode): { ok: false; error: BlenderDataFolderErrorCode } => ({
  ok: false,
  error,
});

export const registerBlenderDataFolderBridge = (ports: BlenderDataFolderBridgePorts): (() => void) => {
  let active = true;
  ports.ipcMain.handle(
    BLENDER_DATA_FOLDER_CHANNELS.get,
    async (event: IpcMainInvokeEvent, payload?: unknown): Promise<BlenderDataFolderResult<unknown>> => {
      if (!active || !ports.verifySender(event)) return fail('DENIED');
      if (payload !== undefined && payload !== null) return fail('INVALID_REQUEST');
      try {
        return await ports.service.status();
      } catch {
        return fail('FAILED');
      }
    }
  );
  ports.ipcMain.handle(
    BLENDER_DATA_FOLDER_CHANNELS.set,
    async (event: IpcMainInvokeEvent, payload?: unknown): Promise<BlenderDataFolderResult<unknown>> => {
      if (!active || !ports.verifySender(event)) return fail('DENIED');
      const parsed = SET_REQUEST.safeParse(payload);
      if (!parsed.success) return fail('INVALID_REQUEST');
      const operation = parsed.data.path === null ? 'reset' : 'set';
      let result: BlenderDataFolderResult<unknown>;
      try {
        result = await ports.service.set(parsed.data.path);
      } catch {
        result = fail('FAILED');
      }
      try {
        ports.audit?.({ operation, outcome: result.ok === true ? 'ok' : result.error });
      } catch {
        // A receipt problem must not change what the person is told.
      }
      return result;
    }
  );
  return () => {
    active = false;
    for (const channel of Object.values(BLENDER_DATA_FOLDER_CHANNELS)) ports.ipcMain.removeHandler(channel);
  };
};
