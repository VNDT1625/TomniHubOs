import path from 'node:path';
import { readFile } from 'node:fs/promises';
import sharp from 'sharp';
import type { AttachmentQuickView } from '@/common/chat/attachmentQuickView';

const MAX_IMAGE_FILE_BYTES = 80 * 1024 * 1024;
const MAX_IMAGE_PIXELS = 40_000_000;
const INLINE_IMAGE_BYTES = 2 * 1024 * 1024;
const MAX_PREVIEW_BYTES = 2 * 1024 * 1024;
const MIME: Readonly<Record<string, string>> = {
  '.png': 'image/png', '.jpeg': 'image/jpeg', '.jpg': 'image/jpeg',
  '.gif': 'image/gif', '.webp': 'image/webp', '.bmp': 'image/bmp',
};

/** Main-owned, bounded thumbnail. The original attachment is never modified. */
export const createQuickViewImage = async (filePath: string, size: number): Promise<AttachmentQuickView> => {
  const name = path.basename(filePath);
  const fallback = (reason: 'too-large' | 'unsupported'): AttachmentQuickView =>
    ({ kind: 'metadata', name, size, reason });
  if (size > MAX_IMAGE_FILE_BYTES) return fallback('too-large');
  try {
    const input = sharp(filePath, { animated: false, limitInputPixels: MAX_IMAGE_PIXELS, failOn: 'error' });
    const metadata = await input.metadata();
    if (!metadata.width || !metadata.height ||
      metadata.width * metadata.height > MAX_IMAGE_PIXELS) return fallback('too-large');

    // Preserve small previews byte-for-byte, so existing PNG/GIF previews don't
    // lose transparency or unnecessarily re-encode.
    if (size <= INLINE_IMAGE_BYTES) {
      const buffer = await readFile(filePath);
      const mime = MIME[path.extname(filePath).toLowerCase()] ?? 'application/octet-stream';
      return { kind: 'image', dataUrl: `data:${mime};base64,${buffer.toString('base64')}`,
        width: metadata.width, height: metadata.height };
    }
    let thumbnail = await sharp(filePath, { animated: false, limitInputPixels: MAX_IMAGE_PIXELS })
      .rotate().resize(2048, 2048, { fit: 'inside', withoutEnlargement: true })
      .webp({ quality: 78, effort: 0 }).toBuffer();
    if (thumbnail.byteLength > MAX_PREVIEW_BYTES) {
      thumbnail = await sharp(filePath, { animated: false, limitInputPixels: MAX_IMAGE_PIXELS })
        .rotate().resize(1280, 1280, { fit: 'inside', withoutEnlargement: true })
        .webp({ quality: 64, effort: 0 }).toBuffer();
    }
    if (thumbnail.byteLength > MAX_PREVIEW_BYTES) return fallback('too-large');
    const dimensions = await sharp(thumbnail).metadata();
    return { kind: 'image', dataUrl: `data:image/webp;base64,${thumbnail.toString('base64')}`,
      width: dimensions.width!, height: dimensions.height! };
  } catch {
    return fallback('unsupported');
  }
};
