/**
 * @license
 * Copyright 2025 Tomny (github.com/VNDT1625/OmniAgent)
 * SPDX-License-Identifier: Apache-2.0
 */

import type { IpcMain, IpcMainInvokeEvent } from 'electron';
import { z } from 'zod';
import {
  LIBRARY_CHANNELS,
  type HubFileResult,
  type LibraryEntrySummary,
} from '@/common/integrations/library/libraryContracts';
import { HubFileError, toFileError } from '../fileViewer/safeFile';
import type { ViewGrants } from '../fileViewer/viewGrants';
import type { LibraryService } from './libraryService';

const boundedId = z.string().min(1).max(128);
const entrySchema = z.object({ entryId: boundedId }).strict();
const viewSchema = z.object({ viewId: boundedId }).strict();
const emptySchema = z.undefined();
const tagsSchema = z.object({ entryId: boundedId, tags: z.array(z.string().trim().min(1).max(48)).max(20) }).strict();

export type LibraryBridgeOptions = {
  ipcMain: Pick<IpcMain, 'handle' | 'removeHandler'>;
  /** Only the trusted application window may call. */
  verifySender: (event: IpcMainInvokeEvent) => boolean;
  service: LibraryService;
    grants: ViewGrants;
    assertViewAccess?: (filePath: string) => Promise<void>;
  confirmIndex?: (event: IpcMainInvokeEvent, name: string) => Promise<boolean>;
  /**
   * Native file picker owned by Main. The person's choice in that dialog is the only way a path enters the Library from
   * outside Explorer, so the renderer can never nominate one. Resolves null when cancelled.
   */
  pickFiles: (event: IpcMainInvokeEvent, multiple: boolean) => Promise<string[] | null>;
};

export const registerLibraryBridge = (options: LibraryBridgeOptions): (() => void) => {
  const execute = async <T>(event: IpcMainInvokeEvent, operation: () => Promise<T>): Promise<HubFileResult<T>> => {
    try {
      if (!options.verifySender(event)) throw new HubFileError('DENIED');
      return { ok: true, data: await operation() };
    } catch (error) {
      return { ok: false, code: toFileError(error).code };
    }
  };

  options.ipcMain.handle(LIBRARY_CHANNELS.list, (event, raw: unknown) =>
    execute(event, async () => {
      if (!emptySchema.safeParse(raw).success) throw new HubFileError('INVALID_REQUEST');
      return options.service.list();
    })
  );

  options.ipcMain.handle(LIBRARY_CHANNELS.add, (event, raw: unknown) =>
    execute(event, async (): Promise<LibraryEntrySummary[]> => {
      if (!emptySchema.safeParse(raw).success) throw new HubFileError('INVALID_REQUEST');
      const picked = await options.pickFiles(event, true);
      return picked && picked.length > 0 ? options.service.addPicked(picked) : [];
    })
  );

  options.ipcMain.handle(LIBRARY_CHANNELS.addFromView, (event, raw: unknown) =>
    execute(event, async () => {
      const parsed = viewSchema.safeParse(raw);
      if (!parsed.success) throw new HubFileError('INVALID_REQUEST');
      const target = options.grants.resolve(parsed.data.viewId);
            if (!target) throw new HubFileError('NOT_FOUND');
      await options.assertViewAccess?.(target);
      const [added] = await options.service.addPicked([target]);
      if (!added) throw new HubFileError('IO_ERROR');
      return added;
    })
  );

  options.ipcMain.handle(LIBRARY_CHANNELS.repick, (event, raw: unknown) =>
    execute(event, async () => {
      const parsed = entrySchema.safeParse(raw);
      if (!parsed.success) throw new HubFileError('INVALID_REQUEST');
      if (!(await options.service.get(parsed.data.entryId))) throw new HubFileError('NOT_FOUND');
      const picked = await options.pickFiles(event, false);
      const first = picked?.[0];
      if (!first) throw new HubFileError('CANCELLED');
      return options.service.repick(parsed.data.entryId, first);
    })
  );

    options.ipcMain.handle(LIBRARY_CHANNELS.setTags, (event, raw: unknown) =>
    execute(event, async () => {
      const parsed = tagsSchema.safeParse(raw);
      if (!parsed.success) throw new HubFileError('INVALID_REQUEST');
      return options.service.setTags(parsed.data.entryId, parsed.data.tags);
    })
  );

    options.ipcMain.handle(LIBRARY_CHANNELS.replaceTag, (event, raw: unknown) =>
    execute(event, async () => {
      const tag = z.string().trim().min(1).max(48);
      const parsed = z.object({ from: tag, to: tag.nullable() }).strict().safeParse(raw);
      if (!parsed.success) throw new HubFileError('INVALID_REQUEST');
      return options.service.replaceTag(parsed.data.from, parsed.data.to);
    })
  );

    options.ipcMain.handle(LIBRARY_CHANNELS.buildContentIndex, (event, raw: unknown) =>
    execute(event, async () => {
      const parsed = entrySchema.safeParse(raw);
      if (!parsed.success) throw new HubFileError('INVALID_REQUEST');
      const entry = await options.service.get(parsed.data.entryId);
      if (!entry) throw new HubFileError('NOT_FOUND');
      if (!(await options.confirmIndex?.(event, entry.path))) throw new HubFileError('CANCELLED');
      return options.service.buildContentIndex(entry.id, entry.path);
    })
  );
  options.ipcMain.handle(LIBRARY_CHANNELS.searchContentIndex, (event, raw: unknown) =>
    execute(event, async () => {
      const parsed = z.object({ query: z.string().trim().min(1).max(512), refreshChanged: z.boolean().optional() }).strict().safeParse(raw);
      if (!parsed.success) throw new HubFileError('INVALID_REQUEST');
      return options.service.searchContentIndex(parsed.data.query, parsed.data.refreshChanged);
    })
  );
  options.ipcMain.handle(LIBRARY_CHANNELS.clearContentIndex, (event, raw: unknown) =>
    execute(event, async (): Promise<null> => {
      const parsed = z.object({ entryId: boundedId.optional() }).strict().safeParse(raw);
      if (!parsed.success) throw new HubFileError('INVALID_REQUEST');
      await options.service.clearContentIndex(parsed.data.entryId);
      return null;
    })
  );

  options.ipcMain.handle(LIBRARY_CHANNELS.remove, (event, raw: unknown) =>
    execute(event, async (): Promise<null> => {
      const parsed = entrySchema.safeParse(raw);
      if (!parsed.success) throw new HubFileError('INVALID_REQUEST');
      await options.service.remove(parsed.data.entryId);
      return null;
    })
  );

  return () => {
    for (const channel of Object.values(LIBRARY_CHANNELS)) options.ipcMain.removeHandler(channel);
  };
};
