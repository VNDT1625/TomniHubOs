/**
 * @license
 * Copyright 2025 Tomny (github.com/VNDT1625/OmniAgent)
 * SPDX-License-Identifier: Apache-2.0
 */

import { lstat } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import type { Stats } from 'node:fs';
import { OFFICE_INPUT_LIMIT, readOfficeText, type OfficePreviewFormat } from '../../resources/quickViewOfficeText';
import type { LibraryEntrySummary } from '@/common/integrations/library/libraryContracts';
import { extensionOf } from '../fileViewer/fileKinds';
import { canonicalizePickedFile, HubFileError, openRegularFile, readPrefix, toFileError } from '../fileViewer/safeFile';
import { sameLibraryPath, type LibraryRecord, type LibraryStore } from './libraryStore';

/**
 * Whether the file is still where the Library recorded it. A link, a directory or an absent path all count as missing:
 * the entry then offers "pick again" instead of reading through whatever now sits at that path.
 */
const isPresent = async (target: string): Promise<boolean> => {
  try {
    const info = await lstat(target);
    return info.isFile() && !info.isSymbolicLink();
  } catch {
    return false;
  }
};

const summarize = async (record: LibraryRecord): Promise<LibraryEntrySummary> => ({
  id: record.id,
  name: record.name,
  path: record.path,
  extension: extensionOf(record.name),
    addedAt: record.addedAt,
    tags: record.tags ?? [],
  indexed: Boolean(record.contentIndex),
  missing: !(await isPresent(record.path)),
});

export type LibraryService = Readonly<{
  list: () => Promise<LibraryEntrySummary[]>;
  get: (id: string) => Promise<LibraryEntrySummary | undefined>;
  /** Case-insensitive match of every word of `query` against the file name or path. */
  search: (query: string, limit?: number) => Promise<LibraryEntrySummary[]>;
  /** The recorded path of an entry, for Main-side reads only (never sent to the renderer as authority). */
  resolvePath: (id: string) => Promise<string | undefined>;
  /** Adds files the person picked natively; each is canonicalised and must be a regular file. */
  addPicked: (pickedPaths: readonly string[]) => Promise<LibraryEntrySummary[]>;
  repick: (id: string, pickedPath: string) => Promise<LibraryEntrySummary>;
    remove: (id: string) => Promise<void>;
    setTags: (id: string, tags: string[]) => Promise<LibraryEntrySummary>;
    replaceTag: (from: string, to: string | null) => Promise<number>;
  buildContentIndex: (id: string, expectedPath: string) => Promise<{ truncated: boolean }>;
  searchContentIndex: (query: string, refreshChanged?: boolean) => Promise<{ ids: string[]; stale: number; truncated: number }>;
  clearContentIndex: (id?: string) => Promise<void>;
}>;

export const SEARCH_RESULT_LIMIT = 50;
const MAX_PICK_BATCH = 100;
const normalize = (text: string): string => text.toLocaleLowerCase().normalize('NFD').replace(/\p{M}/gu, '').replace(/đ/g, 'd');

const fingerprint = (info: Stats): string => JSON.stringify([info.dev, info.ino, info.size, info.mtimeMs, info.ctimeMs]);
const sameFileIdentity = (a: string, b: string): boolean => {
  try {
    const left = JSON.parse(a) as unknown[];
    const right = JSON.parse(b) as unknown[];
    return Array.isArray(left) && Array.isArray(right) && left.length === 5 && right.length === 5 && typeof left[1] === 'number' && left[1] > 0 && left[0] === right[0] && left[1] === right[1];
  } catch { return false; }
};
const wordsOf =  (text: string): string[] => normalize(text).match(/[\p{L}\p{N}_]+/gu) ?? [];
const tokenHash = (word: string): string => createHash('sha256').update(word).digest('hex').slice(0, 32);
const INDEX_TEXT_LIMIT = 256 * 1024;
const INDEX_WORD_LIMIT = 2048;
const INDEXABLE = new Set(['.txt', '.md', '.markdown', '.csv', '.tsv', '.docx', '.xlsx', '.pptx']);
export const createLibraryService = (store: LibraryStore, ready: Promise<void> = Promise.resolve(), assertRead?: (path: string) => Promise<void>): LibraryService => {
  let contentRevision = 0;
  let indexing = false;
  const checkAccess = async (target: string): Promise<void> => {
    if (!assertRead) throw new HubFileError('DENIED');
    try { await assertRead(target); } catch { throw new HubFileError('DENIED'); }
  };
  const get = async (id: string): Promise<LibraryEntrySummary | undefined> => {
    await ready;
    const record = store.get(id);
    return record ? summarize(record) : undefined;
  };

    const buildContentIndex = async (id: string, expectedPath: string, previousFingerprint?: string): Promise<{ truncated: boolean }> => {
      if (indexing) throw new HubFileError('CONFLICT');
      indexing = true;
      const revision = contentRevision;
      try {
        await ready;
        const record = store.get(id);
                if (!record) throw new HubFileError('NOT_FOUND');
        if (!sameLibraryPath(record.path, expectedPath)) throw new HubFileError('CONFLICT');
        const extension = extensionOf(record.name);
        if (!INDEXABLE.has(extension)) throw new HubFileError('INVALID_REQUEST');
        await checkAccess(record.path);
        const file = await openRegularFile(record.path);
        let text: string;
        let truncated = false;
        let initial: string;
        try {
          initial = fingerprint(file.info);
          if (previousFingerprint && !sameFileIdentity(initial, previousFingerprint)) throw new HubFileError('CONFLICT');
          if (['.docx', '.xlsx', '.pptx'].includes(extension)) {
            if (file.info.size > OFFICE_INPUT_LIMIT) throw new HubFileError('LIMIT_EXCEEDED');
            const bytes = await readPrefix(file.handle, file.info.size + 1);
            if (bytes.length !== file.info.size) throw new HubFileError('CONFLICT');
            const preview = await readOfficeText(bytes, extension.slice(1) as OfficePreviewFormat);
            if (!preview) throw new HubFileError('INVALID_REQUEST');
            text = preview.sections.map((section) => section.title + '\n' + section.text).join('\n');
            truncated = preview.truncated;
          } else {
            const bytes = await readPrefix(file.handle, Math.min(file.info.size, INDEX_TEXT_LIMIT) + 1);
            if (bytes.subarray(0, 8192).includes(0)) throw new HubFileError('INVALID_REQUEST');
            truncated = file.info.size > INDEX_TEXT_LIMIT || bytes.length > INDEX_TEXT_LIMIT;
            text = new TextDecoder().decode(bytes.subarray(0, INDEX_TEXT_LIMIT));
          }
          if (fingerprint(await file.handle.stat()) !== initial) throw new HubFileError('CONFLICT');
        } finally { await file.handle.close(); }
        const words = [...new Set(wordsOf(text.slice(0, INDEX_TEXT_LIMIT)))];
        truncated ||= text.length > INDEX_TEXT_LIMIT || words.length > INDEX_WORD_LIMIT;
        const tokens = words.slice(0, INDEX_WORD_LIMIT).map(tokenHash);
        await checkAccess(record.path);
        const recheck = await openRegularFile(record.path);
        try { if (fingerprint(recheck.info) !== initial) throw new HubFileError('CONFLICT'); }
        finally { await recheck.handle.close(); }
        if (!(await store.setContentIndex(id, record.path, { fingerprint: initial, tokens, truncated }, () => revision === contentRevision && (!previousFingerprint || store.get(id)?.contentIndex?.fingerprint === previousFingerprint)))) throw new HubFileError('CONFLICT');
        return { truncated };
      } finally { indexing = false; }
  };

  return {
    list: async () => {
      await ready;
      return Promise.all(store.list().map(summarize));
    },
    get,
    search: async (query, limit = SEARCH_RESULT_LIMIT) => {
      await ready;
            const words = normalize(query)
        .split(/\s+/)
        .filter((word) => word.length > 0);
      const bounded = Math.max(0, Math.min(Math.trunc(limit), SEARCH_RESULT_LIMIT));
      const matches = store
        .list()
        .filter((record) => {
                    const haystack = normalize(`${record.name}\n${record.path}\n${record.tags?.join(' ') ?? ''}`); 
          return words.every((word) => haystack.includes(word));
        })
        .slice(0, bounded);
      return Promise.all(matches.map(summarize));
    },
    resolvePath: async (id) => {
      await ready;
      return store.get(id)?.path;
    },
    addPicked: async (pickedPaths) => {
      await ready;
      if (pickedPaths.length > MAX_PICK_BATCH) throw new HubFileError('LIMIT_EXCEEDED');
      const added: LibraryEntrySummary[] = [];
      for (const picked of pickedPaths) {
        // oxlint-disable-next-line no-await-in-loop -- the store serialises writes; order is the pick order.
        const canonical = await canonicalizePickedFile(picked);
        // oxlint-disable-next-line no-await-in-loop
        added.push(await summarize(await store.add(canonical)));
      }
      return added;
    },
        repick: async (id, pickedPath) => {
      contentRevision += 1;
      await ready;
      if (!store.get(id)) throw new HubFileError('NOT_FOUND');
      const canonical = await canonicalizePickedFile(pickedPath);
      if (store.list().some((record) => record.id !== id && sameLibraryPath(record.path, canonical))) {
        throw new HubFileError('INVALID_REQUEST');
      }
      const next = await store.repath(id, canonical).catch((error: unknown) => {
        throw toFileError(error);
      });
      if (!next) throw new HubFileError('NOT_FOUND');
      return summarize(next);
    },
        setTags: async (id, tags) => {
      await ready;
      const next = await store.setTags(id, tags);
      if (!next) throw new HubFileError('NOT_FOUND');
      return summarize(next);
    },
        replaceTag: async (from, to) => { await ready; return store.replaceTag(from, to); },
                buildContentIndex,
        searchContentIndex: async (query, refreshChanged = false) => {
      await ready;
      const revision = contentRevision;
      const terms = [...new Set(wordsOf(query))];
      if (terms.length > 32) throw new HubFileError('LIMIT_EXCEEDED');
      const tokens = terms.map(tokenHash);
      if (!tokens.length) return { ids: [], stale: 0, truncated: 0 };
      const ids: string[] = [];
      let stale = 0;
            let truncated = 0;
      let refreshBudget = 10;
      for (const record of store.list().filter((item) => item.contentIndex)) {
                let index = record.contentIndex!;
        try {
          await checkAccess(record.path);
          const file = await openRegularFile(record.path);
                    const current = fingerprint(file.info);
          await file.handle.close();
          if (current !== index.fingerprint) {
            if (!refreshChanged || refreshBudget <= 0 || !sameFileIdentity(current, index.fingerprint) || revision !== contentRevision) { stale += 1; continue; }
            refreshBudget -= 1;
            await buildContentIndex(record.id, record.path, index.fingerprint);
            const refreshed = store.get(record.id)?.contentIndex;
            if (!refreshed) { stale += 1; continue; }
            index = refreshed;
            const checked = await openRegularFile(record.path);
            try { if (fingerprint(checked.info) !== index.fingerprint) { stale += 1; continue; } }
            finally { await checked.handle.close(); }
          }
          await checkAccess(record.path);
          if (index.truncated) truncated += 1;
          if (tokens.every((token) => index.tokens.includes(token))) ids.push(record.id);
        } catch { stale += 1; }
      }
      if (revision !== contentRevision) throw new HubFileError('CONFLICT');
      return { ids, stale, truncated };
    },
    clearContentIndex: async (id) => { contentRevision += 1; await ready; await store.clearContentIndex(id); },
    remove: async (id) => {
      contentRevision += 1;
      await ready;
      if (!(await store.remove(id))) throw new HubFileError('NOT_FOUND');
    },
  };
};
