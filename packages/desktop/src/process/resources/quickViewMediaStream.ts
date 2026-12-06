import { randomUUID } from 'node:crypto';
import { constants as fsConstants } from 'node:fs';
import { open } from 'node:fs/promises';
import { Readable } from 'node:stream';
import type { Stats } from 'node:fs';

const QUICK_VIEW_MEDIA_PATH = '/quick-view-media/';
let mediaOrigin: string | undefined;

/** Configured only by the loopback HTTP listener after its ephemeral port binds. */
export const setQuickViewMediaOrigin = (origin: string | undefined): void => {
  if (origin !== undefined && !/^http:\/\/127\.0\.0\.1:\d{1,5}$/.test(origin)) {
    throw new Error('Invalid internal media origin');
  }
  mediaOrigin = origin;
};
export const QUICK_VIEW_MAX_RANGE_BYTES = 4 * 1024 * 1024;
const CAPABILITY_TTL_MS = 30 * 60 * 1000;
const MAX_ACTIVE_MEDIA = 128;

type MediaMime = 'video/mp4' | 'video/webm' | 'video/ogg' | 'application/pdf' | 'audio/mpeg' | 'audio/wav' | 'audio/ogg' | 'audio/flac' | 'audio/mp4';
type MediaEntry = {
  path: string;
  mime: MediaMime;
  size: number;
  device: number;
  inode: number;
  expiresAt: number;
};

const entries = new Map<string, MediaEntry>();
/** Invalidate outstanding bearer URLs after a human permission or block change. */
export const revokeQuickViewMediaStreams = (): void => { entries.clear(); };

/** Main-only grant after normal picker/Explorer file admission and signature verification. */
export const grantQuickViewMediaStream = (path: string, mime: MediaMime, info: Stats): string => {
  for (const [id, entry] of entries) if (entry.expiresAt < Date.now()) entries.delete(id);
  while (entries.size >= MAX_ACTIVE_MEDIA) entries.delete(entries.keys().next().value!);
  const id = randomUUID();
  entries.set(id, {
    path, mime, size: info.size, device: info.dev, inode: info.ino,
    expiresAt: Date.now() + CAPABILITY_TTL_MS,
  });
    if (!mediaOrigin) throw new Error('Internal media preview transport unavailable');
  return `${mediaOrigin}${QUICK_VIEW_MEDIA_PATH}${id}`;
};

const failure = (status: number): Response =>
  new Response(null, { status, headers: { 'Cache-Control': 'no-store' } });

const resolveRange = (header: string | null, length: number): { start: number; end: number } | null => {
  if (!Number.isSafeInteger(length) || length <= 0) return null;
  if (!header) return { start: 0, end: Math.min(length - 1, QUICK_VIEW_MAX_RANGE_BYTES - 1) };
  const match = /^bytes=(\d*)-(\d*)$/.exec(header.trim());
  if (!match || (!match[1] && !match[2])) return null;
  let start: number;
  let end: number;
  if (!match[1]) {
    const last = Number(match[2]);
    if (!Number.isSafeInteger(last) || last === 0) return null;
    start = Math.max(0, length - Math.min(last, QUICK_VIEW_MAX_RANGE_BYTES));
    end = length - 1;
  } else {
    start = Number(match[1]);
    if (!Number.isSafeInteger(start) || start < 0 || start >= length) return null;
    const requestedEnd = match[2] ? Number(match[2]) : length - 1;
    if (!Number.isSafeInteger(requestedEnd) || requestedEnd < start) return null;
    end = Math.min(requestedEnd, length - 1, start + QUICK_VIEW_MAX_RANGE_BYTES - 1);
  }
  return { start, end };
};

/** Chromium Range fetches never receive a raw file path or unbounded IPC/base64. */
export const serveQuickViewMediaRequest = async (request: Request): Promise<Response> => {
  let id: string;
  try {
    const url = new URL(request.url);
        if (!mediaOrigin || url.origin !== mediaOrigin || url.search || url.hash ||
      !/^\/quick-view-media\/[a-f0-9-]{36}$/.test(url.pathname)) return failure(404);
    id = url.pathname.slice(QUICK_VIEW_MEDIA_PATH.length);
  } catch { return failure(404); }

  if (request.method !== 'GET' && request.method !== 'HEAD') return failure(405);
  const entry = entries.get(id);
  if (!entry || entry.expiresAt < Date.now()) {
    entries.delete(id);
    return failure(404);
  }
  let handle;
  try {
        handle = await open(entry.path, process.platform === 'win32'
      ? fsConstants.O_RDONLY : fsConstants.O_RDONLY | fsConstants.O_NOFOLLOW);
        const current = await handle.stat();
    if (entries.get(id) !== entry) { await handle.close(); return failure(404); }
    if (!current.isFile() || current.size !== entry.size ||
      current.dev !== entry.device || current.ino !== entry.inode) {
      await handle.close();
      entries.delete(id);
      return failure(410);
    }
    const range = resolveRange(request.headers.get('range'), current.size);
    if (!range) {
      await handle.close();
      return new Response(null, {
        status: 416,
        headers: { 'Content-Range': `bytes */${current.size}`, 'Accept-Ranges': 'bytes', 'Cache-Control': 'no-store' },
      });
    }
    entry.expiresAt = Date.now() + CAPABILITY_TTL_MS;
    const headers = {
      'Content-Type': entry.mime,
      'Content-Length': String(range.end - range.start + 1),
      'Content-Range': `bytes ${range.start}-${range.end}/${current.size}`,
      'Accept-Ranges': 'bytes',
      'Cache-Control': 'no-store, private',
      'X-Content-Type-Options': 'nosniff',
    };
    if (request.method === 'HEAD') {
      await handle.close();
      return new Response(null, { status: 206, headers });
    }
    const stream = handle.createReadStream({ start: range.start, end: range.end, autoClose: true });
    return new Response(Readable.toWeb(stream) as unknown as ReadableStream<Uint8Array>, { status: 206, headers });
  } catch {
    try { await handle?.close(); } catch { /* already closed */ }
    entries.delete(id);
    return failure(404);
  }
};
