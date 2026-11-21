import { constants as fsConstants } from 'node:fs';
import { open } from 'node:fs/promises';

export const QUICK_VIEW_COPY_ALL_MAX_BYTES = 12 * 1024 * 1024;
const CHUNK_BYTES = 64 * 1024;

/** Read bounded UTF-8 text in Main; never transfer whole files over preview IPC. */
export const copyQuickViewTextFile = async (
  filePath: string,
  writeText: (value: string) => void
): Promise<{ copiedBytes: number }> => {
  const handle = await open(filePath, process.platform === 'win32'
    ? fsConstants.O_RDONLY : fsConstants.O_RDONLY | fsConstants.O_NOFOLLOW);
  try {
    const info = await handle.stat();
    if (!info.isFile()) throw new Error('Not a regular text file');
    if (info.size > QUICK_VIEW_COPY_ALL_MAX_BYTES) throw new Error('Quick-view copy-all size limit exceeded');
    const decoder = new TextDecoder('utf-8', { fatal: true });
    const parts: string[] = [];
    let position = 0;
    while (position < info.size) {
      const buffer = Buffer.allocUnsafe(Math.min(CHUNK_BYTES, info.size - position));
      const { bytesRead } = await handle.read(buffer, 0, buffer.length, position);
      if (bytesRead === 0) throw new Error('File changed while reading');
      position += bytesRead;
      const text = decoder.decode(buffer.subarray(0, bytesRead), { stream: true });
      if (text.includes('\0')) throw new Error('Cannot copy binary file');
      parts.push(text);
    }
    parts.push(decoder.decode());
    const after = await handle.stat();
    if (after.size !== info.size || after.mtimeMs !== info.mtimeMs) {
      throw new Error('File changed while reading');
    }
    writeText(parts.join(''));
    return { copiedBytes: position };
  } finally {
    await handle.close();
  }
};
