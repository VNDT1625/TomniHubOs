/** @vitest-environment jsdom */

import { act, renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { clipboardFiles, PasteService } from '@/renderer/services/PasteService';
import { imageExts, uploadFileViaHttp } from '@/renderer/services/FileService';
import { usePasteService } from '@/renderer/hooks/file/usePasteService';

vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));

vi.mock('@/renderer/hooks/file/useUploadState', () => ({
  trackUpload: vi.fn(() => ({ onProgress: vi.fn(), finish: vi.fn() })),
}));
vi.mock('@/renderer/services/FileService', async (importOriginal) => ({
  ...await importOriginal<typeof import('@/renderer/services/FileService')>(),
  uploadFileViaHttp: vi.fn(),
}));

const screenshot = (): File => {
  const image = new File([new Uint8Array([137, 80, 78, 71])], 'image.png', { type: 'image/png' });
  Object.defineProperty(image, 'arrayBuffer', {
    value: async () => new Uint8Array([137, 80, 78, 71]).buffer,
  });
  return image;
};
const itemOnlyClipboard = (image: File) => ({
  files: [] as unknown as FileList,
  items: [{ kind: 'file', type: 'image/png', getAsFile: () => image }] as unknown as DataTransferItemList,
  getData: () => 'fallback text must not be pasted',
});

describe('clipboard screenshot paste pipeline', () => {
  beforeEach(() => {
    vi.mocked(uploadFileViaHttp).mockReset();
    vi.mocked(uploadFileViaHttp).mockResolvedValue('/tmp/image-1.png');
  });

  it('extracts copied images from DataTransfer.items when files is empty', () => {
    const image = screenshot();
    expect(clipboardFiles(itemOnlyClipboard(image))).toEqual([image]);
  });

  it('uploads a copied screenshot and delivers a reference instead of its fallback text', async () => {
    const onFilesAdded = vi.fn();
    const event = {
      clipboardData: itemOnlyClipboard(screenshot()),
      stopPropagation: vi.fn(),
    };
    const onTextPaste = vi.fn();
    const handled = await PasteService.handlePaste(
      event as never, imageExts, onFilesAdded, onTextPaste, undefined, 'sendbox', { next: () => 1 }
    );
    expect(handled).toBe(true);
    expect(uploadFileViaHttp).toHaveBeenCalledOnce();
    expect(onFilesAdded).toHaveBeenCalledWith([expect.objectContaining({
      name: 'image-1.png', path: '/tmp/image-1.png', type: 'image/png',
    })]);
    expect(onTextPaste).not.toHaveBeenCalled();
  });

    it('the Home paste hook prevents the native paste and attaches an items-only screenshot', async () => {
    const onFilesAdded = vi.fn();
    const { result, unmount } = renderHook(() => usePasteService({ supportedExts: imageExts, onFilesAdded }));
    const event = {
      clipboardData: itemOnlyClipboard(screenshot()),
      stopPropagation: vi.fn(),
      preventDefault: vi.fn(),
    };
    try {
      await act(async () => {
        await result.current.onPaste(event as never);
      });
      expect(event.preventDefault).toHaveBeenCalledOnce();
      expect(onFilesAdded).toHaveBeenCalledWith([expect.objectContaining({ path: '/tmp/image-1.png' })]);
    } finally {
      unmount();
    }
  });

    it('uses the Main-owned Electron staging path rather than HTTP for copied screenshots', async () => {
    const previous = window.electronAPI;
    const stage = vi.fn().mockResolvedValue({
      name: 'staged.png', path: 'C:\\\\Temp\\\\staged.png', size: 4, type: 'image/png', lastModified: 1,
      attachmentId: 'preview-capability-1',
    });
    window.electronAPI = { ...(previous ?? { emit: vi.fn(), on: vi.fn() }), clipboardImage: { stage } };
    const onFilesAdded = vi.fn();
    try {
      const handled = await PasteService.handlePaste(
        { clipboardData: itemOnlyClipboard(screenshot()), stopPropagation: vi.fn() } as never,
        imageExts, onFilesAdded, undefined, undefined, 'sendbox', { next: () => 1 }
      );
      expect(handled).toBe(true);
      expect(stage).toHaveBeenCalledWith(expect.any(Uint8Array));
            expect(onFilesAdded).toHaveBeenCalledWith([expect.objectContaining({ name: 'staged.png', attachmentId: 'preview-capability-1' })]);
      expect(uploadFileViaHttp).not.toHaveBeenCalled();
    } finally {
      window.electronAPI = previous;
    }
  });

  it('stages native clipboard images with no FileList and prevents native paste before IPC', async () => {
    const previous = window.electronAPI;
    const stage = vi.fn().mockResolvedValue({
      name: 'clipboard.png', path: 'C:\\\\Temp\\\\clipboard.png', size: 4, type: 'image/png', lastModified: 1,
      attachmentId: 'preview-capability-2',
    });
    window.electronAPI = { ...(previous ?? { emit: vi.fn(), on: vi.fn() }), clipboardImage: { stage } };
    const onFilesAdded = vi.fn();
    const { result, unmount } = renderHook(() => usePasteService({ supportedExts: imageExts, onFilesAdded }));
    const event = {
      clipboardData: { files: [], items: [], getData: () => '' },
      preventDefault: vi.fn(), stopPropagation: vi.fn(),
    };
    try {
      await act(async () => { await result.current.onPaste(event as never); });
      expect(event.preventDefault).toHaveBeenCalled();
      expect(stage).toHaveBeenCalledWith();
            expect(onFilesAdded).toHaveBeenCalledWith([expect.objectContaining({ name: 'clipboard.png', attachmentId: 'preview-capability-2' })]);
      expect(uploadFileViaHttp).not.toHaveBeenCalled();
    } finally {
      unmount();
      window.electronAPI = previous;
    }
  });

  it('surfaces upload failures instead of silently dropping a clipboard image', async () => {
    vi.mocked(uploadFileViaHttp).mockRejectedValueOnce(new Error('upload unavailable'));
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      await expect(PasteService.handlePaste(
        { clipboardData: itemOnlyClipboard(screenshot()), stopPropagation: vi.fn() } as never,
        imageExts, vi.fn(), undefined, undefined, 'sendbox', { next: () => 1 }
      )).rejects.toThrow('upload unavailable');
    } finally {
      log.mockRestore();
    }
  });
});
