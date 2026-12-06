/**
 * @license
 * Copyright 2025 Tomny (github.com/VNDT1625/OmniAgent)
 * SPDX-License-Identifier: Apache-2.0
 */

import { Close } from '@icon-park/react';
import React, { useEffect, useState } from 'react';
import { getFileExtension } from '@/renderer/services/FileService';
import { ipcBridge } from '@/common';
import { Image, Modal } from '@arco-design/web-react';
import fileIcon from '@/renderer/assets/icons/file-icon.svg';

const IMAGE_EXTS = new Set(['.jpg', '.jpeg', '.png', '.gif', '.bmp', '.webp', '.svg']);

// Substring from the base64-encoded "Image not found" placeholder SVG returned by getImageBase64 on ENOENT.
// This is the aligned base64 encoding of ">Image not found<" within the SVG data URL.
const IMAGE_NOT_FOUND_B64_MARKER = 'kltYWdlIG5vdCBmb3VuZD';
const MAX_IMAGE_RETRIES = 5;
const IMAGE_RETRY_DELAY_MS = 800;

const isImageFile = (path: string): boolean => {
  const ext = path.toLowerCase().slice(path.lastIndexOf('.'));
  return IMAGE_EXTS.has(ext);
};

// 格式化文件大小
const formatFileSize = (bytes: number): string => {
  if (bytes === 0) return '0B';
  if (bytes < 1024) return `${bytes}B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)}KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)}MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(1)}GB`;
};

interface FilePreviewProps {
  path: string;
  onRemove: () => void;
  readonly?: boolean;
  workspace?: string;
}

const FilePreview: React.FC<FilePreviewProps> = ({ path, onRemove, readonly = false, workspace }) => {
  // Defensive check: ensure path is a string
  if (typeof path !== 'string') {
    console.error('[FilePreview] Invalid path type:', typeof path, path);
    return null;
  }

  const isImage = isImageFile(path);
  // 直接从路径中提取文件名，不清理时间戳后缀
  // Extract filename directly from path without cleaning timestamp suffix
  const file_name = path.split(/[\\/]/).pop() || '';
  const fileExt = getFileExtension(path).toUpperCase().replace('.', '');
  const [imageUrl, setImageUrl] = useState<string>('');
  const [fileSize, setFileSize] = useState<string>('');
  const [previewOpen, setPreviewOpen] = useState(false);
  const [previewUrl, setPreviewUrl] = useState('');
  const [previewText, setPreviewText] = useState('');
  const [previewError, setPreviewError] = useState('');

  const ext = getFileExtension(path).toLowerCase();
  const mediaMime: Record<string, string> = {
    '.pdf': 'application/pdf',
    '.mp4': 'video/mp4',
    '.webm': 'video/webm',
    '.mov': 'video/quicktime',
    '.mp3': 'audio/mpeg',
    '.wav': 'audio/wav',
  };
  const textPreview = new Set(['.txt', '.md', '.csv', '.json', '.log']);
  const canPreview = Boolean(workspace) && (Boolean(mediaMime[ext]) || textPreview.has(ext));
  const openPreview = async () => {
    if (!readonly || !canPreview || !workspace) return;
    setPreviewOpen(true);
    setPreviewError('');
    try {
      const metadata = await ipcBridge.fs.getFileMetadata.invoke({ path, workspace });
      const maxBytes = textPreview.has(ext) ? 2 * 1024 * 1024 : 25 * 1024 * 1024;
      if (!metadata?.size || metadata.size > maxBytes) throw new Error('PREVIEW_SIZE');
      if (textPreview.has(ext)) {
        const content = await ipcBridge.fs.readFile.invoke({ path, workspace });
        if (content === null) throw new Error('PREVIEW_MISSING');
        setPreviewText(content);
        return;
      }
      const base64 = await ipcBridge.fs.readFileBuffer.invoke({ path, workspace });
      if (!base64 || base64.length > maxBytes * 1.4) throw new Error('PREVIEW_MISSING');
      const binary = atob(base64);
      const bytes = new Uint8Array(binary.length);
      for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
      setPreviewUrl(URL.createObjectURL(new Blob([bytes], { type: mediaMime[ext] })));
    } catch {
      setPreviewError('Không thể xem trước tệp này trong Tomny.');
    }
  };
  const closePreview = () => {
    if (previewUrl) URL.revokeObjectURL(previewUrl);
    setPreviewUrl('');
    setPreviewText('');
    setPreviewOpen(false);
  };
  useEffect(
    () => () => {
      if (previewUrl) URL.revokeObjectURL(previewUrl);
    },
    [previewUrl]
  );

  useEffect(() => {
    // 获取文件大小
    ipcBridge.fs.getFileMetadata
      .invoke({ path, workspace })
      .then((metadata) => {
        setFileSize(formatFileSize(metadata.size));
      })
      .catch((error) => {
        console.error('[FilePreview] Failed to get file metadata:', { path, error });
      });

    // 如果是图片，获取图片的base64
    // Retry when the file is not found yet (race condition: display message rendered
    // before the backend finishes copying the pasted image to the workspace).
    if (isImage) {
      let cancelled = false;
      let retryCount = 0;
      let retryTimer: ReturnType<typeof setTimeout>;

      const loadImage = () => {
        ipcBridge.fs.getImageBase64
          .invoke({ path, workspace })
          .then((base64) => {
            if (cancelled) return;
            if (!base64) {
              setImageUrl('');
              return;
            }
            if (base64.includes(IMAGE_NOT_FOUND_B64_MARKER) && retryCount < MAX_IMAGE_RETRIES) {
              retryCount++;
              retryTimer = setTimeout(loadImage, IMAGE_RETRY_DELAY_MS);
            } else {
              setImageUrl(base64);
            }
          })
          .catch((error) => {
            if (cancelled) return;
            console.error('[FilePreview] Failed to load image:', { path, error });
          });
      };

      loadImage();

      return () => {
        cancelled = true;
        clearTimeout(retryTimer);
      };
    }

    return undefined;
  }, [isImage, path, workspace]);

  const handleRemove = (e: React.MouseEvent) => {
    e.stopPropagation();
    onRemove();
  };

  if (isImage) {
    return (
      <div className='relative inline-block'>
        <div className='rd-8px overflow-hidden border-1 border-solid b-color-border-2'>
          <Image
            src={imageUrl}
            alt={file_name}
                        width={readonly ? 60 : 88}
            height={readonly ? 60 : 88}
            className='object-cover cursor-pointer'
            style={{ display: imageUrl ? 'block' : 'none' }}
            preview={Boolean(imageUrl)}
          />
          {!imageUrl && <div className='bg-bg-3' style={{ width: readonly ? 60 : 88, height: readonly ? 60 : 88 }} />}
        </div>
        {!readonly && (
                    <button type='button'
            aria-label={'Remove ' + file_name}
            className='absolute top-4px right-4px w-24px h-24px rd-50% bg-gray-900/80 text-white cursor-pointer flex items-center justify-center z-10 border-0'
            onClick={handleRemove}
          >
            <Close theme='filled' size='14' fill='currentColor' />
          </button>
        )}
      </div>
    );
  }

  return (
    <div className='relative inline-block mb-10px'>
      <div
        className='h-60px flex items-center gap-12px px-12px rd-8px bg-bg-2 border border-solid'
        role={readonly && canPreview ? 'button' : undefined}
        tabIndex={readonly && canPreview ? 0 : undefined}
        onClick={() => void openPreview()}
        onKeyDown={(event) => {
          if (event.key === 'Enter') void openPreview();
        }}
        aria-label={readonly && canPreview ? `Xem trong Tomny: ${file_name}` : undefined}
        style={{ borderColor: 'var(--border-base)', boxShadow: '0 0 0 1px rgba(0,0,0,0.02)' }}
      >
        <div className='w-40px h-40px rd-8px flex items-center justify-center flex-shrink-0'>
          <img className='w-full h-full object-contain' src={fileIcon} alt='File Icon' />
        </div>
        <div className='flex flex-col gap-2px min-w-0'>
          <span className='text-14px text-t-primary max-w-150px truncate'>{file_name}</span>
          <span className='text-12px text-t-secondary'>
            {fileExt}: {fileSize || '...'}
          </span>
        </div>
      </div>
      {!readonly && (
        <div
          className='absolute -top-4px -right-4px w-16px h-16px rd-50% bg-white dark:bg-gray-700 cursor-pointer flex items-center justify-center shadow-md hover:shadow-lg transition-all z-10 border-1 border-solid border-gray-200 dark:border-gray-600'
          onClick={handleRemove}
        >
          <Close theme='filled' size='10' fill='#666' />
        </div>
      )}
      <Modal
        visible={previewOpen}
        onCancel={closePreview}
        onOk={closePreview}
        title={file_name}
        style={{ width: 'min(90vw, 1000px)' }}
      >
        {previewError && <div role='alert'>{previewError}</div>}
        {!previewError && previewText && (
          <pre className='max-h-70vh overflow-auto whitespace-pre-wrap'>{previewText}</pre>
        )}
        {!previewError && previewUrl && ext === '.pdf' && (
          <iframe title={file_name} src={previewUrl} sandbox='' className='w-full h-70vh' />
        )}
        {!previewError && previewUrl && ['.mp4', '.webm', '.mov'].includes(ext) && (
          <video src={previewUrl} controls className='w-full max-h-70vh' />
        )}
        {!previewError && previewUrl && ['.mp3', '.wav'].includes(ext) && (
          <audio src={previewUrl} controls className='w-full' />
        )}
      </Modal>
    </div>
  );
};

export default FilePreview;
