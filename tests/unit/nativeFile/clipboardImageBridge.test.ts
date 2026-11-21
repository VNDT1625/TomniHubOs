import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { readFile, rm } from 'node:fs/promises';
import path from 'node:path';
import sharp from 'sharp';

const handlers = vi.hoisted(() => new Map<string, (event: unknown, bytes: unknown) => Promise<unknown>>());
const fileHandlers = vi.hoisted(() => new Map<string, (input: unknown) => Promise<unknown>>());
vi.mock('@office-ai/platform', () => ({
  bridge: {
    buildProvider: (channel: string) => ({
      provider: (handler: (input: unknown) => Promise<unknown>) => fileHandlers.set(channel, handler),
      invoke: vi.fn(),
    }),
  },
}));
const trusted = vi.hoisted(() => vi.fn(() => true));
const nativeImage = vi.hoisted(() => ({
  isEmpty: vi.fn(() => true),
  toPNG: vi.fn(() => Buffer.alloc(0)),
}));

vi.mock('electron', () => ({
  ipcMain: { handle: (channel: string, handler: (event: unknown, bytes: unknown) => Promise<unknown>) => {
    handlers.set(channel, handler);
  } },
    clipboard: { readImage: () => nativeImage },
  dialog: { showOpenDialog: vi.fn() },
}));
vi.mock('@/common/adapter/main', () => ({
  isTrustedDesktopRendererSender: trusted,
}));

import { CLIPBOARD_IMAGE_STAGE_CHANNEL } from '@/common/types/platform/electron';
import { registerClipboardImageBridge, stageClipboardImage } from '@/process/resources/nativePlatform/clipboardImageBridge';
import { registerFileGatewayBridge } from '@/process/resources/nativeFileGatewayBridge';

describe('native user clipboard image staging', () => {
  const staged: string[] = [];
  let png: Buffer;

  beforeEach(async () => {
    trusted.mockReset().mockReturnValue(true);
        nativeImage.isEmpty.mockReset().mockReturnValue(true);
    nativeImage.toPNG.mockReset().mockReturnValue(Buffer.alloc(0));
    png = await sharp({
      create: { width: 2, height: 2, channels: 4, background: '#ff0000' },
    }).png().toBuffer();
  });

  afterEach(async () => {
        await Promise.all(staged.splice(0).map((file) =>
      rm(path.dirname(file), { recursive: true, force: true })
    ));
        handlers.clear();
    fileHandlers.clear();
  });

  it('stores valid clipboard pixels in a fresh Main-chosen temporary PNG, not a renderer-selected path', async () => {
    const saved = await stageClipboardImage(new Uint8Array(png));
    expect(saved).not.toBeNull();
    staged.push(saved!.path);
    expect(saved!.name).toMatch(/^[a-f0-9-]+\.png$/);
    expect(saved!.path).toContain('tomny-clipboard-image-');
    expect(saved!.type).toBe('image/png');
    expect((await sharp(await readFile(saved!.path)).metadata()).format).toBe('png');
  });

    it('issues a working Main-owned preview capability for the pasted image thumbnail', async () => {
    registerFileGatewayBridge();
    const saved = await stageClipboardImage(new Uint8Array(png));
    expect(saved).not.toBeNull();
    staged.push(saved!.path);
    expect(saved!.attachmentId).toMatch(/^[a-f0-9-]{36}$/);
    const provider = fileHandlers.get('native-fs.attachment-quick-view');
    expect(provider).toBeDefined();
    const preview = await provider!({ attachment_id: saved!.attachmentId }) as {
      kind: string; dataUrl: string; width: number; height: number;
    };
    expect(preview.kind).toBe('image');
    expect(preview.dataUrl).toMatch(/^data:image\/jpeg;base64,/);
    expect(preview.width).toBe(2);
    expect(preview.height).toBe(2);
    expect((await sharp(Buffer.from(preview.dataUrl.split(',')[1], 'base64')).metadata()).format).toBe('jpeg');
    await expect(provider!({ attachment_id: '/tmp/not-a-capability.png' }))
      .rejects.toThrow('Unknown attachment quick-view capability');
  });

  it('rejects malicious or oversized input without creating files', async () => {
    await expect(stageClipboardImage('C:\\secret\\file.txt')).rejects.toThrow('CLIPBOARD_IMAGE_INVALID_BYTES');
    await expect(stageClipboardImage(new Uint8Array(12 * 1024 * 1024 + 1)))
      .rejects.toThrow('CLIPBOARD_IMAGE_INVALID_BYTES');
    await expect(stageClipboardImage(new Uint8Array([1, 2, 3])))
      .rejects.toThrow();
  });

  it('uses native system clipboard when Chromium offers no image files', async () => {
    nativeImage.isEmpty.mockReturnValueOnce(false);
    nativeImage.toPNG.mockReturnValueOnce(png);
    const saved = await stageClipboardImage(undefined);
    expect(saved).not.toBeNull();
    staged.push(saved!.path);
    expect((await readFile(saved!.path)).length).toBeGreaterThan(0);
  });

  it('rejects untrusted IPC senders before inspecting clipboard bytes', async () => {
    registerClipboardImageBridge();
    const handle = handlers.get(CLIPBOARD_IMAGE_STAGE_CHANNEL);
    expect(handle).toBeDefined();
    trusted.mockReturnValueOnce(false);
    await expect(handle!({}, new Uint8Array(png))).rejects.toThrow('CLIPBOARD_IMAGE_SENDER_DENIED');
    expect(nativeImage.toPNG).not.toHaveBeenCalled();
  });
});
