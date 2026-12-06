/**
 * @license
 * Copyright 2025 Tomny (github.com/VNDT1625/OmniAgent)
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * Durable, Main-owned list of Library documents (docs/platform/repotopackage-design.md section 14, S11).
 *
 * The store keeps where a file is, never the file: nothing here reads, copies or moves user content, and the only file
 * it writes is its own JSON. Writes are atomic (temporary file, then rename) and serialised. Failing closed: a missing,
 * unreadable or corrupt file is an empty Library, and a record that fails validation is dropped.
 */

import { randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { z } from 'zod';

const MAX_ENTRIES = 5_000;

const entrySchema = z
  .object({
    id: z.string().min(1).max(64),
    path: z.string().min(1).max(2048),
    name: z.string().min(1).max(255),
    addedAt: z.number().int().nonnegative(),
  })
  .strict();

const tagsSchema = z.array(z.string().trim().min(1).max(48)).max(20);
const indexSchema = z.object({
  fingerprint: z.string().max(256),
  tokens: z.array(z.string().regex(/^[a-f0-9]{32}$/)).max(2048),
  truncated: z.boolean(),
}).strict();
export type LibraryContentIndex = z.infer<typeof indexSchema>;
export type LibraryRecord = z.infer<typeof entrySchema> & { tags?: string[]; contentIndex?: LibraryContentIndex };
const MAX_INDEXED_ENTRIES = 100;
const fileSchema = z.object({ schemaVersion: z.literal(1), entries: z.array(z.unknown()).max(MAX_ENTRIES), tags: z.record(z.string(), z.unknown()).optional(), contentIndexes: z.record(z.string(), z.unknown()).optional() });
const normalizeTags = (input: string[]): string[] => [...new Map(tagsSchema.parse(input).map((tag) => [tag.toLocaleLowerCase(), tag])).values()];

export type LibraryStore = Readonly<{
  initialize: () => Promise<void>;
  /** Oldest first. Returns copies. */
  list: () => LibraryRecord[];
  get: (id: string) => LibraryRecord | undefined;
  /** Adds a document by canonical path; the same path is never listed twice (the existing record is returned). */
  add: (filePath: string) => Promise<LibraryRecord>;
  /** Points an entry at another file, keeping its id; the same path as another entry is refused. */
  repath: (id: string, filePath: string) => Promise<LibraryRecord | undefined>;
    remove: (id: string) => Promise<boolean>;
    setTags: (id: string, tags: string[]) => Promise<LibraryRecord | undefined>;
    replaceTag: (from: string, to: string | null) => Promise<number>;
  setContentIndex: (id: string, expectedPath: string, index: LibraryContentIndex, isCurrent: () => boolean) => Promise<boolean>;
  clearContentIndex: (id?: string) => Promise<void>;
}>;

export const sameLibraryPath = (left: string, right: string): boolean =>
  process.platform === 'win32' ? left.toLowerCase() === right.toLowerCase() : left === right;

export const createJsonLibraryStore = (
  filePath: string,
  options: { now?: () => number; newId?: () => string } = {}
): LibraryStore => {
  const now = options.now ?? Date.now;
  const newId = options.newId ?? randomUUID;
  const records = new Map<string, LibraryRecord>();
  let writes: Promise<void> = Promise.resolve();

    const persist = async (draft: Map<string, LibraryRecord>): Promise<void> => {
    // Keep the original v1 entries readable by older clients; tags are separate metadata.
    const entries = [...draft.values()].map(({ tags: _tags, contentIndex: _index, ...record }) => record);
    const tags = Object.fromEntries([...draft.values()].filter((record) => record.tags?.length).map((record) => [record.id, record.tags]));
        const contentIndexes = Object.fromEntries([...draft.values()].filter((record) => record.contentIndex).map((record) => [record.id, record.contentIndex]));
    const snapshot = JSON.stringify({ schemaVersion: 1, entries, ...(Object.keys(tags).length ? { tags } : {}), ...(Object.keys(contentIndexes).length ? { contentIndexes } : {}) }, null, 2);
    await mkdir(path.dirname(filePath), { recursive: true });
    const temporary = `${filePath}.${process.pid}.tmp`;
    await writeFile(temporary, snapshot, 'utf8');
    await rename(temporary, filePath);
  };

  // Serialize the entire transaction, not only disk writes. Publish memory after durable success.
  const mutate = <T>(change: (draft: Map<string, LibraryRecord>) => T): Promise<T> => {
    const task = writes.then(async () => {
      const draft = new Map(records);
      const result = change(draft);
      await persist(draft);
      records.clear();
      for (const [key, value] of draft) records.set(key, value);
      return result;
    });
    writes = task.then((): undefined => undefined, (): undefined => undefined);
    return task;
  };

    const findByPath = (target: string, source = records): LibraryRecord | undefined =>
    [...source.values()].find((record) => sameLibraryPath(record.path, target));

  return {
    initialize: async () => {
      records.clear();
      let text: string;
      try {
        text = await readFile(filePath, 'utf8');
      } catch {
        return;
      }
      let raw: unknown;
      try {
        raw = JSON.parse(text);
      } catch {
        return;
      }
      const file = fileSchema.safeParse(raw);
      if (!file.success) return;
            let indexed = 0;
      for (const item of file.data.entries) {
        const parsed = entrySchema.safeParse(item);
        if (parsed.success && !records.has(parsed.data.id) && !findByPath(parsed.data.path)) {
                    const tags = tagsSchema.safeParse(file.data.tags?.[parsed.data.id]);
                    const contentIndex = indexSchema.safeParse(file.data.contentIndexes?.[parsed.data.id]);
          const retainIndex = contentIndex.success && indexed < MAX_INDEXED_ENTRIES;
          if (retainIndex) indexed += 1;
          records.set(parsed.data.id, { ...parsed.data, ...(tags.success ? { tags: normalizeTags(tags.data) } : {}), ...(retainIndex && contentIndex.success ? { contentIndex: contentIndex.data } : {}) });
        }
      }
    },
    list: () => [...records.values()].map((record) => structuredClone(record)),
    get: (id) => {
      const record = records.get(id);
            return record ? structuredClone(record) : undefined;
    },
        add: (target) => mutate((draft) => {
      const existing = findByPath(target, draft);
      if (existing) return structuredClone(existing);
      if (draft.size >= MAX_ENTRIES) throw new Error('The Library is full.');
      const record = entrySchema.parse({ id: newId(), path: target, name: path.basename(target), addedAt: now() });
      draft.set(record.id, record);
      return structuredClone(record);
    }),
    repath: (id, target) => mutate((draft) => {
      const current = draft.get(id);
      if (!current) return undefined;
      const owner = findByPath(target, draft);
      if (owner && owner.id !== id) throw new Error('That file is already in the Library.');
            const { tags, contentIndex: _index, ...entry } = current;
      const next = { ...entrySchema.parse({ ...entry, path: target, name: path.basename(target) }), ...(tags ? { tags } : {}) };
      draft.set(id, next);
      return structuredClone(next);
    }),
    remove: (id) => mutate((draft) => draft.delete(id)),
        replaceTag: (from, to) => mutate((draft) => {
      const source = tagsSchema.parse([from])[0].toLocaleLowerCase();
      const target = to === null ? null : tagsSchema.parse([to])[0];
      let changed = 0;
      for (const [id, record] of draft) {
        if (!record.tags?.some((tag) => tag.toLocaleLowerCase() === source)) continue;
        const tags = normalizeTags(record.tags.flatMap((tag) => tag.toLocaleLowerCase() === source ? (target === null ? [] : [target]) : [tag]));
        draft.set(id, { ...record, tags });
        changed += 1;
      }
      return changed;
    }),
        setContentIndex: (id, expectedPath, index, isCurrent) => mutate((draft) => {
      const current = draft.get(id);
      if (!current || !sameLibraryPath(current.path, expectedPath) || !isCurrent()) return false;
      if (!current.contentIndex && [...draft.values()].filter((record) => record.contentIndex).length >= MAX_INDEXED_ENTRIES) throw new Error('Library content index limit reached');
      draft.set(id, { ...current, contentIndex: indexSchema.parse(index) });
      return true;
    }),
    clearContentIndex: (id) => mutate((draft) => {
      for (const [key, record] of draft) {
        if ((id === undefined || key === id) && record.contentIndex) {
          const { contentIndex: _index, ...next } = record;
          draft.set(key, next);
        }
      }
    }),
    setTags: (id, input) => mutate((draft) => {
      const current = draft.get(id);
      if (!current) return undefined;
      const next = { ...current, tags: normalizeTags(input) };
      draft.set(id, next);
      return structuredClone(next);
    }),
  };
};
