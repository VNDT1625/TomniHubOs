import { constants as fsConstants } from 'node:fs';
import { open } from 'node:fs/promises';
import { StringDecoder } from 'node:string_decoder';

export type QuickViewTextSearchMatch = Readonly<{
  offset: number;
  excerpt: string;
}>;
export type QuickViewTextSearchResult = Readonly<{
  kind: 'search-results';
  query: string;
  matches: readonly QuickViewTextSearchMatch[];
  complete: boolean;
  scannedBytes: number;
}>;

const MAX_SCAN_BYTES = 256 * 1024 * 1024;
const MAX_RESULTS = 80;
const SCAN_CHUNK_BYTES = 64 * 1024;

/** Main-only, streaming, UTF-8 text search. No whole-document IPC transfer. */
export const searchQuickViewText = async (path: string, rawQuery: string): Promise<QuickViewTextSearchResult> => {
  const query = rawQuery.trim();
  if (!query || query.length > 120 || /[\0-\x1f]/.test(query)) throw new Error('Invalid quick-view search');
    const handle = await open(path, process.platform === 'win32'
    ? fsConstants.O_RDONLY : fsConstants.O_RDONLY | fsConstants.O_NOFOLLOW);
  const info = await handle.stat();
  if (!info.isFile()) { await handle.close(); throw new Error('Not a regular file'); }
  const decoder = new StringDecoder('utf8');
  const needle = query.toLocaleLowerCase();
  const results: QuickViewTextSearchMatch[] = [];
  let tail = '';
  let decodedBytes = 0;
  let scannedBytes = 0;
  let hitLimit = false;
  let lastMatchEnd = -1;
  // Bytes are capped per request, including the last partial chunk.
    if (info.size === 0) {
    await handle.close();
    return { kind: 'search-results', query, matches: [], complete: true, scannedBytes: 0 };
  }
  const stream = handle.createReadStream({ highWaterMark: SCAN_CHUNK_BYTES, start: 0,
    end: Math.min(info.size, MAX_SCAN_BYTES) - 1, autoClose: true });
  try {
    for await (const chunk of stream) {
      const bytes = chunk as Buffer;
      scannedBytes += bytes.length;
      const decoded = decoder.write(bytes);
      const source = tail + decoded;
      const base = decodedBytes - Buffer.byteLength(tail, 'utf8');
      const normalized = source.toLocaleLowerCase();
      let from = 0;
      while (results.length < MAX_RESULTS) {
        const at = normalized.indexOf(needle, from);
        if (at < 0) break;
        const offset = base + Buffer.byteLength(source.slice(0, at), 'utf8');
        if (offset >= lastMatchEnd) {
          const excerpt = source.slice(Math.max(0, at - 45), Math.min(source.length, at + query.length + 75))
            .replace(/[\r\n\t]+/g, ' ');
          results.push({ offset, excerpt });
          lastMatchEnd = offset + Buffer.byteLength(source.slice(at, at + query.length), 'utf8');
        }
        from = at + Math.max(1, query.length);
      }
      decodedBytes += Buffer.byteLength(decoded, 'utf8');
      tail = source.slice(-Math.max(2, query.length + 5));
      if (results.length === MAX_RESULTS) { hitLimit = true; break; }
    }
  } finally {
    stream.destroy();
  }
  return { kind: 'search-results', query, matches: results,
    complete: !hitLimit && scannedBytes >= info.size, scannedBytes };
};
