import path from 'node:path';
import { openRegularFile, readPrefix } from '../integrations/fileViewer/safeFile';
import type { AttachmentQuickView } from '@/common/chat/attachmentQuickView';
import { readOfficeText, OFFICE_INPUT_LIMIT, type OfficePreviewFormat } from './quickViewOfficeText';

type Outline = { pages: string[]; truncated: boolean; lastUsed: number };
const cache = new Map<string, Outline>();

const fallback = (filePath: string, size: number, reason: 'too-large' | 'unsupported'): AttachmentQuickView =>
  ({ kind: 'metadata', name: path.basename(filePath), size, reason });

/** Shared bounded Office reader for attachment pages. Small Word/PPTX files keep their rich reader. */
export const previewLargeOfficePage = async (
  filePath: string, format: OfficePreviewFormat, size: number, modified: number, page = 0
): Promise<AttachmentQuickView> => {
  if (!Number.isSafeInteger(page) || page < 0) throw new Error('Invalid Office preview page');
  if (size > OFFICE_INPUT_LIMIT) return fallback(filePath, size, 'too-large');
  const identity = JSON.stringify([filePath, format, size, modified]);
  const now = Date.now();
  for (const [key, item] of cache) if (now - item.lastUsed > 120_000) cache.delete(key);
  let item = cache.get(identity);
  if (!item) {
    try {
            const file = await openRegularFile(filePath);
      let bytes: Buffer;
      try {
        if (file.info.size !== size || file.info.mtimeMs !== modified) return fallback(filePath, size, 'unsupported');
        bytes = await readPrefix(file.handle, Math.min(size + 1, OFFICE_INPUT_LIMIT + 1));
      } finally { await file.handle.close(); }
      if (bytes.length !== size) return fallback(filePath, size, 'unsupported');
      const parsed = await readOfficeText(bytes, format, 'attachment');
      if (parsed) item = { pages: parsed.sections.map(section => section.text), truncated: parsed.truncated, lastUsed: now };
    } catch { /* malformed or inaccessible Office document */ }
    if (!item) return fallback(filePath, size, 'unsupported');
    while (cache.size >= 3) cache.delete(cache.keys().next().value!);
    cache.set(identity, item);
  }
  item.lastUsed = now;
  if (page >= item.pages.length) throw new Error('Invalid Office preview page');
  return { kind: 'office-page', format, page, pageCount: item.pages.length, content: item.pages[page], ...(item.truncated ? { truncated: true } : {}) };
};
