/**
 * One explicit artifact manifest is shared by Desktop MessageText and Telegram.
 * Never interpret arbitrary prose, inline markdown links, or tool output as
 * authorization to upload a local file to a remote chat.
 */
import { readFile, realpath, stat } from 'node:fs/promises';
import path from 'node:path';
import { TOMNY_FILES_MARKER } from '@/common/config/constants';

import { TELEGRAM_CLOUD_OUTGOING_BYTES, TELEGRAM_MAX_MANIFEST_FILES } from './fileTransfer';

const MAX_OUTGOING_BYTES = TELEGRAM_CLOUD_OUTGOING_BYTES;
const ACCEPTED = /\.(?:png|jpe?g|gif|webp|pdf|txt|md|csv|json|docx|xlsx|pptx|mp4|webm|mov)$/iu;
/** Explicit generated-output folders; arbitrary workspace sources are never sent automatically. */
const OUTPUT_FOLDERS = new Set(['outputs', 'output', 'artifacts', 'exports', 'generated']);

export type TelegramArtifact = { name: string; filePath: string; size: number; bytes?: Uint8Array; kind: 'photo' | 'video' | 'animation' | 'document' };
export const splitOutputArtifactManifest = (content: string): { message: string; references: string[] } => {
  const at = content.indexOf(TOMNY_FILES_MARKER);
  if (at < 0) return { message: content, references: [] };
  return {
    message: content.slice(0, at).trimEnd(),
    references: content
      .slice(at + TOMNY_FILES_MARKER.length)
      .split(/\r?\n/u)
      .map((item) => item.trim())
      .filter(Boolean)
            .slice(0, TELEGRAM_MAX_MANIFEST_FILES),
  };
};

export const readTelegramArtifact = async (workspace: string, input: string, maxBytes = MAX_OUTGOING_BYTES): Promise<TelegramArtifact | undefined> => {
  if (!workspace || !input || input.length > 500 || input.includes('\0')) return undefined;
  const root = await realpath(workspace).catch(() => '');
  if (!root) return undefined;
  const candidate = path.resolve(root, input);
  const relative = path.relative(root, candidate);
  if (!relative || path.isAbsolute(relative) || relative.startsWith('..')) return undefined;
  const segments = relative.split(/[\\/]/u);
  if (
    !OUTPUT_FOLDERS.has(segments[0].toLowerCase()) ||
    segments.some((segment) => segment.startsWith('.') || segment === '..')
  )
    return undefined;
  if (!ACCEPTED.test(candidate)) return undefined;
  const resolved = await realpath(candidate).catch(() => '');
  if (!resolved) return undefined;
  const actual = path.relative(root, resolved);
  const actualParts = actual.split(/[\\/]/u);
  if (
    !actual ||
    path.isAbsolute(actual) ||
    actual.startsWith('..') ||
    !OUTPUT_FOLDERS.has(actualParts[0].toLowerCase()) ||
    actualParts.some((part) => part.startsWith('.'))
  )
    return undefined;
  const info = await stat(resolved).catch((): undefined => undefined);
  if (!info?.isFile() || info.size === 0 || info.size > maxBytes) return undefined;
    // Keep large outputs on disk; never allocate a 50 MB–2 GB payload into the main process.
  const bytes = info.size <= 64 * 1024 ? new Uint8Array(await readFile(resolved)) : undefined;
  const extension = path.extname(resolved).toLowerCase();
  const kind = /\.(png|jpe?g)$/iu.test(extension) ? 'photo'
    : extension === '.gif' ? 'animation'
      : extension === '.mp4' ? 'video' : 'document';
    // The hosted Bot API only accepts photos up to 10 MB; above that send as a document.
  return { name: path.basename(resolved), filePath: resolved, size: info.size, bytes,
    kind: kind === 'photo' && info.size > 10 * 1024 * 1024 ? 'document' : kind };
};