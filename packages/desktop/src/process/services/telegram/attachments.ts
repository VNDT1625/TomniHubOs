/**
 * @license
 * Copyright 2026 Tomny
 * SPDX-License-Identifier: Apache-2.0
 */

import { lstat, readdir, realpath, unlink } from 'node:fs/promises';
import path from 'node:path';

/** Files a paired Telegram user sends to the agent: what is accepted and where it is kept. */

export const MAX_ATTACHMENT_BYTES = 20 * 1024 * 1024;
/** Bounded temporary staging inside the workspace; Agent may explicitly copy an asset to keep it. */
export const TELEGRAM_UPLOAD_DIRECTORY = '.tomny/telegram-staging';
export const STAGED_ATTACHMENT_TTL_MS = 60 * 60_000;

type TelegramPhotoSize = Readonly<{ file_id: string; file_size?: number; width?: number; height?: number }>;
type TelegramDocument = Readonly<{ file_id: string; file_name?: string; mime_type?: string; file_size?: number }>;

export type TelegramAttachmentMessage = Readonly<{
  photo?: readonly TelegramPhotoSize[];
  document?: TelegramDocument;
  video?: Readonly<{ file_id: string; file_size?: number; file_name?: string; mime_type?: string }>;
  video_note?: Readonly<{ file_id: string; file_size?: number }>;
  animation?: Readonly<{ file_id: string; file_size?: number; file_name?: string; mime_type?: string }>;
  sticker?: Readonly<{ file_id: string }>;
}>;

export type TelegramAttachment = Readonly<{ fileId: string; name: string; size?: number }>;

export type AttachmentPick =
  | { kind: 'none' }
  | { kind: 'file'; attachment: TelegramAttachment }
  | { kind: 'rejected'; reason: string };

/** Images, PDFs, plain text and office documents: things an agent reads. Programs and archives are refused. */
const ACCEPTED_EXTENSION =
  /\.(?:png|jpe?g|gif|webp|bmp|pdf|txt|md|csv|tsv|json|ya?ml|xml|log|html?|docx?|xlsx?|pptx?|odt|ods|odp|rtf|mp4|mov|webm|mkv)$/iu;

const sizeLabel = (bytes: number): string => `${Math.round(bytes / 1024 / 1024)} MB`;

/** Keeps a received name readable but makes it a single safe file name. */
export const safeAttachmentName = (name: string): string => {
  const base = name.split(/[\\/]/u).at(-1) ?? '';
  const cleaned = Array.from(base.normalize('NFC'))
    .map((char) => (/[\p{L}\p{N}._ -]/u.test(char) ? char : '_'))
    .join('')
    .replace(/\s+/gu, ' ')
    .replace(/^[. ]+|[. ]+$/gu, '')
    .slice(-120);
  return cleaned || 'file';
};

/** Chooses what to download from a message, or says why it cannot be used. */
export const pickAttachment = (message: TelegramAttachmentMessage, maxBytes = MAX_ATTACHMENT_BYTES): AttachmentPick => {
  if (message.photo && message.photo.length > 0) {
    const fitting = message.photo.filter((size) => (size.file_size ?? 0) <= maxBytes);
    const largest = fitting.toSorted((a, b) => (b.width ?? 0) * (b.height ?? 0) - (a.width ?? 0) * (a.height ?? 0))[0];
    if (!largest) return { kind: 'rejected', reason: `Ảnh lớn hơn ${sizeLabel(maxBytes)}.` };
    return { kind: 'file', attachment: { fileId: largest.file_id, name: 'photo.jpg', size: largest.file_size } };
  }
  if (message.document) {
    const name = safeAttachmentName(message.document.file_name ?? '');
    if (!ACCEPTED_EXTENSION.test(name)) {
      return {
        kind: 'rejected',
        reason: 'Chỉ nhận ảnh, PDF, văn bản và tài liệu Office; chương trình và tệp nén bị từ chối.',
      };
    }
    if ((message.document.file_size ?? 0) > maxBytes) {
      return { kind: 'rejected', reason: `Tệp lớn hơn ${sizeLabel(maxBytes)}.` };
    }
    return { kind: 'file', attachment: { fileId: message.document.file_id, name, size: message.document.file_size } };
  }
  if (message.video || message.video_note) {
    const video = message.video ?? message.video_note!;
    if ((video.file_size ?? 0) > maxBytes) {
      return { kind: 'rejected', reason: `Video lớn hơn ${sizeLabel(maxBytes)}. Hãy gửi đoạn ngắn hơn.` };
    }
    return {
      kind: 'file',
      attachment: {
        fileId: video.file_id,
        name:
          message.video?.file_name && /\.(?:mp4|mov|webm|mkv)$/iu.test(message.video.file_name)
            ? safeAttachmentName(message.video.file_name)
            : 'video.mp4',
        size: video.file_size,
      },
    };
  }

  if (message.animation) {
    const animation = message.animation;
    if ((animation.file_size ?? 0) > maxBytes) {
      return { kind: 'rejected', reason: `GIF lớn hơn ${sizeLabel(maxBytes)}. Hãy gửi tệp nhỏ hơn.` };
    }
    // Telegram animations may be actual GIFs or silent MP4 clips.
    const isGif = animation.mime_type === 'image/gif' || /\.gif$/iu.test(animation.file_name ?? '');
    return {
      kind: 'file',
      attachment: {
        fileId: animation.file_id,
        name: isGif ? 'animation.gif' : 'animation.mp4',
        size: animation.file_size,
      },
    };
  }
  if (message.sticker) return { kind: 'rejected', reason: 'Sticker không được gửi cho agent.' };
  return { kind: 'none' };
};

/**
 * Remove only expired Telegram-generated staging files, not arbitrary files that
 * happen to share the folder. Reject symlinked staging roots and symlinked files.
 * Called on bot resume and before staging a new attachment after an app crash.
 */
export const pruneExpiredTelegramAttachments = async (workspace: string, now = Date.now()): Promise<number> => {
  if (!path.isAbsolute(workspace)) return 0;
  const root = await realpath(workspace).catch((): undefined => undefined);
  if (!root) return 0;
  const intended = path.join(root, TELEGRAM_UPLOAD_DIRECTORY);
  const directory = await realpath(intended).catch((): undefined => undefined);
  if (!directory || path.normalize(directory).toLowerCase() !== path.normalize(intended).toLowerCase()) return 0;
  const directoryInfo = await lstat(directory).catch((): undefined => undefined);
  if (!directoryInfo?.isDirectory() || directoryInfo.isSymbolicLink()) return 0;
  const entries = await readdir(directory, { withFileTypes: true }).catch((): [] => []);
  let removed = 0;
  // Bound disk work per scan; a subsequent resume or upload can finish the rest.
  for (const entry of entries.slice(0, 512)) {
    if (!entry.isFile() || entry.isSymbolicLink()) continue;
    if (!/^\d{8}-\d{6}-[a-f\d]{6}-.{1,120}$/iu.test(entry.name)
      || !ACCEPTED_EXTENSION.test(entry.name)) continue;
    const file = path.join(directory, entry.name);
    // oxlint-disable-next-line eslint(no-await-in-loop) -- intentionally bounded, sequential filesystem cleanup.
    const info = await lstat(file).catch((): undefined => undefined);
    if (!info?.isFile() || info.isSymbolicLink() || now - info.mtimeMs < STAGED_ATTACHMENT_TTL_MS) continue;
    try {
      // oxlint-disable-next-line eslint(no-await-in-loop) -- avoid concurrent deletions of staged files.
      await unlink(file);
      removed += 1;
    } catch {
      // A file may be in use or have been removed concurrently.
    }
  }
  return removed;
};

const pad = (value: number): string => String(value).padStart(2, '0');

/** `20261005-093015-photo.jpg`: sorted by arrival, never overwriting an earlier file. */
export const storedAttachmentName = (name: string, at: Date, unique: string): string =>
  `${at.getFullYear()}${pad(at.getMonth() + 1)}${pad(at.getDate())}-${pad(at.getHours())}${pad(at.getMinutes())}${pad(at.getSeconds())}-${unique}-${safeAttachmentName(name)}`;

/** Splits a long reply into Telegram-sized messages, preferring line breaks; at most `maxParts` parts. */
export const splitTelegramText = (text: string, limit = 4096, maxParts = 5): string[] => {
  const parts: string[] = [];
  let rest = text;
  while (rest.length > 0 && parts.length < maxParts) {
    if (rest.length <= limit) {
      parts.push(rest);
      return parts;
    }
    const cut = rest.lastIndexOf('\n', limit);
    const end = cut > limit / 2 ? cut : limit;
    parts.push(rest.slice(0, end));
    rest = rest.slice(end).replace(/^\n/u, '');
  }
  if (rest.length > 0) {
    const notice = '\n…(còn tiếp, mở Tomny để xem đầy đủ)';
    parts[parts.length - 1] = `${parts.at(-1)?.slice(0, limit - notice.length)}${notice}`;
  }
  return parts;
};