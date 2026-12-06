/**
 * @license
 * Copyright 2025 Tomny (github.com/VNDT1625/OmniAgent)
 * SPDX-License-Identifier: Apache-2.0
 */

import type { IpcMain, IpcMainInvokeEvent } from 'electron';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import {
  FILE_VIEWER_CHANNELS,
  type FileViewerRef,
  type HubFileErrorCode,
  type HubFileResult,
} from '@/common/integrations/library/libraryContracts';
import { canOpenExternally, extensionOf } from './fileKinds';
import { readViewerDocument } from './fileReader';
import { createFileSessionStore } from './fileSessions';
import { HubFileError, openRegularFile, toFileError } from './safeFile';
import type { ViewGrants } from './viewGrants';

const boundedId = z.string().min(1).max(128);
const boundedRelativePath = z
  .string()
  .min(1)
  .max(2048)
  .refine((value) => ![...value].some((character) => character.charCodeAt(0) < 32));
const refSchema = z.union([
  z.object({ kind: z.literal('view'), id: boundedId }).strict(),
  z.object({ kind: z.literal('library'), id: boundedId }).strict(),
]);
const openFromExplorerSchema = z.object({ sessionId: boundedId, relativePath: boundedRelativePath }).strict();
const readSchema = z.object({ ref: refSchema }).strict();
const editorRequestSchema = z.object({
    ref: refSchema, packageId: boundedId, moduleId: boundedId,
}).strict();
const editorConsumeSchema = z.object({
    launchId: boundedId, packageId: boundedId, moduleId: boundedId,
}).strict();
// PDF is view-only in the current Document Studio; never advertise an unverified Edit action.
const EDITOR_EXTENSIONS = new Set(['.docx', '.xlsx', '.pptx']);
const sessionReadSchema = z.object({
  sessionRef: boundedId, offset: z.number().int().nonnegative().safe(),
  length: z.number().int().min(1).max(256 * 1024),
}).strict();
const sessionStageSchema = z.object({
  sessionRef: boundedId, offset: z.number().int().nonnegative().safe(),
    base64: z.string().max(350_000),
}).strict();
const sessionCommitSchema = z.object({
    sessionRef: boundedId, expectedRevision: z.string().regex(/^[a-f0-9]{64}$/),
  idempotencyKey: z.string().min(8).max(128).regex(/^[a-zA-Z0-9_-]+$/).optional(),
}).strict();
const sessionCloseSchema = z.object({ sessionRef: boundedId }).strict();
const EDITOR_LAUNCH_TTL_MS = 60_000;
const MAX_EDITOR_LAUNCHES = 64;

export type FileViewerBridgeOptions = {
  ipcMain: Pick<IpcMain, 'handle' | 'removeHandler'>;
  /** Only the trusted application window may call. */
  verifySender: (event: IpcMainInvokeEvent) => boolean;
    grants: ViewGrants;
  fileSessions?: ReturnType<typeof createFileSessionStore>;

  /** Explorer resolves a session-relative path inside the root it granted (links refused). */
  resolveExplorerFile: (ownerId: number, sessionId: string, relativePath: string) => Promise<string>;
  /** Path of a Library entry, or undefined when there is no such entry. */
    resolveLibraryPath: (entryId: string) => Promise<string | undefined>;
  assertFileAccess?: (filePath: string, source: 'view' | 'library', permission: 'read' | 'write') => Promise<void>;
  /** Operating-system hand-off; resolves with an error text, or empty on success (Electron `shell.openPath`). */
    openPath: (absolutePath: string) => Promise<string>;
  /** Main resolves a signed, installed, enabled package handler; never trusts renderer self-declaration. */
  verifyEditor?: (packageId: string, moduleId: string, extension: string, sizeBytes: number) => Promise<boolean>;
};

const EXPLORER_PASS_THROUGH: ReadonlySet<string> = new Set<HubFileErrorCode>([
  'INVALID_REQUEST',
  'DENIED',
  'NOT_FOUND',
  'CANCELLED',
  'LIMIT_EXCEEDED',
]);

/** Explorer codes that have no viewer meaning (an expired session, a busy service) read as a refusal. */
const fromExplorerError = (error: unknown): HubFileError => {
  if (error instanceof HubFileError) return error;
  const code = error instanceof Error && 'code' in error ? error.code : undefined;
  if (typeof code === 'string' && EXPLORER_PASS_THROUGH.has(code)) return new HubFileError(code as HubFileErrorCode);
  if (code === 'SESSION_EXPIRED' || code === 'UNAVAILABLE') return new HubFileError('DENIED');
  return toFileError(error);
};

/** Dedicated, sender-bound channels. No handler accepts or returns a renderer-chosen path. */
export const registerFileViewerBridge = (options: FileViewerBridgeOptions): (() => void) => {
  // A one-use launch token binds an already validated file to one trusted first-party editor.
  // A future file-session@1 supersedes this narrow v1 compatibility bridge.
    const launches = new Map<string, { filePath: string; source: 'view' | 'library'; ownerId: number; expires: number; packageId: string; moduleId: string }>();
    const fileSessions = options.fileSessions ?? createFileSessionStore();
  const sessionSources = new Map<string, 'view' | 'library'>();
  const assertAccess = async (target: string, source: 'view' | 'library', permission: 'read' | 'write'): Promise<void> => {
    try { await options.assertFileAccess?.(target, source, permission); }
    catch { throw new HubFileError('DENIED'); }
  };
  const execute = async <T>(event: IpcMainInvokeEvent, operation: () => Promise<T>): Promise<HubFileResult<T>> => {
    try {
      if (!options.verifySender(event)) throw new HubFileError('DENIED');
      return { ok: true, data: await operation() };
    } catch (error) {
      return { ok: false, code: toFileError(error).code };
    }
  };

    const assertSessionAdmission = async (sessionRef: string, ownerId: number): Promise<void> => {
        const identity = fileSessions.admission(sessionRef, ownerId);
    const source = sessionSources.get(sessionRef);
    if (!source) throw new HubFileError('DENIED');
    await assertAccess(identity.path, source, 'write');
    if (options.verifyEditor && !await options.verifyEditor(
      identity.packageId, identity.moduleId, identity.extension, identity.sizeBytes)) {
      throw new HubFileError('REVOKED');
    }
  };

    const resolveRef = async (ref: FileViewerRef, permission: 'read' | 'write' = 'read'): Promise<string> => {
    const target = ref.kind === 'view' ? options.grants.resolve(ref.id) : await options.resolveLibraryPath(ref.id);
        if (!target) throw new HubFileError('NOT_FOUND');
    await assertAccess(target, ref.kind, permission);
    return target;
  };

  options.ipcMain.handle(FILE_VIEWER_CHANNELS.openFromExplorer, (event, raw: unknown) =>
    execute(event, async () => {
      const parsed = openFromExplorerSchema.safeParse(raw);
      if (!parsed.success) throw new HubFileError('INVALID_REQUEST');
      const absolute = await options
        .resolveExplorerFile(event.sender.id, parsed.data.sessionId, parsed.data.relativePath)
        .catch((error: unknown) => {
          throw fromExplorerError(error);
        });
      // Only a regular file is issued an id; a folder or a link never gets one.
      const file = await openRegularFile(absolute);
      await file.handle.close().catch((): undefined => undefined);
      return { viewId: options.grants.issue(file.path), name: file.name };
    })
  );

  options.ipcMain.handle(FILE_VIEWER_CHANNELS.read, (event, raw: unknown) =>
    execute(event, async () => {
      const parsed = readSchema.safeParse(raw);
      if (!parsed.success) throw new HubFileError('INVALID_REQUEST');
      return readViewerDocument(await resolveRef(parsed.data.ref as FileViewerRef));
    })
  );

  options.ipcMain.handle(FILE_VIEWER_CHANNELS.openExternal, (event, raw: unknown) =>
    execute(event, async (): Promise<null> => {
      const parsed = readSchema.safeParse(raw);
      if (!parsed.success) throw new HubFileError('INVALID_REQUEST');
      const file = await openRegularFile(await resolveRef(parsed.data.ref as FileViewerRef));
      await file.handle.close().catch((): undefined => undefined);
      // The operating system would run a script or program; only data types are handed off.
      if (!canOpenExternally(extensionOf(file.name))) throw new HubFileError('DENIED');
      if (await options.openPath(file.path)) throw new HubFileError('IO_ERROR');
      return null;
    })
  );

    options.ipcMain.handle(FILE_VIEWER_CHANNELS.prepareEditor, (event, raw: unknown) =>
    execute(event, async () => {
            const parsed = editorRequestSchema.safeParse(raw);
      if (!parsed.success) throw new HubFileError('INVALID_REQUEST');
      const file = await openRegularFile(await resolveRef(parsed.data.ref as FileViewerRef, 'write'));
      await file.handle.close().catch((): undefined => undefined);
            const extension = extensionOf(file.name);
      const admitted = options.verifyEditor
        ? await options.verifyEditor(parsed.data.packageId, parsed.data.moduleId, extension, file.info.size)
        : parsed.data.packageId === 'com.tomni.document-studio' && parsed.data.moduleId === 'document' &&
          EDITOR_EXTENSIONS.has(extension);
      if (!admitted) throw new HubFileError('DENIED');
      const launchId = randomUUID();
      for (const [id, record] of launches) {
        if (record.expires < Date.now()) launches.delete(id);
      }
      while (launches.size >= MAX_EDITOR_LAUNCHES) {
        const oldest = launches.keys().next().value;
        if (!oldest) break;
        launches.delete(oldest);
      }
      launches.set(launchId, { filePath: file.path, source: parsed.data.ref.kind, ownerId: event.sender.id,
        packageId: parsed.data.packageId, moduleId: parsed.data.moduleId,
        expires: Date.now() + EDITOR_LAUNCH_TTL_MS });
      return { launchId };
    })
  );

  options.ipcMain.handle(FILE_VIEWER_CHANNELS.consumeEditor, (event, raw: unknown) =>
    execute(event, async () => {
      const parsed = editorConsumeSchema.safeParse(raw);
      if (!parsed.success) throw new HubFileError('INVALID_REQUEST');
      const launch = launches.get(parsed.data.launchId);
      launches.delete(parsed.data.launchId);
            if (!launch || launch.ownerId !== event.sender.id || launch.expires < Date.now() ||
          launch.packageId !== parsed.data.packageId || launch.moduleId !== parsed.data.moduleId)
        throw new HubFileError('DENIED');
            await assertAccess(launch.filePath, launch.source, 'write');
      const file = await openRegularFile(launch.filePath);
      await file.handle.close().catch((): undefined => undefined);
            const admitted = options.verifyEditor
        ? await options.verifyEditor(launch.packageId, launch.moduleId, extensionOf(file.name), file.info.size)
        : launch.packageId === 'com.tomni.document-studio' && launch.moduleId === 'document' &&
          EDITOR_EXTENSIONS.has(extensionOf(file.name));
            if (!admitted || launch.packageId !== 'com.tomni.document-studio')
        throw new HubFileError('DENIED');
      return { filePath: file.path };
    })
  );

    options.ipcMain.handle(FILE_VIEWER_CHANNELS.sessionOpen, (event, raw: unknown) =>
    execute(event, async () => {
      const parsed = editorConsumeSchema.safeParse(raw);
      if (!parsed.success) throw new HubFileError('INVALID_REQUEST');
      const launch = launches.get(parsed.data.launchId);
      launches.delete(parsed.data.launchId);
      if (!launch || launch.ownerId !== event.sender.id || launch.expires <= Date.now() ||
          launch.packageId !== parsed.data.packageId || launch.moduleId !== parsed.data.moduleId)
        throw new HubFileError('DENIED');
            await assertAccess(launch.filePath, launch.source, 'write');
      const file = await openRegularFile(launch.filePath);
      await file.handle.close();
      const admitted = options.verifyEditor
        ? await options.verifyEditor(launch.packageId, launch.moduleId, extensionOf(file.name), file.info.size)
        : launch.packageId === 'com.tomni.document-studio' && launch.moduleId === 'document' &&
          EDITOR_EXTENSIONS.has(extensionOf(file.name));
      if (!admitted) throw new HubFileError('DENIED');
            const opened = await fileSessions.issue(file.path, event.sender.id, launch.packageId, launch.moduleId);
      while (sessionSources.size >= 256) { const first = sessionSources.keys().next(); if (first.done) break; sessionSources.delete(first.value); }
      sessionSources.set(opened.sessionRef, launch.source);
      // The legacy first-party editor still uses its trusted path-based API; other
      // installed handlers receive only a scoped file-session ref.
      return launch.packageId === 'com.tomni.document-studio'
        ? { ...opened, filePath: file.path }
        : opened;
    })
  );
  options.ipcMain.handle(FILE_VIEWER_CHANNELS.sessionRead, (event, raw: unknown) =>
    execute(event, () => {
      const parsed = sessionReadSchema.safeParse(raw);
      if (!parsed.success) throw new HubFileError('INVALID_REQUEST');
            return assertSessionAdmission(parsed.data.sessionRef, event.sender.id).then(() =>
        fileSessions.read(parsed.data.sessionRef, event.sender.id, parsed.data.offset, parsed.data.length));
    })
  );
  options.ipcMain.handle(FILE_VIEWER_CHANNELS.sessionStage, (event, raw: unknown) =>
    execute(event, async () => {
      const parsed = sessionStageSchema.safeParse(raw);
      if (!parsed.success) throw new HubFileError('INVALID_REQUEST');
            await assertSessionAdmission(parsed.data.sessionRef, event.sender.id);
      return fileSessions.stage(parsed.data.sessionRef, event.sender.id, parsed.data.offset, parsed.data.base64);
    })
  );
  options.ipcMain.handle(FILE_VIEWER_CHANNELS.sessionCommit, (event, raw: unknown) =>
    execute(event, () => {
      const parsed = sessionCommitSchema.safeParse(raw);
      if (!parsed.success) throw new HubFileError('INVALID_REQUEST');
                  return assertSessionAdmission(parsed.data.sessionRef, event.sender.id).then(() =>
        fileSessions.commit(parsed.data.sessionRef, event.sender.id,
          parsed.data.expectedRevision, parsed.data.idempotencyKey));
    })
  );
  options.ipcMain.handle(FILE_VIEWER_CHANNELS.sessionClose, (event, raw: unknown) =>
    execute(event, async () => {
      const parsed = sessionCloseSchema.safeParse(raw);
      if (!parsed.success) throw new HubFileError('INVALID_REQUEST');
            const result = fileSessions.close(parsed.data.sessionRef, event.sender.id);
      sessionSources.delete(parsed.data.sessionRef);
      return result;
    })
  );

    options.ipcMain.handle(FILE_VIEWER_CHANNELS.sessionAbort, (event, raw: unknown) =>
    execute(event, async () => {
      const parsed = sessionCloseSchema.safeParse(raw);
      if (!parsed.success) throw new HubFileError('INVALID_REQUEST');
      return fileSessions.abort(parsed.data.sessionRef, event.sender.id);
    })
  );
  options.ipcMain.handle(FILE_VIEWER_CHANNELS.sessionStatus, (event, raw: unknown) =>
    execute(event, () => {
      const parsed = sessionCloseSchema.safeParse(raw);
      if (!parsed.success) throw new HubFileError('INVALID_REQUEST');
            return assertSessionAdmission(parsed.data.sessionRef, event.sender.id).then(() =>
        fileSessions.status(parsed.data.sessionRef, event.sender.id));
    })
  );
  options.ipcMain.handle(FILE_VIEWER_CHANNELS.sessionRenew, (event, raw: unknown) =>
    execute(event, () => {
      const parsed = sessionCloseSchema.safeParse(raw);
      if (!parsed.success) throw new HubFileError('INVALID_REQUEST');
            return assertSessionAdmission(parsed.data.sessionRef, event.sender.id).then(() =>
        fileSessions.renew(parsed.data.sessionRef, event.sender.id));
    })
  );

  return () => {
    fileSessions.dispose();
        launches.clear();
    sessionSources.clear();
    for (const channel of Object.values(FILE_VIEWER_CHANNELS)) options.ipcMain.removeHandler(channel);
  };
};
