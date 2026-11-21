/**
 * Telegram transfer policy and bounded disk streaming.
 * Only an explicit local Bot API setting may bypass the public Bot API limits.
 */
import { createReadStream } from 'node:fs';
import { open, realpath, stat, unlink } from 'node:fs/promises';
import path from 'node:path';

export const TELEGRAM_CLOUD_INCOMING_BYTES = 20 * 1024 * 1024;
export const TELEGRAM_CLOUD_OUTGOING_BYTES = 50 * 1024 * 1024;
export const TELEGRAM_LOCAL_MAX_BYTES = 2_000_000_000;
export const TELEGRAM_MAX_MANIFEST_FILES = 20;
export const TELEGRAM_MAX_BATCH_BYTES = 2_000_000_000;

export type TelegramFileTransferSettings = {
  mode?: 'cloud' | 'local';
  localApiUrl?: string;
  /** Absolute directory where this local Bot API instance writes getFile artifacts. */
  localFilesRoot?: string;
};

export type TelegramTransferPolicy = {
  mode: 'cloud' | 'local';
  apiBase: string;
  maxIncomingBytes: number;
  maxOutgoingBytes: number;
  localFilesRoot?: string;
};

/** Local transport is loopback-only. Never allow the app to fetch an arbitrary user-supplied host. */
export const resolveTelegramTransferPolicy = (settings?: TelegramFileTransferSettings): TelegramTransferPolicy => {
  if (settings?.mode !== 'local') {
    return {
      mode: 'cloud',
      apiBase: 'https://api.telegram.org',
      maxIncomingBytes: TELEGRAM_CLOUD_INCOMING_BYTES,
      maxOutgoingBytes: TELEGRAM_CLOUD_OUTGOING_BYTES,
    };
  }
  const candidate = settings.localApiUrl?.trim() || 'http://127.0.0.1:8081';
  let url: URL;
  try { url = new URL(candidate); } catch { throw new Error('TELEGRAM_LOCAL_INVALID_URL'); }
    if (url.protocol !== 'http:' || !['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname)
    || url.username || url.password || url.search || url.hash || url.pathname !== '/'
    || !url.port) throw new Error('TELEGRAM_LOCAL_LOOPBACK_ONLY');
  if (settings.localFilesRoot && !path.isAbsolute(settings.localFilesRoot)) {
    throw new Error('TELEGRAM_LOCAL_FILES_ROOT_ABSOLUTE_REQUIRED');
  }
  return {
    mode: 'local',
    apiBase: url.origin,
    maxIncomingBytes: TELEGRAM_LOCAL_MAX_BYTES,
    maxOutgoingBytes: TELEGRAM_LOCAL_MAX_BYTES,
    localFilesRoot: settings.localFilesRoot,
  };
};

const confinedTo = (root: string, file: string): boolean => {
  const relative = path.relative(root, file);
  return Boolean(relative) && relative !== '..' && !relative.startsWith('..' + path.sep) && !path.isAbsolute(relative);
};

/** Stream to an exclusive file handle; reject over-limit and empty payloads without buffering them in RAM. */
export const streamTelegramResponseToFile = async (
  response: Response, destination: string, limit: number,
  onProgress?: (bytes: number) => void,
): Promise<number> => {
  if (!response.ok) throw new Error('TELEGRAM_DOWNLOAD_HTTP_' + response.status);
  const declared = Number(response.headers.get('content-length') ?? 0);
  if (!Number.isFinite(declared) || declared > limit) throw new Error('TELEGRAM_FILE_TOO_LARGE');
  const reader = response.body?.getReader();
  if (!reader) throw new Error('TELEGRAM_FILE_EMPTY');
  const handle = await open(destination, 'wx');
  let total = 0;
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > limit) throw new Error('TELEGRAM_FILE_TOO_LARGE');
      await handle.writeFile(value);
      onProgress?.(total);
    }
    if (!total) throw new Error('TELEGRAM_FILE_EMPTY');
    return total;
  } catch (error) {
    await handle.close();
    await unlink(destination).catch((): void => undefined);
    throw error;
  } finally {
    await reader.cancel().catch((): void => undefined);
    await handle.close();
  }
};

/** A local getFile path must be under the server data root explicitly chosen in Settings. */
export const resolveLocalTelegramFile = async (localFile: string, permittedRoot: string | undefined): Promise<string> => {
  if (!permittedRoot || !path.isAbsolute(permittedRoot)) throw new Error('TELEGRAM_LOCAL_FILES_ROOT_REQUIRED');
  const root = await realpath(permittedRoot);
  const actual = await realpath(localFile);
  if (!confinedTo(root, actual)) throw new Error('TELEGRAM_LOCAL_FILE_OUTSIDE_ROOT');
  return actual;
};

export const copyLocalTelegramFile = async (
  localFile: string, permittedRoot: string | undefined, destination: string, limit: number,
  onProgress?: (bytes: number) => void,
): Promise<number> => {
    const actual = await resolveLocalTelegramFile(localFile, permittedRoot);
  const info = await stat(actual);
  if (!info.isFile() || !info.size || info.size > limit) throw new Error('TELEGRAM_FILE_TOO_LARGE');
  const handle = await open(destination, 'wx');
  let total = 0;
  try {
    for await (const chunk of createReadStream(actual, { highWaterMark: 1024 * 1024 })) {
      const bytes = chunk as Buffer;
      total += bytes.byteLength;
      if (total > limit) throw new Error('TELEGRAM_FILE_TOO_LARGE');
      await handle.writeFile(bytes);
      onProgress?.(total);
    }
    if (!total) throw new Error('TELEGRAM_FILE_EMPTY');
    return total;
  } catch (error) {
    await handle.close();
    await unlink(destination).catch((): void => undefined);
    throw error;
  } finally {
    await handle.close();
  }
};

export const telegramDownloadUrl = (policy: TelegramTransferPolicy, botToken: string, filePath: string): string => {
  if (!filePath || filePath.startsWith('/') || filePath.includes('\\') || filePath.includes('?')
    || filePath.includes('#') || filePath.split('/').some((part) => part === '..' || part === '.' || !part)) {
    throw new Error('TELEGRAM_FILE_PATH_UNSAFE');
  }
  return `${policy.apiBase}/file/bot${botToken}/${filePath}`;
};
