import { clipboard, ipcMain } from 'electron';
import { randomUUID } from 'node:crypto';
import { mkdtemp, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import sharp from 'sharp';
import { isTrustedDesktopRendererSender } from '@/common/adapter/main';
import { registerStagedClipboardQuickView } from '@process/resources/nativeFileGatewayBridge';
import {
  CLIPBOARD_IMAGE_STAGE_CHANNEL,
  type ClipboardImageAttachment,
} from '@/common/types/platform/electron';

const MAX_CLIPBOARD_IMAGE_BYTES = 12 * 1024 * 1024;
const MAX_CLIPBOARD_IMAGE_PIXELS = 36_000_000;

/**
 * Explicit, bounded admission for user-pasted image artifacts, not an arbitrary
 * renderer filesystem write. Main chooses the temporary path and file format.
 */
export const stageClipboardImage = async (bytes: unknown): Promise<ClipboardImageAttachment | null> => {
  let input: Buffer;
  if (bytes === undefined || bytes === null) {
    const image = clipboard.readImage();
    if (image.isEmpty()) return null;
                input = image.toPNG();
  } else if (bytes instanceof Uint8Array && bytes.byteLength > 0 && bytes.byteLength <= MAX_CLIPBOARD_IMAGE_BYTES) {
    input = Buffer.from(bytes);
  } else {
    throw new Error('CLIPBOARD_IMAGE_INVALID_BYTES');
  }
  if (input.length === 0 || input.length > MAX_CLIPBOARD_IMAGE_BYTES) {
    throw new Error('CLIPBOARD_IMAGE_TOO_LARGE');
  }
  // Validate and normalize before writing. External SVG paths, names and arbitrary
  // destination paths are never accepted from the renderer.
  const png = await sharp(input, { limitInputPixels: MAX_CLIPBOARD_IMAGE_PIXELS, animated: false })
    .png()
    .toBuffer();
  if (png.length > MAX_CLIPBOARD_IMAGE_BYTES) throw new Error('CLIPBOARD_IMAGE_TOO_LARGE');

    // Quick View uses a small Main-generated JPEG instead of reading the entire
  // pasted PNG. Downscale again if necessary to respect the gateway's 2 MiB cap.
  let preview = await sharp(png)
    .resize(1100, 1100, { fit: 'inside', withoutEnlargement: true })
    .flatten({ background: '#ffffff' })
    .jpeg({ quality: 80 })
    .toBuffer();
  if (preview.length > 2 * 1024 * 1024) {
    preview = await sharp(png)
      .resize(700, 700, { fit: 'inside', withoutEnlargement: true })
      .flatten({ background: '#ffffff' })
      .jpeg({ quality: 65 })
      .toBuffer();
  }
  if (preview.length > 2 * 1024 * 1024) throw new Error('CLIPBOARD_PREVIEW_TOO_LARGE');

  const directory = await mkdtemp(path.join(os.tmpdir(), 'tomny-clipboard-image-'));
  const id = randomUUID();
  const name = `${id}.png`;
  const savedPath = path.join(directory, name);
  const previewPath = path.join(directory, `${id}-preview.jpg`);
  await writeFile(savedPath, png, { flag: 'wx', mode: 0o600 });
  await writeFile(previewPath, preview, { flag: 'wx', mode: 0o600 });
  const attachmentId = registerStagedClipboardQuickView(previewPath);
  return {
    attachmentId,
    name,
    path: savedPath,
    size: png.length,
    type: 'image/png',
    lastModified: Date.now(),
  };
};

export const registerClipboardImageBridge = (): void => {
        ipcMain.handle(CLIPBOARD_IMAGE_STAGE_CHANNEL, async (event, bytes: unknown) => {
    if (!isTrustedDesktopRendererSender(event)) throw new Error('CLIPBOARD_IMAGE_SENDER_DENIED');
    return stageClipboardImage(bytes);
  });
};
