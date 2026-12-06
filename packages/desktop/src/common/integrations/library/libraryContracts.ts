/**
 * @license
 * Copyright 2025 Tomny (github.com/VNDT1625/OmniAgent)
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * Contracts of the centre file viewer (S12) and the Library (S11) of docs/platform/repotopackage-design.md section 14.
 *
 * No request carries a file path. The renderer names a file by an opaque reference: a view id Main issued for a file
 * the person opened from Explorer, or the id of a Library entry. Main resolves the reference, re-validates the file
 * on every read (no traversal, no symlink, bounded size) and answers with content or a stable error code. A path only
 * travels Main -> renderer, for display, in `LibraryEntrySummary.path`.
 */

export const FILE_VIEWER_CHANNELS = {
  openFromExplorer: 'hub.fileViewer.open-from-explorer',
  read: 'hub.fileViewer.read',
    openExternal: 'hub.fileViewer.open-external',
  prepareEditor: 'hub.fileViewer.prepare-editor',
    consumeEditor: 'hub.fileViewer.consume-editor',
  sessionOpen: 'hub.fileViewer.file-session.open',
  sessionRead: 'hub.fileViewer.file-session.read',
  sessionStage: 'hub.fileViewer.file-session.stage',
  sessionCommit: 'hub.fileViewer.file-session.commit',
    sessionClose: 'hub.fileViewer.file-session.close',
  sessionAbort: 'hub.fileViewer.file-session.abort',
  sessionStatus: 'hub.fileViewer.file-session.status',
  sessionRenew: 'hub.fileViewer.file-session.renew',
} as const;

export const LIBRARY_CHANNELS = {
  list: 'hub.library.list',
  add: 'hub.library.add',
  addFromView: 'hub.library.add-from-view',
  repick: 'hub.library.repick',
    remove: 'hub.library.remove',
    setTags: 'hub.library.set-tags',
    replaceTag: 'hub.library.replace-tag',
  buildContentIndex: 'hub.library.index-build',
  searchContentIndex: 'hub.library.index-search',
  clearContentIndex: 'hub.library.index-clear',
} as const;

/** Stable error codes; the renderer branches on these, never on message text. */
export type HubFileErrorCode = 'INVALID_REQUEST' | 'DENIED' | 'NOT_FOUND' | 'IO_ERROR' | 'CANCELLED' | 'LIMIT_EXCEEDED' |
  'SESSION_EXPIRED' | 'CONFLICT' | 'REVOKED' | 'COMMIT_UNKNOWN';

export type HubFileResult<T> = { ok: true; data: T } | { ok: false; code: HubFileErrorCode };

/** An opaque handle to one file. `view` ids are issued by Main for an Explorer file; `library` ids are entry ids. */
export type FileViewerRef = { kind: 'view'; id: string } | { kind: 'library'; id: string };

export type FileViewerContent =
  | { kind: 'text' | 'markdown' | 'code'; text: string; language?: string; truncated: boolean }
    | { kind: 'image' | 'pdf'; mime: string; base64: string }
  | { kind: 'office'; format: 'docx' | 'xlsx' | 'pptx'; sections: { title: string; text: string }[]; truncated: boolean }
  | { kind: 'media'; media: 'audio' | 'video'; mime: string; streamUrl: string }
  | { kind: 'unsupported' }
  | { kind: 'too-large'; limitBytes: number };

export type FileViewerDocument = {
  name: string;
  extension: string;
  sizeBytes: number;
  modifiedAt: number;
  /** False for types an operating system would execute (scripts, programs): the viewer then offers no hand-off. */
  canOpenExternal: boolean;
  content: FileViewerContent;
};

export type FileViewerNativeAPI = {
  openFromExplorer(request: {
    sessionId: string;
    relativePath: string;
  }): Promise<HubFileResult<{ viewId: string; name: string }>>;
  read(request: { ref: FileViewerRef }): Promise<HubFileResult<FileViewerDocument>>;
    openExternal(request: { ref: FileViewerRef }): Promise<HubFileResult<null>>;
  /** The first call only returns a one-use, short-lived opaque token. No path in the route. */
  prepareEditor(request: { ref: FileViewerRef; packageId: string; moduleId: string }): Promise<HubFileResult<{ launchId: string }>>;
  /** Only the trusted first-party package surface consumes the token to mount its existing path-based editor. */
    consumeEditor(request: { launchId: string; packageId: string; moduleId: string }): Promise<HubFileResult<{ filePath: string }>>;
  /** file-session@1: a one-use, host-issued editor launch opens a scoped, expiring file ref. */
  sessionOpen?(request: { launchId: string; packageId: string; moduleId: string }): Promise<HubFileResult<{
    sessionRef: string; name: string; revision: string; sizeBytes: number;
    maxChunkBytes: number; expiresAt: number; mode: 'edit'; filePath?: string;
  }>>;
  sessionRead?(request: { sessionRef: string; offset: number; length: number }): Promise<HubFileResult<{
    base64: string; bytesRead: number; eof: boolean; revision: string;
  }>>;
  sessionStage?(request: { sessionRef: string; offset: number; base64: string }): Promise<HubFileResult<{ stagedBytes: number }>>;
    sessionCommit?(request: { sessionRef: string; expectedRevision: string; idempotencyKey?: string }): Promise<HubFileResult<{
    receiptId: string; transactionId: string; revision: string; sizeBytes: number;
  }>>;
    sessionClose?(request: { sessionRef: string }): Promise<HubFileResult<null>>;
  sessionAbort?(request: { sessionRef: string }): Promise<HubFileResult<null>>;
  sessionStatus?(request: { sessionRef: string }): Promise<HubFileResult<{
    revision: string; sizeBytes: number; stagedBytes: number; expiresAt: number;
  }>>;
  sessionRenew?(request: { sessionRef: string }): Promise<HubFileResult<{ expiresAt: number }>>;
};

/** One Library document. The Library stores where a file is, never a copy of it. */
export type LibraryEntrySummary = {
  id: string;
  name: string;
  /** Display only; no request accepts it back. */
  path: string;
  extension: string;
    addedAt: number;
    tags?: string[];
  indexed?: boolean;
  /** The file is no longer at `path` (moved, renamed, deleted, or replaced by a link). */
  missing: boolean;
};

export type LibraryNativeAPI = {
  list(): Promise<HubFileResult<LibraryEntrySummary[]>>;
  /** Opens the native file picker in Main; resolves with the entries that were added (empty when cancelled). */
  add(): Promise<HubFileResult<LibraryEntrySummary[]>>;
  addFromView(request: { viewId: string }): Promise<HubFileResult<LibraryEntrySummary>>;
  /** Opens the native file picker in Main and points the entry at the chosen file. */
  repick(request: { entryId: string }): Promise<HubFileResult<LibraryEntrySummary>>;
    remove(request: { entryId: string }): Promise<HubFileResult<null>>;
    setTags?(request: { entryId: string; tags: string[] }): Promise<HubFileResult<LibraryEntrySummary>>;
    replaceTag?(request: { from: string; to: string | null }): Promise<HubFileResult<number>>;
  buildContentIndex?(request: { entryId: string }): Promise<HubFileResult<{ truncated: boolean }>>;
  searchContentIndex?(request: { query: string; refreshChanged?: boolean }): Promise<HubFileResult<{ ids: string[]; stale: number; truncated: number }>>;
  clearContentIndex?(request: { entryId?: string }): Promise<HubFileResult<null>>;
};
