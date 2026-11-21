import { open } from 'node:fs/promises';
import type { AttachmentQuickView } from '@/common/chat/attachmentQuickView';

/** Exact UTF-8 byte pagination; never reads an entire log/Markdown into Main. */
export const TEXT_QUICK_VIEW_CHUNK_BYTES = 16_000;
export const readQuickViewTextChunk = async (
  filePath: string,
  size: number,
  offset = 0
): Promise<AttachmentQuickView> => {
  if (!Number.isSafeInteger(offset) || offset < 0 || offset > size) {
    throw new Error('Invalid attachment quick-view offset.');
  }
  const file = await open(filePath, 'r');
  try {
    const buffer = Buffer.allocUnsafe(Math.min(TEXT_QUICK_VIEW_CHUNK_BYTES, size - offset));
    const { bytesRead } = await file.read(buffer, 0, buffer.length, offset);
    let length = bytesRead;
    const decoder = new TextDecoder('utf-8', { fatal: true });
    let content: string;
    // Back off any incomplete multi-byte codepoint so the next chunk starts
    // on its boundary, preserving Vietnamese text and emoji across pages.
    while (true) {
      try {
        content = decoder.decode(buffer.subarray(0, length));
        break;
      } catch {
        if (bytesRead - length >= 3 || length === 0) {
          return { kind: 'metadata', name: filePath.split(/[\\/]/).at(-1) ?? filePath, size, reason: 'unsupported' };
        }
        length--;
      }
    }
    if (content.includes('\0')) {
      return { kind: 'metadata', name: filePath.split(/[\\/]/).at(-1) ?? filePath, size, reason: 'unsupported' };
    }
    const nextOffset = offset + length;
    return { kind: 'text', content, truncated: nextOffset < size,
      ...(nextOffset < size ? { nextOffset } : {}) };
  } finally {
    await file.close();
  }
};
