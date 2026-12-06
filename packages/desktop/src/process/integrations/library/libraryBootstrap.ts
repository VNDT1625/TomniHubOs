/**
 * @license
 * Copyright 2025 Tomny (github.com/VNDT1625/OmniAgent)
 * SPDX-License-Identifier: Apache-2.0
 */

import { app, dialog, ipcMain, shell, type BrowserWindow, type IpcMainInvokeEvent } from 'electron';
import path from 'node:path';
import i18n, { i18nReady } from '@process/services/i18n';
import { registerFileViewerBridge } from '../fileViewer/fileViewerBridge';
import { getPackageManagerService } from '@process/extensions/package-manager/packageBridge';
import { createViewGrants } from '../fileViewer/viewGrants';
import { createFileSessionStore } from '../fileViewer/fileSessions';
import { registerLibraryBridge } from './libraryBridge';
import { createLibraryPort, setActiveLibraryPort, type LibraryPort } from './libraryPort';
import { createLibraryService } from './libraryService';
import { createJsonLibraryStore } from './libraryStore';

export type DesktopLibraryOptions = {
  getWindow: () => BrowserWindow | null;
  /** Origin check shared with the other native ports. */
  verifySender: (event: IpcMainInvokeEvent) => boolean;
  /** Explorer's own session-bound resolver; the viewer never walks a renderer path itself. */
    resolveExplorerFile: (ownerId: number, sessionId: string, relativePath: string) => Promise<string>;
  assertFileAccess?: (filePath: string, source: 'view' | 'library', permission: 'read' | 'write') => Promise<void>;
};

export type DesktopLibraryHandle = Readonly<{
  port: LibraryPort;
  unregister: () => void;
}>;

/**
 * Composition root of the file viewer (S12) and the Library (S11). Both share one table of Explorer view grants, so a
 * file opened from Explorer can be added to the Library without the renderer ever naming its path.
 */
export const registerDesktopLibrary = (options: DesktopLibraryOptions): DesktopLibraryHandle => {
  const store = createJsonLibraryStore(path.join(app.getPath('userData'), 'tomny-core', 'library', 'library.json'));
  const ready = store.initialize();
  void ready.catch((): undefined => undefined);
  // Every service call waits for the store to load, so an early call never sees a Library that is still being read.
    const service = createLibraryService(store, ready, options.assertFileAccess ? (filePath) => options.assertFileAccess!(filePath, 'library', 'read') : undefined);
  const grants = createViewGrants();
    const port = createLibraryPort(service);
  const fileSessions = createFileSessionStore(path.join(app.getPath('userData'), 'tomny-core', 'runs', 'file-sessions.jsonl'));

  const verifySender = (event: IpcMainInvokeEvent): boolean => {
    const window = options.getWindow();
    return Boolean(
      window &&
      !window.isDestroyed() &&
      window.webContents === event.sender &&
      event.senderFrame === event.sender.mainFrame &&
      options.verifySender(event)
    );
  };
  const unregisterViewer = registerFileViewerBridge({
    ipcMain,
    verifySender,
        grants,
    fileSessions,
        resolveExplorerFile: options.resolveExplorerFile,
    assertFileAccess: options.assertFileAccess,
    resolveLibraryPath: (entryId) => service.resolvePath(entryId),
        openPath: (absolutePath) => shell.openPath(absolutePath),
        verifyEditor: async (packageId, moduleId, extension, sizeBytes) => {
      if (sizeBytes > 32 * 1024 * 1024) return false;
      const listings = await getPackageManagerService().list({ installedOnly: true });
      const listing = listings.find((item) => item.installedManifest?.id === packageId);
      if (!listing || listing.state !== 'installed' || !listing.enabled || !listing.compatible ||
                    listing.revoked || !['signed-first-party', 'signed-store', 'local-built'].includes(listing.installedTrust ?? '')) return false;
      const manifest = listing.installedManifest;
            if (!manifest || !manifest.permissions.includes('workspace.read') ||
          !manifest.permissions.includes('workspace.write')) return false;
      const module = manifest.modules.find((item) => item.id === moduleId);
      if (!module || !(
        module.runtime === 'trusted-react' && listing.installedTrust === 'signed-first-party' ||
        module.runtime === 'sandboxed-web' && module.entrypoint?.endsWith('.html')
      )) return false;
      const handlers = manifest.contributions?.fileHandlers ?? [];
      if (handlers.length > 0) return handlers.some((handler) => handler.moduleId === moduleId &&
        handler.types.some((type) => type.extensions.includes(extension) && type.actions.includes('edit') &&
          sizeBytes <= type.maxBytes));
      // Migration-only exception for the existing signed v1 Document Studio artifact.
            return listing.installedTrust === 'signed-first-party' &&
        packageId === 'com.tomni.document-studio' && moduleId === 'document' &&
        ['.docx', '.xlsx', '.pptx'].includes(extension);
    },
  });
  const unregisterLibrary = registerLibraryBridge({
    ipcMain,
    verifySender,
        service,
    grants,
    assertViewAccess: (filePath) => options.assertFileAccess?.(filePath, 'view', 'read') ?? Promise.resolve(),
        confirmIndex: async (event, name) => {
      await i18nReady;
      const window = options.getWindow();
      if (!window || window.isDestroyed() || !verifySender(event)) return false;
      const result = await dialog.showMessageBox(window, {
        type: 'question', title: i18n.t('guid.hubHome.library.indexBuild'),
        message: i18n.t('guid.hubHome.library.indexConsent', { name }),
        buttons: [i18n.t('guid.hubHome.library.cancelSearch'), i18n.t('guid.hubHome.library.indexBuild')],
        defaultId: 0, cancelId: 0,
      });
      return result.response === 1 && verifySender(event);
    },
    pickFiles: async (event, multiple) => {
      await i18nReady;
      const window = options.getWindow();
      if (!window || window.isDestroyed() || window.webContents !== event.sender) return null;
      const result = await dialog.showOpenDialog(window, {
        title: i18n.t('guid.hubHome.library.pickTitle'),
        properties: multiple ? ['openFile', 'multiSelections'] : ['openFile'],
      });
      return result.canceled ? null : result.filePaths;
    },
  });
  setActiveLibraryPort(port);

  return {
    port,
    unregister: () => {
      setActiveLibraryPort(undefined);
      unregisterLibrary();
      unregisterViewer();
    },
  };
};
